import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {watchJob} from "../lib/job-watch";

const id="00000000-0000-4000-8000-000000000001";
function response(status="queued",progress=0,jobId=id){return Response.json({job:{id:jobId,status,progress,cancel_requested:false,error_code:null}});}
function setup(fetchJob:typeof fetch,isVisible=()=>true){
  const controller=new AbortController(),onChange=vi.fn(),onError=vi.fn();
  const stop=watchJob(id,{signal:controller.signal,onChange,onError,fetchJob,isVisible});
  return {controller,onChange,onError,stop};
}
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();});
describe("automatic analysis status updates",()=>{
  it("refreshes changed progress and terminal results, then stops polling",async()=>{
    const fetchJob=vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockResolvedValueOnce(response()).mockResolvedValueOnce(response("running",40)).mockResolvedValueOnce(response("succeeded",100));
    const {onChange}=setup(fetchJob);
    await vi.advanceTimersByTimeAsync(13000);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(fetchJob).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchJob).toHaveBeenCalledTimes(4);
    expect(fetchJob).toHaveBeenCalledWith(`/api/jobs/${id}`,expect.objectContaining({cache:"no-store",signal:expect.any(AbortSignal)}));
  });
  it("backs off safely on malformed results and recovers without exposing server diagnostics",async()=>{
    const fetchJob=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({private:"secret diagnostic"})).mockResolvedValueOnce(response("failed",0));
    const {onChange,onError}=setup(fetchJob);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChange).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("temporarily unavailable"));
    await vi.advanceTimersByTimeAsync(7999);expect(fetchJob).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);expect(onChange).toHaveBeenCalledTimes(1);expect(onError).toHaveBeenLastCalledWith("");
  });
  it("rejects a different job and explains an expired session",async()=>{
    const fetchJob=vi.fn<typeof fetch>().mockResolvedValueOnce(response("running",30,"00000000-0000-4000-8000-000000000002")).mockResolvedValueOnce(new Response(null,{status:401}));
    const {onChange,onError}=setup(fetchJob);
    await vi.advanceTimersByTimeAsync(9000);
    expect(onChange).not.toHaveBeenCalled();expect(onError).toHaveBeenLastCalledWith("Your session expired. Refresh to sign in again.");
  });
  it.each(["abort","stop"])("ignores late responses after %s and never overlaps requests",async(mode)=>{
    let resolve!:(value:Response)=>void;
    const fetchJob=vi.fn<typeof fetch>(()=>new Promise<Response>(done=>{resolve=done;}));
    const {controller,stop,onChange,onError}=setup(fetchJob);
    await vi.advanceTimersByTimeAsync(20000);expect(fetchJob).toHaveBeenCalledTimes(1);
    if(mode==="abort")controller.abort();else stop();
    resolve(response("succeeded",100));await vi.advanceTimersByTimeAsync(60000);
    expect(onChange).not.toHaveBeenCalled();expect(onError).not.toHaveBeenCalled();expect(fetchJob).toHaveBeenCalledTimes(1);
  });
  it("defers requests while hidden and resumes when visible",async()=>{
    let visible=false;const fetchJob=vi.fn<typeof fetch>().mockResolvedValue(response("cancelled"));const {onChange}=setup(fetchJob,()=>visible);
    await vi.advanceTimersByTimeAsync(5000);expect(fetchJob).not.toHaveBeenCalled();
    visible=true;await vi.advanceTimersByTimeAsync(4000);expect(onChange).toHaveBeenCalledTimes(1);
  });
});
