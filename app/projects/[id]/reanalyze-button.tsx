"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { LoaderCircle, RefreshCw } from "lucide-react";

export function ReanalyzeButton({ projectId, label="Run updated analysis" }: { projectId: string; label?:string }) {
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const router = useRouter();
  async function run() {
    setPending(true); setMessage("");
    try {
      const response = await fetch(`/api/projects/${projectId}/analyze`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          ACTIVE_JOB_EXISTS: "An analysis is already active. Check its status on the dashboard.",
          IP_RATE_LIMIT: "Too many requests from this network. Wait before trying again.",
  ABUSE_PROTECTION_UNAVAILABLE: "Request protection is temporarily unavailable. Please try again shortly.",
  IMPORT_RATE_LIMIT: "The hourly import request limit has been reached. Wait for the limit to reset before trying again.",
          SNAPSHOT_LIMIT: "This repository has reached its snapshot allowance. A new scan could not be created.",
          RETRY_LIMIT: "This snapshot has reached its retry limit.",
          GLOBAL_JOB_LIMIT: "The analysis queue is full. Please try again later.",
          UNAUTHENTICATED: "Your session expired. Sign in again to request an analysis.",
          IMPORT_SETUP_REQUIRED: "The analysis database update is not available yet. Check the migration setup.",
          GITHUB_RATE_LIMIT: "GitHub's request limit has been reached. Please try again later.",
        };
        setMessage(messages[body.error?.code] ?? "Analysis could not be queued. Check the dashboard or try again later."); return;
      }
      if (body.status === "succeeded") { setMessage("This commit already has results for the installed analyzer. No new scan was queued."); return; }
      router.push("/dashboard"); router.refresh();
    } catch { setMessage("The request failed. Please try again."); }
    finally { setPending(false); }
  }
  return <div className="reanalyze-control"><button className="secondary small-button" onClick={run} disabled={pending}>{pending ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}{pending?"Queuing…":label}</button>{message && <p role="status" className="coverage-inline">{message} <Link href="/dashboard">View analysis status</Link> · <Link href={`/projects/${projectId}?view=history`}>Manage snapshots</Link></p>}</div>;
}
