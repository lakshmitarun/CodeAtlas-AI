import {describe,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
vi.mock('server-only',()=>({}));
import {prepareRedisSettings} from '../scripts/redis-setup.mjs';
import {redisReadiness,verifyProductionRedis} from '../lib/redis-readiness';

const settings={UPSTASH_REDIS_REST_URL:'https://synthetic-test.upstash.io',UPSTASH_REDIS_REST_TOKEN:'synthetic-redis-rest-token',ABUSE_IP_HASH_KEY:'a'.repeat(64)};
describe('private Redis preparation',()=>{
  it('generates a private key without returning it and preserves existing settings on repeat',async()=>{
    const root=await mkdtemp(join(tmpdir(),'codeatlas-redis-setup-'));
    try{
      const result=await prepareRedisSettings(root);
      const file=join(root,result.file),content=await readFile(file,'utf8');
      expect(content).toMatch(/^ABUSE_IP_HASH_KEY=[a-f0-9]{64}$/m);
      expect(content).toContain('UPSTASH_REDIS_REST_URL=\n');
      expect(content).toContain('UPSTASH_REDIS_REST_TOKEN=\n');
      expect(JSON.stringify(result)).not.toContain(content.match(/ABUSE_IP_HASH_KEY=(.*)/)![1]);
      const filled=content.replace('UPSTASH_REDIS_REST_TOKEN=','UPSTASH_REDIS_REST_TOKEN=synthetic-preserved-token');
      await writeFile(file,filled);
      expect((await prepareRedisSettings(root)).status).toBe('preserved');
      expect(await readFile(file,'utf8')).toBe(filled);
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('reports only missing setting names and never configuration values',()=>{
    expect(redisReadiness({ABUSE_IP_HASH_KEY:settings.ABUSE_IP_HASH_KEY})).toEqual({ready:false,code:'REDIS_SETTINGS_MISSING',missing:['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN']});
    const result=redisReadiness({...settings,UPSTASH_REDIS_REST_TOKEN:'private-invalid-token\n'});
    expect(result).toMatchObject({ready:false});expect(JSON.stringify(result)).not.toContain('private-invalid-token');
  });
  it('validates without making a network call',()=>{
    expect(redisReadiness(settings)).toEqual({ready:true});
  });
});
describe('explicit live readiness test',()=>{
  it('checks write/deny behavior using short-lived test keys and returns no credentials',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({result:[1,0]}))).mockResolvedValueOnce(new Response(JSON.stringify({result:[0,60]})));
    const result=await verifyProductionRedis(settings,fetcher);
    expect(result).toMatchObject({ready:true,temporaryKeyExpirySeconds:60});
    expect(fetcher).toHaveBeenCalledTimes(2);
    const first=fetcher.mock.calls[0][1];
    expect(first).toMatchObject({cache:'no-store',redirect:'error'});
    expect(String(first?.body)).toContain('codeatlas:abuse:preflight:');
    expect(String(first?.body)).not.toContain(settings.ABUSE_IP_HASH_KEY);
    expect(fetcher.mock.calls[1][1]?.body).toBe(first?.body);
    for(const value of Object.values(settings))expect(JSON.stringify(result)).not.toContain(value);
  });
  it.each([new Response('provider-private-token',{status:403}),new Response(JSON.stringify({result:[1,0]})),new Response('x'.repeat(4097))])('fails safely on missing write permissions or malformed replies',async response=>{
    const result=await verifyProductionRedis(settings,vi.fn<typeof fetch>().mockImplementation(async()=>response.clone()));
    expect(result).toEqual({ready:false,code:'REDIS_VERIFICATION_FAILED'});
  });
  it('rejects an unsafe endpoint before sending credentials',async()=>{
    const fetcher=vi.fn<typeof fetch>();
    expect(await verifyProductionRedis({...settings,UPSTASH_REDIS_REST_URL:'https://evil.example'},fetcher)).toEqual({ready:false,code:'REDIS_VERIFICATION_FAILED'});
    expect(fetcher).not.toHaveBeenCalled();
  });
});
