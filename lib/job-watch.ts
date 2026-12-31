import {z} from "zod";

const jobSchema=z.object({job:z.object({id:z.uuid(),status:z.enum(["queued","running","succeeded","failed","cancelled"]),progress:z.number().int().min(0).max(100),cancel_requested:z.boolean(),error_code:z.string().nullable()})});

// One bounded request at a time; an unmounted view cannot refresh a new page.
export function watchJob(jobId:string,{signal,onChange,onError,fetchJob=fetch,isVisible=()=>true,intervalMs=4000}:{
  signal:AbortSignal;onChange:()=>void;onError:(message:string)=>void;
  fetchJob?:typeof fetch;isVisible?:()=>boolean;intervalMs?:number;
}) {
  let timer:ReturnType<typeof setTimeout>|undefined,previous="",failures=0,stopped=false;
  const stop=()=>{stopped=true;if(timer)clearTimeout(timer);signal.removeEventListener("abort",stop);};
  signal.addEventListener("abort",stop,{once:true});
  async function poll(){
    if(signal.aborted||stopped)return;
    let terminal=false;
    try{
      if(!isVisible())return;
      const response=await fetchJob(`/api/jobs/${jobId}`,{cache:"no-store",signal});
      if(!response.ok)throw new Error(response.status===401?"SESSION_EXPIRED":"STATUS_UNAVAILABLE");
      const parsed=jobSchema.safeParse(await response.json());
      if(!parsed.success||parsed.data.job.id!==jobId)throw new Error("STATUS_UNAVAILABLE");
      if(signal.aborted||stopped)return;
      const job=parsed.data.job;
      const fingerprint=JSON.stringify([job.status,job.progress,job.cancel_requested,job.error_code]);
      failures=0;onError("");
      if(fingerprint!==previous){previous=fingerprint;onChange();}
      terminal=!["queued","running"].includes(job.status);
    }catch(error){
      if(signal.aborted||stopped)return;
      failures++;
      onError(error instanceof Error&&error.message==="SESSION_EXPIRED"?"Your session expired. Refresh to sign in again.":"Automatic status updates are temporarily unavailable. You can still refresh manually.");
    }finally{
      if(!signal.aborted&&!stopped&&!terminal)timer=setTimeout(()=>void poll(),Math.min(intervalMs*2**Math.min(failures,3),30000));
      else signal.removeEventListener("abort",stop);
    }
  }
  if(!signal.aborted)timer=setTimeout(()=>void poll(),1000);
  return stop;
}
