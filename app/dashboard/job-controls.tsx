"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, X } from "lucide-react";

export function JobControls({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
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
  </div>;
}
