import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {workerLoop,transientDatabaseError} from "../worker/lifecycle";
import {workerConfig,type ClaimedJob} from "../worker/contracts";
import {analyze} from "../worker/parser/analyze.mjs";

const mocks=vi.hoisted(()=>({download:vi.fn(),parse:vi.fn()}));
vi.mock('../worker/github',()=>({downloadSnapshot:mocks.download}));
vi.mock('../worker/sandbox',()=>({analyzeIsolated:mocks.parse}));
import {runJob} from "../worker/runner";

const job:ClaimedJob={jobId:'00000000-0000-4000-8000-000000000001',snapshotId:'00000000-0000-4000-8000-000000000002',leaseToken:'00000000-0000-4000-8000-000000000003',owner:'octocat',repo:'Hello-World',githubRepoId:1,commitSha:'a'.repeat(40),analyzerVersion:'js-ts-v16',deadlineAt:new Date(Date.now()+120000).toISOString()};
const files=[{path:'a.ts',content:'export const a=1;'}];
const config=()=>workerConfig({WORKER_DATABASE_URL:'postgres://codeatlas_runner:test@localhost/postgres',WORKER_SANDBOX:'process',WORKER_ALLOW_LOCAL_PROCESS:'1'});
beforeEach(()=>{vi.useRealTimers();vi.clearAllMocks();mocks.download.mockResolvedValue({files,excludedEntries:0});mocks.parse.mockResolvedValue(analyze(files));vi.spyOn(console,'log').mockImplementation(()=>{});});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
const adapter=()=>({heartbeat:vi.fn().mockResolvedValue({cancelRequested:false}),publish:vi.fn().mockResolvedValue(true),finish:vi.fn().mockResolvedValue(true)});
const events=()=>vi.mocked(console.log).mock.calls.map(([value])=>JSON.parse(value));

describe('job failure and publication fencing',()=>{
  it.each(['SANDBOX_CLEANUP_FAILED','SANDBOX_AUTH_FAILED','SANDBOX_QUOTA','SANDBOX_POLICY_FAILED'])('stops claiming work after a hosted sandbox fatal error: %s',async code=>{
    const db=adapter();mocks.parse.mockRejectedValue(new Error(code));
    await expect(runJob(job,db,config(),new AbortController().signal)).rejects.toThrow(code);
    expect(db.publish).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(job,code,false);
    expect(events()).toMatchObject([{event:'analysis_failed',code}]);
  });
  it('retries a transient Sandbox provider outage without publishing a result',async()=>{
    const db=adapter();mocks.parse.mockRejectedValue(new Error('SANDBOX_UNAVAILABLE'));
    await runJob(job,db,config(),new AbortController().signal);expect(db.publish).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(job,'SANDBOX_UNAVAILABLE',true);
  });
  it('does not announce success when publication returns false',async()=>{
    const db=adapter();db.publish.mockResolvedValue(false);await runJob(job,db,config(),new AbortController().signal);
    expect(events()).toMatchObject([{event:'analysis_failed',code:'LEASE_LOST'}]);expect(db.finish).not.toHaveBeenCalled();
  });
  it.each(['LEASE_LOST','CANCEL_REQUESTED'])('handles a late publication %s without a false success',async code=>{
    const db=adapter();db.publish.mockRejectedValue(new Error(code));await runJob(job,db,config(),new AbortController().signal);
    expect(events().some(event=>event.event==='analysis_succeeded')).toBe(false);
    if(code==='LEASE_LOST')expect(db.finish).not.toHaveBeenCalled();else expect(db.finish).toHaveBeenCalledWith(job,'CANCEL_REQUESTED',false);
  });
  it('retries a transient publication database failure without printing its details',async()=>{
    const db=adapter();db.publish.mockRejectedValue(Object.assign(new Error('postgres://private:secret@private-host'),{code:'ECONNRESET'}));
    await runJob(job,db,config(),new AbortController().signal);
    expect(db.finish).toHaveBeenCalledWith(job,'DATABASE_UNAVAILABLE',true);expect(JSON.stringify(events())).not.toContain('private');
  });
  it('stops before download when the deadline has already expired',async()=>{
    const db=adapter();await runJob({...job,deadlineAt:new Date(Date.now()-1000).toISOString()},db,config(),new AbortController().signal);
    expect(mocks.download).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(expect.anything(),'ANALYSIS_TIMEOUT',false);
  });
  it('relinquishes a claim returned during shutdown without downloading source',async()=>{
    const db=adapter(),stop=new AbortController();stop.abort();await runJob(job,db,config(),stop.signal);
    expect(mocks.download).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(job,'WORKER_STOPPED',true);
  });
  it('honors cancellation at the initial heartbeat',async()=>{
    const db=adapter();db.heartbeat.mockResolvedValue({cancelRequested:true});await runJob(job,db,config(),new AbortController().signal);
    expect(mocks.download).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(job,'CANCEL_REQUESTED',false);
  });
  it('does not finish or publish after a heartbeat loses the lease',async()=>{
    const db=adapter();db.heartbeat.mockRejectedValue(new Error('LEASE_LOST'));await runJob(job,db,config(),new AbortController().signal);
    expect(db.finish).not.toHaveBeenCalled();expect(db.publish).not.toHaveBeenCalled();
  });
  it('aborts a running parser when its deadline expires',async()=>{
    vi.useFakeTimers();const db=adapter();
    mocks.parse.mockImplementation((_files,_excluded,_mode,signal:AbortSignal)=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('ANALYSIS_ABORTED')),{once:true})));
    const run=runJob({...job,deadlineAt:new Date(Date.now()+100).toISOString()},db,config(),new AbortController().signal);
    await vi.advanceTimersByTimeAsync(101);await run;
    expect(db.publish).not.toHaveBeenCalled();expect(db.finish).toHaveBeenCalledWith(expect.anything(),'ANALYSIS_TIMEOUT',false);
  });
  it('does not send heartbeats after entering atomic publication',async()=>{
    vi.useFakeTimers();const db=adapter();let finish!:()=>void;
    db.publish.mockImplementation(()=>new Promise(resolve=>{finish=()=>resolve(true);}));
    const run=runJob(job,db,config(),new AbortController().signal);await vi.advanceTimersByTimeAsync(0);
    expect(db.publish).toHaveBeenCalledTimes(1);const count=db.heartbeat.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10000);expect(db.heartbeat).toHaveBeenCalledTimes(count);finish();await run;
    expect(events()[0].event).toBe('analysis_succeeded');
  });
  it('propagates uncertain Docker cleanup so the supervisor stops claiming jobs',async()=>{
    const db=adapter();mocks.parse.mockRejectedValue(new Error('SANDBOX_CLEANUP_FAILED'));
    await expect(runJob(job,db,config(),new AbortController().signal)).rejects.toThrow('SANDBOX_CLEANUP_FAILED');
    expect(db.finish).toHaveBeenCalledWith(job,'SANDBOX_CLEANUP_FAILED',false);
  });
  it('keeps invalid parser results terminal and safely coded',async()=>{
    const db=adapter();mocks.parse.mockRejectedValue(new Error('INVALID_PARSER_RESULT'));await runJob(job,db,config(),new AbortController().signal);
    expect(db.finish).toHaveBeenCalledWith(job,'INVALID_PARSER_RESULT',false);
  });
});

describe('worker reconnect lifecycle',()=>{
  it('recovers a temporary idle database outage with bounded backoff and safe logs',async()=>{
    const stop=new AbortController(),log=vi.fn(),wait=vi.fn().mockResolvedValue(undefined),run=vi.fn();
    const db={ready:vi.fn().mockResolvedValue(undefined),claim:vi.fn().mockRejectedValueOnce(Object.assign(new Error('private database detail'),{code:'ECONNRESET'})).mockImplementationOnce(async()=>{stop.abort();return null;})};
    await workerLoop(db,run,stop.signal,{log,wait,random:()=>0});
    expect(db.ready).toHaveBeenCalledTimes(2);expect(wait.mock.calls[0][0]).toBe(1000);expect(JSON.stringify(log.mock.calls)).not.toContain('private');expect(run).not.toHaveBeenCalled();
  });
  it('caps repeated reconnect delays rather than spinning',async()=>{
    const stop=new AbortController(),delays:number[]=[];
    const db={ready:vi.fn().mockRejectedValue(Object.assign(new Error('offline'),{code:'57P03'})),claim:vi.fn()};
    await workerLoop(db,vi.fn(),stop.signal,{random:()=>0,wait:async ms=>{delays.push(ms);if(delays.length===8)stop.abort();}});
    expect(delays).toEqual([1000,2000,4000,8000,16000,30000,30000,30000]);expect(db.claim).not.toHaveBeenCalled();
  });
  it('does not retry credentials, permissions or malformed claim failures',async()=>{
    for(const code of ['28P01','42501','42883','UNSAFE_DATABASE_ROLE']) {
      const db={ready:vi.fn().mockRejectedValue(Object.assign(new Error('redacted'),{code})),claim:vi.fn()},wait=vi.fn();
      await expect(workerLoop(db,vi.fn(),new AbortController().signal,{wait})).rejects.toThrow('redacted');expect(wait).not.toHaveBeenCalled();
    }
  });
  it('keeps once mode bounded on database failure',async()=>{
    const db={ready:vi.fn().mockRejectedValue(Object.assign(new Error('offline'),{code:'ECONNREFUSED'})),claim:vi.fn()},wait=vi.fn();
    await expect(workerLoop(db,vi.fn(),new AbortController().signal,{once:true,wait})).rejects.toThrow('offline');expect(wait).not.toHaveBeenCalled();
  });
  it('hands a newly returned claim to the shutdown handler',async()=>{
    const stop=new AbortController(),run=vi.fn().mockResolvedValue(undefined),db={ready:vi.fn().mockResolvedValue(undefined),claim:vi.fn().mockImplementation(async()=>{stop.abort();return job;})};
    await workerLoop(db,run,stop.signal);expect(run).toHaveBeenCalledExactlyOnceWith(job);
  });
  it('does not swallow a fatal job cleanup failure',async()=>{
    const db={ready:vi.fn().mockResolvedValue(undefined),claim:vi.fn().mockResolvedValue(job)};
    await expect(workerLoop(db,vi.fn().mockRejectedValue(new Error('SANDBOX_CLEANUP_FAILED')),new AbortController().signal)).rejects.toThrow('SANDBOX_CLEANUP_FAILED');expect(db.claim).toHaveBeenCalledTimes(1);
  });
  it('allows only known transport and transient SQLSTATE failures',()=>{
    expect(transientDatabaseError({code:'08006'})).toBe(true);expect(transientDatabaseError({code:'28P01'})).toBe(false);expect(transientDatabaseError(new Error('ECONNRESET'))).toBe(false);
  });
});
