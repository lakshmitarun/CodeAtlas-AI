import {setTimeout as pause} from "node:timers/promises";
import type {ClaimedJob} from "./contracts";

export function transientDatabaseError(error:unknown) {
  const code=error&&typeof error==="object"&&"code" in error?String(error.code):"";
  return /^08[A-Z0-9]{3}$/.test(code)||["57P01","57P02","57P03","53300","ECONNRESET","ECONNREFUSED","ETIMEDOUT","EPIPE","ENOTFOUND","EAI_AGAIN","ENETUNREACH"].includes(code);
}

export async function workerLoop(db:{ready:()=>Promise<void>;claim:()=>Promise<ClaimedJob|null>},run:(job:ClaimedJob)=>Promise<void>,stop:AbortSignal,
  options:{once?:boolean;ready?:()=>void;log?:(event:object)=>void;wait?:(ms:number,signal:AbortSignal)=>Promise<void>;random?:()=>number}={}) {
  const wait=options.wait??(async(ms,signal)=>{try{await pause(ms,undefined,{signal});}catch(error){if(!signal.aborted)throw error;}});
  let connected=false,failures=0;
  while(!stop.aborted) {
    let job:ClaimedJob|null;
    try {
      if(!connected){await db.ready();connected=true;options.ready?.();}
      if(stop.aborted)break;
      job=await db.claim();failures=0;
    } catch(error) {
      if(stop.aborted)break;
      if(options.once||!transientDatabaseError(error))throw error;
      connected=false;
      const delay=Math.min(30000,1000*2**Math.min(failures++,5))+Math.floor((options.random??Math.random)()*250);
      options.log?.({event:"worker_database_retry",code:"DATABASE_UNAVAILABLE",delayMs:delay});
      await wait(delay,stop);continue;
    }
    // If shutdown arrived during claim, let runJob relinquish the new lease
    // using its WORKER_STOPPED path; never silently abandon a returned claim.
    if(job)await run(job);
    if(options.once||stop.aborted)break;
    if(!job)await wait(5000,stop);
  }
}
