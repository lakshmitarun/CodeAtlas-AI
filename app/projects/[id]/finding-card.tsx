"use client";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { findingAssessment, findingGuide } from "@/lib/finding-guidance";
import type { FindingView } from "./project-workbench";
import { useState } from "react";
import { SourceViewer } from "./source-viewer";
import Link from "next/link";

export function FindingCard({ finding, sourceUrl, onShowSource, explorerUrl }: { finding: FindingView; sourceUrl: (path: string, line?: number, end?: number) => string; onShowSource?:()=>void;explorerUrl?:string }) {
  const guide = findingGuide(finding.ruleId);
  const [opened, setOpened] = useState(false);
  return <details className="finding-row" onToggle={(event) => { if (event.target === event.currentTarget) setOpened(event.currentTarget.open); }}><summary><span className={`severity-indicator severity-${finding.severity}`} /><div><strong>{guide.title}</strong><span>{finding.path}:{finding.lineStart}</span></div><span className={`severity-badge severity-${finding.severity}`}>{finding.severity}</span><ChevronRight size={16} /></summary>
    <div className="finding-detail"><p className="finding-assessment">{findingAssessment(finding.ruleId)}</p><h4>What was detected</h4><p>{guide.meaning}</p><div className="finding-observation"><strong>Source observation</strong><p>{finding.message}</p></div><p className="guide-caution">{guide.caution}</p>
      <div className="finding-decision"><h4>Before you change the code</h4><p>{guide.confirm}</p><details className="finding-context"><summary>When this may be intentional</summary><p>{guide.reviewContext}</p></details></div>
      <h4>Why it matters</h4><p>{guide.whyItMatters}</p>
      <h4>Where to investigate</h4><a href={sourceUrl(finding.path, finding.lineStart, finding.lineEnd)} target="_blank" rel="noopener noreferrer">{finding.path} · line {finding.lineStart}{finding.lineEnd !== finding.lineStart ? `–${finding.lineEnd}` : ""} · GitHub original (unmasked) <ArrowUpRight size={13} /></a>
      {explorerUrl&&<Link href={explorerUrl}>Open full file in explorer</Link>}
      {onShowSource ? <button className="secondary small-button" onClick={onShowSource}>Show reported lines in file</button> : opened && <SourceViewer findingId={finding.id} expectedPath={finding.path} />}
      <h4>How to investigate and fix</h4><ol className="fix-checklist">{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <h4>How to verify a fix</h4><ol className="fix-checklist">{guide.verify.map((step) => <li key={step}>{step}</li>)}</ol>
      {!!guide.examples?.length && <details className="finding-examples"><summary>Illustrative fix examples</summary><p>Adapt these examples after reviewing your code. They are not verified replacements or automatically applied fixes.</p>{guide.examples.map(example => <section key={example.title}><h4>{example.title}</h4><p>{example.when}</p><pre tabIndex={0} aria-label={example.title}><code>{example.code}</code></pre></section>)}</details>}
      <details className="finding-technical"><summary>Technical details and rule evidence</summary><p><code>{finding.ruleId}</code></p><p>{finding.remediation}</p><p>Confidence describes recognition of this code pattern, not proof of its impact: {finding.confidence}.</p></details>
    </div>
  </details>;
}
