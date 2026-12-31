"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, X } from "lucide-react";
import {watchJob} from "@/lib/job-watch";

export function JobControls({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [statusMessage,setStatusMessage]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    watchJob(jobId,{signal:controller.signal,onChange:()=>router.refresh(),onError:setStatusMessage,isVisible:()=>document.visibilityState==="visible"});
    return()=>controller.abort();
  },[jobId,router]);
  async function cancel() {
    setPending(true); setMessage("");
    try {
      const response = await fetch(`/api/jobs/${jobId}`, { method: "DELETE" });
      if (!response.ok) { setMessage("The job could not be cancelled. Refresh and try again."); return; }
      setMessage("Cancellation requested."); router.refresh();
    } catch { setMessage("Could not reach the server. Please try again."); }
    finally { setPending(false); }
  }
  return <div className="job-controls"><button type="button" onClick={cancel} disabled={pending}><X size={12} />{pending ? "Cancelling…" : "Cancel"}</button>
    <button type="button" onClick={() => router.refresh()}><RefreshCw size={11} />Refresh status</button>
    {message && <p role="status">{message}</p>}
    {statusMessage&&<p role="status">{statusMessage}</p>}
  </div>;
}
