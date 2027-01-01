import {beforeEach,describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {abuseBudgets,abuseConfiguration,abuseIdentity,createAbuseLimiter,normalizeAbuseAddress,requestAbuseScopes} from '../lib/abuse-protection';

const env={NODE_ENV:'production',VERCEL:'1',UPSTASH_REDIS_REST_URL:'https://synthetic-test.upstash.io',UPSTASH_REDIS_REST_TOKEN:'synthetic-redis-rest-token',ABUSE_IP_HASH_KEY:'a'.repeat(64)};
const headers=(ip='192.0.2.7')=>new Headers({'x-vercel-forwarded-for':ip});
const response=(result:unknown)=>new Response(JSON.stringify({result}));
beforeEach(()=>vi.restoreAllMocks());
describe('trusted IP identity and bounded policies',()=>{
  it('trusts only the Vercel IP header on Vercel and rejects missing or ambiguous addresses',()=>{
    expect(abuseIdentity(new Headers({'x-vercel-forwarded-for':'192.0.2.7','x-forwarded-for':'203.0.113.8','x-real-ip':'203.0.113.9'}),env)).toBe('192.0.2.7');
    for(const h of [new Headers({'x-forwarded-for':'192.0.2.7'}),headers('192.0.2.7, 203.0.113.8'),headers('192.0.2.7:1234'),headers('invalid')])expect(()=>abuseIdentity(h,env)).toThrow();
    expect(()=>abuseIdentity(headers(),{NODE_ENV:'production'})).toThrow('TRUSTED_PROXY_REQUIRED');
  });
  it('normalizes IPv4-mapped IPv6 and groups native IPv6 by /64',()=>{
    expect(normalizeAbuseAddress('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(normalizeAbuseAddress('::ffff:c000:207')).toBe('192.0.2.7');
    expect(normalizeAbuseAddress('2001:DB8:1:2::1')).toBe(normalizeAbuseAddress('2001:db8:1:2::abcd'));
    expect(normalizeAbuseAddress('2001:db8:1:3::1')).not.toBe(normalizeAbuseAddress('2001:db8:1:2::1'));
    expect(()=>normalizeAbuseAddress('fe80::1%eth0')).toThrow();
  });
  it('does not let forwarded headers select different local budgets',()=>{
    expect(abuseIdentity(headers('203.0.113.9'),{NODE_ENV:'development'})).toBe(abuseIdentity(headers('192.0.2.7'),{NODE_ENV:'development'}));
  });
  it('groups changing project IDs and query-free paths into shared budgets',()=>{
    expect(requestAbuseScopes('/api/projects','POST')).toEqual(['request','import','mutation']);
    expect(requestAbuseScopes('/api/projects/a/analyze/','POST')).toEqual(requestAbuseScopes('/api/projects/b/analyze','POST'));
    expect(requestAbuseScopes('/api/files/a/source/','GET')).toEqual(['request','source','sourceHour']);
    expect(requestAbuseScopes('/api/projects/a','DELETE')).toEqual(['request','mutation']);
  });
  it.each([
    {UPSTASH_REDIS_REST_URL:'http://localhost'}, {UPSTASH_REDIS_REST_URL:'https://evil.example'},
    {UPSTASH_REDIS_REST_URL:'https://a.upstash.io/path'}, {UPSTASH_REDIS_REST_URL:'https://a.upstash.io?token=secret'},
    {UPSTASH_REDIS_REST_URL:'https://user:secret@a.upstash.io'}, {ABUSE_IP_HASH_KEY:'short'}, {UPSTASH_REDIS_REST_TOKEN:''},
  ])('rejects unsafe or incomplete store configuration without exposing values',overrides=>{
    expect(()=>abuseConfiguration({...env,...overrides})).toThrow();
  });
});
describe('durable per-IP protection',()=>{
  it('uses an atomic multi-budget operation and HMAC identities, never raw IPs in Redis keys',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(response([1,0]));
    const limit=createAbuseLimiter({env,fetcher});
    expect(await limit(['request','import'],headers())).toEqual({allowed:true});
    const [url,options]=fetcher.mock.calls[0];
    expect(url).toBe(env.UPSTASH_REDIS_REST_URL);expect(options).toMatchObject({method:'POST',cache:'no-store',redirect:'error'});
    const body=JSON.parse(String(options?.body));
    expect(body[0]).toBe('EVAL');expect(body[2]).toBe('2');expect(body[3]).toMatch(/^codeatlas:abuse:v1:\{[a-f0-9]{64}\}:request$/);
    expect(String(options?.body)).not.toContain('192.0.2.7');expect(String(options?.body)).not.toContain(env.ABUSE_IP_HASH_KEY);
    expect(options?.headers).toHaveProperty('Authorization',`Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`);
  });
  it('returns the store retry delay and keeps independent instances on the same keys',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(response([1,0])).mockResolvedValueOnce(response([0,47]));
    expect(await createAbuseLimiter({env,fetcher})(['source'],headers())).toEqual({allowed:true});
    expect(await createAbuseLimiter({env,fetcher})(['source'],headers())).toMatchObject({allowed:false,status:429,retryAfter:47});
    expect(fetcher.mock.calls[0][1]?.body).toBe(fetcher.mock.calls[1][1]?.body);
  });
  it('groups mapped IP spellings and IPv6 interface rotations into identical keys',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockImplementation(async()=>response([1,0]));
    const limit=createAbuseLimiter({env,fetcher});
    await limit(['signin'],headers('192.0.2.7'));await limit(['signin'],headers('::ffff:c000:207'));
    expect(fetcher.mock.calls[0][1]?.body).toBe(fetcher.mock.calls[1][1]?.body);
    await limit(['signin'],headers('2001:db8::1'));await limit(['signin'],headers('2001:db8::2'));
    expect(fetcher.mock.calls[2][1]?.body).toBe(fetcher.mock.calls[3][1]?.body);
  });
  it.each([new Response('private provider detail',{status:429}),response([1,5]),response([0,-1]),response([-1,60]),response([0,999999]),new Response(JSON.stringify({error:'private provider diagnostic'})),new Response('x'.repeat(4097))])('fails closed on invalid provider responses',async reply=>{
    const result=await createAbuseLimiter({env,fetcher:vi.fn<typeof fetch>().mockResolvedValue(reply)})(['source'],headers());
    expect(result).toEqual({allowed:false,status:503,code:'ABUSE_PROTECTION_UNAVAILABLE',retryAfter:60});expect(JSON.stringify(result)).not.toContain('private');
  });
  it('has no production memory fallback when config, the trusted IP or the store is missing',async()=>{
    for(const config of [{NODE_ENV:'production',VERCEL:'1'},{NODE_ENV:'development',VERCEL:'1'},{...env,UPSTASH_REDIS_REST_TOKEN:''}])expect(await createAbuseLimiter({env:config})(['request'],headers())).toMatchObject({allowed:false,status:503});
    const fetcher=vi.fn<typeof fetch>().mockRejectedValue(new Error('private token diagnostics'));
    expect(await createAbuseLimiter({env,fetcher})(['request'],headers())).toMatchObject({allowed:false,status:503});
    expect(await createAbuseLimiter({env,fetcher})(['request'],new Headers())).toMatchObject({allowed:false,status:503});
  });
  it('applies the same caps locally and does not extend expiry on denials',async()=>{
    let time=0;const limit=createAbuseLimiter({env:{NODE_ENV:'development'},now:()=>time});
    const results=await Promise.all(Array.from({length:abuseBudgets.signup.limit+1},()=>limit(['signup'],headers())));
    expect(results.filter(result=>result.allowed)).toHaveLength(5);
    expect(results.at(-1)).toMatchObject({allowed:false,status:429,retryAfter:3600});
    time=3599000;expect(await limit(['signup'],headers('203.0.113.9'))).toMatchObject({allowed:false,retryAfter:1});
    time=3600000;expect(await limit(['signup'],headers())).toEqual({allowed:true});
  });
});
