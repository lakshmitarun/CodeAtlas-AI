import {describe,it,expect,vi} from 'vitest';
import {downloadSnapshot} from '../worker/github';
import {parseAnalysisLimits} from '../lib/config';
import type {ClaimedJob} from '../worker/contracts';
const job:ClaimedJob={jobId:'00000000-0000-4000-8000-000000000001',snapshotId:'00000000-0000-4000-8000-000000000002',leaseToken:'00000000-0000-4000-8000-000000000003',owner:'octocat',repo:'Hello-World',githubRepoId:1,commitSha:'a'.repeat(40),analyzerVersion:'js-ts-v16',deadlineAt:new Date(Date.now()+120000).toISOString()};
const metadata=()=>new Response(JSON.stringify({id:1,name:'Hello-World',owner:{login:'octocat'},private:false,visibility:'public',disabled:false,default_branch:'main'}));
describe('safe transient download failures',()=>{
  it.each([0,1,2])('maps request-stage %i network failures to the existing bounded retry code',async stage=>{
    const fetcher=vi.fn<typeof fetch>();if(stage>0)fetcher.mockResolvedValueOnce(metadata());if(stage>1)fetcher.mockResolvedValueOnce(new Response(JSON.stringify({sha:job.commitSha})));
    fetcher.mockRejectedValueOnce(new Error('private request details'));
    await expect(downloadSnapshot(job,parseAnalysisLimits({}),new AbortController().signal,'private-token',fetcher)).rejects.toThrow(/^GITHUB_UNAVAILABLE$/);
  });
  it('preserves abort signals rather than retrying a cancelled download',async()=>{
    const stop=new AbortController();stop.abort();const fetcher=vi.fn<typeof fetch>().mockRejectedValue(new Error('request cancelled'));
    await expect(downloadSnapshot(job,parseAnalysisLimits({}),stop.signal,undefined,fetcher)).rejects.toMatchObject({name:'AbortError'});
  });
  it('maps metadata stream disconnects to a safe retryable failure',async()=>{
    const stream=new ReadableStream({start(controller){controller.error(new TypeError('private socket detail'));}});
    await expect(downloadSnapshot(job,parseAnalysisLimits({}),new AbortController().signal,undefined,vi.fn<typeof fetch>().mockResolvedValue(new Response(stream)))).rejects.toThrow(/^GITHUB_UNAVAILABLE$/);
  });
});
