"use client";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { findingGuide } from "@/lib/explanations";
import type { FindingView } from "./project-workbench";
import { useState } from "react";
import { SourceViewer } from "./source-viewer";

export function FindingCard({ finding, sourceUrl }: { finding: FindingView; sourceUrl: (path: string, line?: number) => string }) {
  const guide = findingGuide(finding.ruleId);
  const [opened, setOpened] = useState(false);
  return <details className="finding-row" onToggle={(event) => { if (event.target === event.currentTarget) setOpened(event.currentTarget.open); }}><summary><span className={`severity-indicator severity-${finding.severity}`} /><div><strong>{guide.title}</strong><span>{finding.path}:{finding.lineStart}</span></div><span className={`severity-badge severity-${finding.severity}`}>{finding.severity}</span><ChevronRight size={16} /></summary>
    <div className="finding-detail"><h4>What this means</h4><p>{guide.meaning}</p><p className="guide-caution">{guide.caution}</p>
      <h4>Where to investigate</h4><a href={sourceUrl(finding.path, finding.lineStart)} target="_blank" rel="noopener noreferrer">{finding.path} · line {finding.lineStart}{finding.lineEnd !== finding.lineStart ? `–${finding.lineEnd}` : ""} <ArrowUpRight size={13} /></a>
      {opened && <SourceViewer findingId={finding.id} expectedPath={finding.path} />}
      <h4>What to do next</h4><ol className="fix-checklist">{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <details className="finding-technical"><summary>Technical details and rule evidence</summary><p><code>{finding.ruleId}</code></p><p>{finding.message}</p><p>{finding.remediation}</p><p>Confidence describes recognition of this code pattern, not proof of its impact: {finding.confidence}.</p></details>
    </div>
  </details>;
}
