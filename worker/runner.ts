import { performance } from "node:perf_hooks";
import { downloadSnapshot } from "./github";
import { analyzeIsolated } from "./sandbox";
import { database } from "./database";
import type { ClaimedJob, workerConfig } from "./contracts";
import {transientDatabaseError} from "./lifecycle";

const safeCodes=new Set(['WORKER_STOPPED','GITHUB_UNAVAILABLE','GITHUB_RATE_LIMIT','REPOSITORY_UNAVAILABLE','REPOSITORY_NOT_PUBLIC','REPOSITORY_CHANGED',
  'ARCHIVE_LIMIT','UNSAFE_ARCHIVE','SOURCE_FILE_LIMIT','FILE_COUNT_LIMIT','BINARY_SOURCE','UNSUPPORTED_REPOSITORY','PARSER_FAILED','RESULT_LIMIT','INPUT_LIMIT','INVALID_PARSER_RESULT','SANDBOX_CLEANUP_FAILED','ANALYSIS_TIMEOUT',
  'SANDBOX_UNAVAILABLE','SANDBOX_QUOTA','SANDBOX_AUTH_FAILED','SANDBOX_FAILED','SANDBOX_POLICY_FAILED']);

export async function runJob(job:ClaimedJob,db:Pick<ReturnType<typeof database>,'heartbeat'|'publish'|'finish'>,config:ReturnType<typeof workerConfig>,stop:AbortSignal) {
  const controller=new AbortController();
  let progress=5,cancelled=false,timedOut=false,leaseLost=false;
  const remaining=Math.min(config.limits.ANALYSIS_TIMEOUT_MS,new Date(job.deadlineAt).getTime()-Date.now());
  const deadline=setTimeout(()=>{timedOut=true;controller.abort();},Math.max(1,remaining));
  if(remaining<=0){timedOut=true;controller.abort();}
  const onStop=()=>controller.abort();stop.addEventListener('abort',onStop,{once:true});
  let beating=false;
  let beatTask:Promise<void>=Promise.resolve();
  const beat=()=>{
    if(beating)return beatTask;
    beating=true;
    beatTask=(async()=>{
      try{const state=await db.heartbeat(job,progress);if(state.cancelRequested){cancelled=true;controller.abort();}}
      catch{leaseLost=true;controller.abort();}
      finally{beating=false;}
    })();
    return beatTask;
  };
  const interval=setInterval(()=>{void beat();},5000);
  const started=performance.now();
  let phase:"download"|"parse"|"publish"="download";
  try{
    if(stop.aborted)throw new Error('WORKER_STOPPED');
    controller.signal.throwIfAborted();
    await beat();controller.signal.throwIfAborted();
    const source=await downloadSnapshot(job,config.limits,controller.signal,config.token);
    progress=55;await beat();controller.signal.throwIfAborted();
    phase="parse";
    const result=await analyzeIsolated(source.files,source.excludedEntries,config.sandbox,controller.signal);
    progress=90;await beat();controller.signal.throwIfAborted();
    // A late heartbeat after atomic publication would correctly report a lost
    // lease. Stop it first so it cannot race publication and mislabel success.
    clearInterval(interval);await beatTask;controller.signal.throwIfAborted();
    phase="publish";
    const published=await db.publish(job,result);
    if(published!==true){leaseLost=true;throw new Error('LEASE_LOST');}
    console.log(JSON.stringify({event:'analysis_succeeded',jobId:job.jobId,files:result.files.length,findings:result.findings.length,durationMs:Math.round(performance.now()-started)}));
  }catch(error){
    const raw=error instanceof Error?error.message:'';
    if(raw==='LEASE_LOST')leaseLost=true;
    if(raw==='CANCEL_REQUESTED')cancelled=true;
    const code=timedOut?'ANALYSIS_TIMEOUT':stop.aborted?'WORKER_STOPPED':cancelled?'CANCEL_REQUESTED':phase==='publish'&&transientDatabaseError(error)?'DATABASE_UNAVAILABLE':safeCodes.has(raw)?raw:'ANALYSIS_FAILED';
    if(!leaseLost)await db.finish(job,code,['GITHUB_UNAVAILABLE','GITHUB_RATE_LIMIT','WORKER_STOPPED','DATABASE_UNAVAILABLE','SANDBOX_UNAVAILABLE'].includes(code)).catch(()=>{});
    console.log(JSON.stringify({event:cancelled?'analysis_cancelled':'analysis_failed',jobId:job.jobId,code:leaseLost?'LEASE_LOST':code}));
    if(['SANDBOX_CLEANUP_FAILED','SANDBOX_AUTH_FAILED','SANDBOX_QUOTA','SANDBOX_POLICY_FAILED'].includes(raw))throw error;
  }finally{
    clearInterval(interval);clearTimeout(deadline);stop.removeEventListener('abort',onStop);await beatTask;
  }
}
