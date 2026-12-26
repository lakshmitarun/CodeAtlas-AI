import { performance } from "node:perf_hooks";
import { downloadSnapshot } from "./github";
import { analyzeIsolated } from "./sandbox";
import { database } from "./database";
import type { ClaimedJob, workerConfig } from "./contracts";

const safeCodes=new Set(['WORKER_STOPPED','GITHUB_UNAVAILABLE','GITHUB_RATE_LIMIT','REPOSITORY_UNAVAILABLE','REPOSITORY_NOT_PUBLIC','REPOSITORY_CHANGED',
  'ARCHIVE_LIMIT','UNSAFE_ARCHIVE','SOURCE_FILE_LIMIT','FILE_COUNT_LIMIT','BINARY_SOURCE','UNSUPPORTED_REPOSITORY','PARSER_FAILED','RESULT_LIMIT','ANALYSIS_TIMEOUT']);

export async function runJob(job:ClaimedJob,db:Pick<ReturnType<typeof database>,'heartbeat'|'publish'|'finish'>,config:ReturnType<typeof workerConfig>,stop:AbortSignal) {
  const controller=new AbortController();
  let progress=5,cancelled=false,timedOut=false,leaseLost=false;
  const remaining=Math.min(config.limits.ANALYSIS_TIMEOUT_MS,new Date(job.deadlineAt).getTime()-Date.now());
  const deadline=setTimeout(()=>{timedOut=true;controller.abort();},Math.max(1,remaining));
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
  try{
    if(stop.aborted)throw new Error('WORKER_STOPPED');
    await beat();controller.signal.throwIfAborted();
    const source=await downloadSnapshot(job,config.limits,controller.signal,config.token);
    progress=55;await beat();controller.signal.throwIfAborted();
    const result=await analyzeIsolated(source.files,source.excludedEntries,config.sandbox,controller.signal);
    progress=90;await beat();controller.signal.throwIfAborted();
    await db.publish(job,result);
    console.log(JSON.stringify({event:'analysis_succeeded',jobId:job.jobId,files:result.files.length,findings:result.findings.length,durationMs:Math.round(performance.now()-started)}));
  }catch(error){
    const raw=error instanceof Error?error.message:'';
    const code=timedOut?'ANALYSIS_TIMEOUT':stop.aborted?'WORKER_STOPPED':cancelled?'CANCEL_REQUESTED':safeCodes.has(raw)?raw:'ANALYSIS_FAILED';
    if(!leaseLost)await db.finish(job,code,['GITHUB_UNAVAILABLE','GITHUB_RATE_LIMIT','WORKER_STOPPED'].includes(code)).catch(()=>{});
    console.log(JSON.stringify({event:cancelled?'analysis_cancelled':'analysis_failed',jobId:job.jobId,code:leaseLost?'LEASE_LOST':code}));
  }finally{
    clearInterval(interval);clearTimeout(deadline);stop.removeEventListener('abort',onStop);await beatTask;
  }
}
