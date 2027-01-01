"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileCode2, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { SourceRedactionNotice } from "./source-redaction-notice";
import { sourceViewSchema, type SourceView } from "@/lib/source-window";

const errorMessages: Record<string, string> = {
  UNAUTHENTICATED: "Your session expired. Sign in again to view this file.",
  NOT_FOUND: "This finding or its source file is no longer available to your account.",
  SOURCE_MISMATCH: "The downloaded file does not match the analyzed snapshot. It has not been displayed because its line numbers may be misleading.",
  GITHUB_RATE_LIMIT: "GitHub's source request limit has been reached. Wait before trying again, or use the pinned GitHub link.",
  SOURCE_TIMEOUT: "GitHub took too long to respond. You can retry loading this file.",
  IP_RATE_LIMIT: "Too many requests from this network. Wait before trying again.",
  ABUSE_PROTECTION_UNAVAILABLE: "Request protection is temporarily unavailable. Please try again shortly.",
  SOURCE_UNAVAILABLE: "The pinned source could not be loaded. The repository may be unavailable or no longer public.",
};

export function SourceViewer({ findingId, expectedPath }: { findingId: string; expectedPath: string }) {
  const [state, setState] = useState<{ key: string; source?: SourceView; error?: string }>({ key: "" });
  const [context, setContext] = useState(15), [retry, setRetry] = useState(0), [copyMessage, setCopyMessage] = useState("");
  const viewport = useRef<HTMLDivElement>(null), focused = useRef<HTMLSpanElement>(null);
  const key = `${findingId}:${context}:${retry}`;
  // Keep verified code visible while a larger context window loads.
  const source = state.key.startsWith(`${findingId}:`) && state.source?.path === expectedPath ? state.source : undefined;
  const loading = state.key !== key;
  const error = state.key === key ? state.error : undefined;
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/findings/${encodeURIComponent(findingId)}/source?context=${context}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(errorMessages[body.error?.code] ?? "The code viewer is unavailable. Please try again.");
      const parsed = sourceViewSchema.safeParse(body.source);
      if (!parsed.success || parsed.data.path !== expectedPath) throw new Error("The source response did not match this finding. Please reload the page.");
      if (!controller.signal.aborted) setState({ key, source: parsed.data });
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setState({ key, error: failure instanceof Error ? failure.message : "The code viewer is unavailable." }); });
    return () => controller.abort();
  }, [findingId, expectedPath, context, key]);
  useEffect(() => {
    if (source && viewport.current && focused.current) viewport.current.scrollTop = Math.max(0, viewport.current.scrollTop + focused.current.getBoundingClientRect().top - viewport.current.getBoundingClientRect().top - viewport.current.clientHeight / 3);
  }, [source]);
  async function copyReference() {
    if (!source) return;
    try { await navigator.clipboard.writeText(`${source.path}:${source.focusStart} (commit ${source.commitSha})`); setCopyMessage("Reference copied"); }
    catch { setCopyMessage("Copy unavailable. Select the file path and line number instead."); }
  }
  return <section className="source-viewer" aria-label="Code at the reported location">
    <div className="source-viewer-heading"><span><FileCode2 size={16} />Code at the reported location</span>{source && <button className="secondary small-button" onClick={copyReference}>{copyMessage === "Reference copied" ? <Check size={13} /> : <Copy size={13} />}Copy reference</button>}</div>
    {!source && !error && <div className="source-viewer-status" role="status"><LoaderCircle size={20} className="spinning" /><span>Loading and verifying the code from this scan’s commit…</span></div>}
    {error && <div className="source-viewer-status source-viewer-error" role="alert"><TriangleAlert size={22} /><p>{error}</p><button className="secondary small-button" onClick={() => setRetry((value) => value + 1)}><RefreshCw size={13} />Retry loading code</button></div>}
    {source && <><div className="source-file-bar"><code>{source.path}</code><span>Original verified against scan · commit {source.commitSha.slice(0, 7)}</span></div>
      <SourceRedactionNotice redaction={source.redaction}/><p className="source-line-explanation">Highlighted {source.focusStart === source.focusEnd ? `line ${source.focusStart} is` : `lines ${source.focusStart}–${source.focusEnd} are`} where this pattern was reported. Read the surrounding code and the review steps below before deciding on a change.</p>
      <div className="source-code-viewport" ref={viewport} tabIndex={0} aria-label={`Read-only ${source.path}, reported lines ${source.focusStart} to ${source.focusEnd}`}><pre className="source-code"><code>{source.lines.map((line) => <span key={line.number} ref={line.number === source.focusStart ? focused : undefined} className={`source-code-line ${line.highlighted ? "is-reported" : ""}`} aria-label={line.highlighted ? `Reported line ${line.number}` : undefined}><span className="source-line-number" aria-hidden="true">{line.number}</span><span className="source-line-text">{line.text || " "}</span></span>)}</code></pre></div>
      <div className="source-viewer-footer"><span>Lines {source.startLine}–{source.endLine} of {source.totalLines} · read-only</span>{(context < 60 || loading) && (source.hasEarlier || source.hasLater) && <button className="secondary small-button" disabled={loading} onClick={() => setContext((value) => Math.min(60, value * 2))}>{loading ? "Loading surrounding code…" : "Show more surrounding code"}</button>}</div>
      {source.clippedFinding && <p className="source-context-note">This finding spans more than the viewer’s 200-line window. The pinned GitHub link opens the complete original, unmasked file.</p>}
      {copyMessage && <p className="source-context-note" role="status">{copyMessage}</p>}
    </>}
  </section>;
}
