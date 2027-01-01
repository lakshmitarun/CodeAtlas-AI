import {beforeEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
vi.mock('server-only',()=>({}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-vercel-forwarded-for':'192.0.2.1'})}));
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw new Error(`redirect:${path}`);}}));
vi.mock('../lib/abuse-protection',async original=>({...await original<typeof import('../lib/abuse-protection')>(),checkAbuseLimit:vi.fn()}));
vi.mock('@supabase/ssr',()=>({createServerClient:vi.fn()}));
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:vi.fn()}));
import {checkAbuseLimit} from '../lib/abuse-protection';
import {createServerClient} from '@supabase/ssr';
import {createSupabaseServerClient} from '../lib/supabase/server';
import {proxy} from '../proxy';
import {authenticate} from '../app/login/actions';
import {requestPasswordReset} from '../app/forgot-password/actions';
import {updatePassword} from '../app/reset-password/actions';

beforeEach(()=>{vi.clearAllMocks();vi.mocked(checkAbuseLimit).mockResolvedValue({allowed:false,status:429,code:'IP_RATE_LIMIT',retryAfter:47});});
describe('abuse protection before expensive work',()=>{
  it.each(['/api/projects','/api/projects/a/analyze','/api/files/a/source'])('returns safe no-store 429 before session refresh at %s',async path=>{
    const response=await proxy(new NextRequest(`http://localhost${path}`,{method:path.includes('/source')?'GET':'POST'}));
    expect(response.status).toBe(429);expect(response.headers.get('retry-after')).toBe('47');expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({error:{code:'IP_RATE_LIMIT'}});expect(createServerClient).not.toHaveBeenCalled();
  });
  it('does not silently continue during a protection outage',async()=>{
    vi.mocked(checkAbuseLimit).mockResolvedValue({allowed:false,status:503,code:'ABUSE_PROTECTION_UNAVAILABLE',retryAfter:60});
    expect((await proxy(new NextRequest('http://localhost/api/projects'))).status).toBe(503);expect(createServerClient).not.toHaveBeenCalled();
  });
  it('enforces actual auth-action budgets independent of the submitted page URL or email',async()=>{
    const form=new FormData();form.set('intent','signup');form.set('email','test@example.invalid');
    await expect(authenticate(form)).rejects.toThrow('redirect:/signup?message=rate-limit');
    expect(checkAbuseLimit).toHaveBeenLastCalledWith(['signup'],expect.any(Headers));
    form.set('intent','signin');await expect(authenticate(form)).rejects.toThrow('redirect:/login?message=rate-limit');
    expect(checkAbuseLimit).toHaveBeenLastCalledWith(['signin'],expect.any(Headers));
    await expect(requestPasswordReset(form)).rejects.toThrow('redirect:/forgot-password?message=rate-limit');
    await expect(updatePassword(form)).rejects.toThrow('redirect:/reset-password?message=rate-limit');
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
});
