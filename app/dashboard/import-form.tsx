"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, FolderGit2, GitBranch, LoaderCircle, ShieldCheck } from "lucide-react";

export const importMessages: Record<string, string> = {
  INVALID_REPOSITORY: "Enter owner/repository or a complete https://github.com/owner/repository URL.",
  REPOSITORY_NOT_FOUND: "That repository or its default branch was not found. Check the URL and make sure the repository is public and has a commit.",
  PUBLIC_REPOSITORIES_ONLY: "Only public repositories are supported.",
  REPOSITORY_MOVED: "The repository was moved or renamed. Use its current GitHub URL.",
  REPOSITORY_DISABLED: "This repository is disabled on GitHub.",
  EMPTY_REPOSITORY: "This repository has no commits to import yet.",
  REPOSITORY_ID_CHANGED: "The repository identity changed. Import its current URL as a new project.",
  GITHUB_RATE_LIMIT: "GitHub's request limit was reached. Try again after the wait time below.",
  IP_RATE_LIMIT: "Too many requests from this network. Wait before trying again.",
  ABUSE_PROTECTION_UNAVAILABLE: "Request protection is temporarily unavailable. Please try again shortly.",
  IMPORT_RATE_LIMIT: "The import allowance was reached. Try again in an hour.",
  ACTIVE_JOB_EXISTS: "You already have a queued or running analysis. Cancel it before importing another repository.",
  PROJECT_LIMIT: "Your workspace has reached its 20-project limit.",
  SNAPSHOT_LIMIT: "This project has reached its snapshot allowance.",
  RETRY_LIMIT: "This snapshot has reached its 3-job retry limit.",
  GLOBAL_JOB_LIMIT: "The analysis queue is full. Try again when queued jobs have finished.",
  IMPORT_SETUP_REQUIRED: "Repository import needs a database update. Ask the app owner to apply the repository import migration.",
  UNAUTHENTICATED: "Your session expired. Sign in again.",
};

export function ImportForm() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const repository = new FormData(form).get("repository");
    setPending(true); setMessage(""); setFailed(false);
    try {
      const response = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository }) });
      const body = await response.json();
      if (!response.ok) {
        setFailed(true);
        setMessage((importMessages[body.error?.code] ?? "Import could not finish. Please try again shortly.") +
          (body.retryAfter ? ` Wait ${body.retryAfter} seconds.` : ""));
        return;
      }
      setMessage(`${body.repository} ${body.reused ? "is already imported" : "was imported"} at commit ${body.commitSha.slice(0, 7)}. ${body.status === "succeeded" ? "Existing analysis is available." : "Analysis is queued and will wait for the worker."}`);
      form.reset(); router.refresh();
    } catch { setFailed(true); setMessage("Could not reach the import service. Check your connection and try again."); }
    finally { setPending(false); }
  }

  return <section className="import-panel" id="repository-import" aria-label="Import a GitHub repository">
    <div className="import-panel-header"><span className="import-panel-icon"><FolderGit2 size={21} /></span><div><h2>Bring your next repository into focus.</h2>
    <p>Start with a public GitHub URL. We’ll take it from there.</p></div></div>
    <form onSubmit={submit} className="import-panel-form">
      <label htmlFor="repository">Public GitHub repository</label>
      <div className="import-input-row"><div className="import-input"><GitBranch size={16} /><input id="repository" name="repository" placeholder="https://github.com/owner/repository" maxLength={250} required disabled={pending} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></div>
      <button type="submit" disabled={pending}>{pending ? <LoaderCircle size={14} className="spinning" /> : <ArrowRight size={14} />}{pending ? "Importing…" : "Import repository"}</button></div>
      <p className="import-small-print"><ShieldCheck size={10} />Public repositories only. Your repository code is never executed.</p>
    </form>
    {message && <p className="notice" role={failed ? "alert" : "status"}>{message}</p>}
  </section>;
}
