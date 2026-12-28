"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, CircleCheck, FileCode2, GitCommitHorizontal, GitFork, Info, LayoutDashboard, LoaderCircle, Network, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import type { GraphData } from "@/lib/graph";
import { FileExplorer } from "./file-explorer";
import { FlowExplorer } from "./flow-explorer";
import { ReanalyzeButton } from "./reanalyze-button";
import { FindingCard } from "./finding-card";
import { findingCheckLabel } from "@/lib/finding-guidance";
import { fileHref } from "@/lib/file-explorer";
import { RepositoryOverview } from "./repository-overview";

const ArchitectureGraph = dynamic(() => import("./architecture-graph"), { ssr: false, loading: () => <div className="graph-loading"><LoaderCircle className="spinning" size={24} /><strong>Drawing your architecture…</strong><span>Connecting the pieces of your repository.</span></div> });
export type FindingView = { id: string; ruleId: string; severity: string; confidence: string; path: string; lineStart: number; lineEnd: number; message: string; remediation: string };
export type SnapshotView = { id: string; commitSha: string; createdAt: string; analyzerVersion: string; files: number; frameworks: string[]; unresolvedImports: number; excludedEntries: number; limitations: string[]; externalImports?: number; assetImports?: number; escapedJsonLd?: {path: string; line_start: number; line_end: number}[]; checks?: string[] };

export function ProjectWorkbench({ project, snapshot, findings, findingCount, initialView = "overview", initialFlowId }: {
  project: { id: string; owner: string; repo: string }; snapshot: SnapshotView; findings: FindingView[]; findingCount: number; initialView?: string; initialFlowId?: string;
}) {
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [severity, setSeverity] = useState("all");
  const [findingSearch, setFindingSearch] = useState("");
  const tabs = [{ id: "overview", label: "Overview", icon: LayoutDashboard }, { id: "architecture", label: "Architecture", icon: Network },
    { id: "flows", label: "API & database", icon: GitFork }, { id: "findings", label: "Findings", icon: TriangleAlert }, { id: "files", label: "Files", icon: FileCode2 }];
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/snapshots/${snapshot.id}/graph`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(response.status === 401 ? "Your session expired. Sign in again to load this analysis." : "The repository analysis couldn’t be loaded. Please try again.");
      const body = await response.json();
      if (!body.graph || !Array.isArray(body.graph.files) || !Array.isArray(body.graph.edges)) throw new Error("The analysis response was incomplete. Please try again.");
      if (!controller.signal.aborted) { setGraph(body.graph); setError(""); }
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [snapshot.id, retry]);

  const filteredFindings = findings.filter((finding) => (severity === "all" || finding.severity === severity) && `${finding.path} ${finding.ruleId} ${finding.message}`.toLowerCase().includes(findingSearch.toLowerCase()));
  const sourceUrl = (path: string, line?: number, end?: number) => `https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/blob/${snapshot.commitSha}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}${end && end > line ? `-L${end}` : ""}` : ""}`;
  const date = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(snapshot.createdAt));
  const loading = <div className="graph-loading"><LoaderCircle className="spinning" size={24} /><strong>Loading repository connections…</strong><span>Your map is built from the completed snapshot.</span></div>;
  const errorPanel = <div className="graph-loading"><TriangleAlert size={25} /><strong>We couldn’t load this analysis</strong><p>{error}</p><button className="secondary small-button" onClick={() => { setError(""); setRetry((value) => value + 1); }}>Try again</button></div>;

  return <div className="project-workbench">
    <Link href="/dashboard" className="back-link"><ArrowLeft size={13} />All repositories</Link>
    <div className="project-heading"><div><div className="project-owner"><GitFork size={14} />{project.owner}<ChevronRight size={13} /><span>Repository</span></div><h1>{project.repo}</h1>
      <p>Follow the connections. Understand the code.</p></div><a className="button secondary small-button" href={`https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}`} target="_blank" rel="noopener noreferrer">View on GitHub <ArrowUpRight size={15} /></a></div>
    <div className="snapshot-bar"><span className="snapshot-success"><CircleCheck size={14} />Analysis complete</span><span className="snapshot-commit"><GitCommitHorizontal size={15} /><code>{snapshot.commitSha.slice(0, 7)}</code></span><span>Scanned {date}</span>
      <div className="snapshot-frameworks">{snapshot.frameworks.map((framework) => <span key={framework}>{framework}</span>)}</div></div>
    <div className="project-metrics"><div><span className="metric-icon blue"><FileCode2 size={17} /></span><strong>{snapshot.files}</strong><span>Files analyzed</span></div>
      <div><span className="metric-icon teal"><Network size={17} /></span><strong>{graph ? graph.edges.length : "—"}</strong><span>Local import records</span></div>
      <div><span className="metric-icon amber"><TriangleAlert size={17} /></span><strong>{findingCount}</strong><span>Potential issues</span></div>
      <div><span className="metric-icon purple"><GitFork size={17} /></span><strong>{snapshot.unresolvedImports}</strong><span>Imports not mapped</span><span className="metric-info" title="Local, declared alias or dynamic imports the resolver could not map. Updated scans count external packages separately."><Info size={13} /></span></div></div>
    <details className="numbers-guide"><summary>What do these numbers mean?</summary><dl><div><dt>Files analyzed</dt><dd>Eligible source and configuration files in this scan. Excluded or unsupported files are outside its coverage.</dd></div><div><dt>Local imports</dt><dd>Code references between files in this repository. The map shows these connections.</dd></div><div><dt>Potential issues</dt><dd>Patterns flagged for review by reading code. A finding is not automatically a confirmed bug or vulnerability.</dd></div><div><dt>Imports not mapped</dt><dd>Import statements the analyzer could not connect to a local file. Dynamic paths or unsupported configuration can cause this; the app may still work.</dd></div></dl><p>Results describe commit <code>{snapshot.commitSha.slice(0, 7)}</code>. Only the supported checks ran; a completed scan is not a complete security audit.</p></details>
    <nav className="project-tabs" aria-label="Repository views">{tabs.map(({ id, label, icon: Icon }) => <Link key={id} className={initialView === id ? "selected" : ""} href={`/projects/${project.id}?view=${id}&snapshot=${snapshot.id}`} aria-current={initialView === id ? "page" : undefined}><Icon size={15} />{label}{id === "findings" && <span>{findingCount}</span>}</Link>)}<span className="tabs-evidence"><ShieldCheck size={13} />Evidence-linked</span></nav>

    {initialView === "architecture" && <section className="architecture-section"><div className="section-heading"><div><h2>Architecture map</h2><p>Your repository’s structure, one connection at a time.</p></div><span className="subtle-badge"><GitCommitHorizontal size={12} />Pinned snapshot</span></div>{error ? errorPanel : graph ? <ArchitectureGraph graph={graph} owner={project.owner} repo={project.repo} projectId={project.id} /> : loading}
      <div className="coverage-inline"><Info size={15} /><p><strong>Know the limits of the map.</strong> {snapshot.unresolvedImports} imports remain unresolved. {snapshot.externalImports !== undefined ? `${snapshot.externalImports} external package imports and ${snapshot.assetImports ?? 0} asset imports are counted separately.` : "This older scan includes external packages in its unresolved count."} Dynamic expressions and unsupported configuration may not appear as connections.</p></div>
    </section>}

    {initialView === "flows" && <section><div className="section-heading"><div><h2>API & database flows</h2><p>Routes, data operations and the source evidence connecting them.</p></div><ReanalyzeButton projectId={project.id} /></div>{error ? errorPanel : !graph ? loading : <FlowExplorer key={initialFlowId??"all"} flows={graph.flows} sourceUrl={sourceUrl} initialRouteId={initialFlowId} allRoutesHref={`/projects/${project.id}?view=flows&snapshot=${snapshot.id}`} fileUrl={(path,line,end)=>{const file=graph.files.find(file=>file.path===path);return file?fileHref(project.id,snapshot.id,file.id,line,end):undefined;}} />}</section>}

    {initialView === "overview" && (error ? errorPanel : !graph ? loading : <RepositoryOverview graph={graph} projectId={project.id} sourceUrl={sourceUrl} findingCount={findingCount} unresolvedImports={snapshot.unresolvedImports} excludedEntries={snapshot.excludedEntries} limitations={snapshot.limitations} />)}

    {initialView === "findings" && <section className="findings-section"><div className="section-heading"><div><h2>Code findings</h2><p>Potential issues, grounded in source evidence.</p></div><ReanalyzeButton projectId={project.id} /></div>
      <details className="plain-guide finding-scope"><summary>Checks included in this scan</summary>{snapshot.checks?.length ? <ul>{snapshot.checks.map(check => <li key={check}>{findingCheckLabel(check)}</li>)}</ul> : <p>This older scan does not record its exact check list. Run updated analysis to use the current checks.</p>}<p>Severity describes potential impact. Confidence describes recognition of a pattern. Neither confirms a bug, attacker-controlled input or runtime execution. This scan does not replace the repository’s own build, tests or a full security review.</p></details>
      <div className="table-toolbar"><div className="search-field"><Search size={15} /><input placeholder="Search findings or file paths…" aria-label="Search findings" value={findingSearch} onChange={(event) => setFindingSearch(event.target.value)} /></div><select aria-label="Filter findings by severity" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">All severities</option>{["critical", "high", "medium", "low", "info"].map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
      {!filteredFindings.length ? <div className="findings-empty"><span><Check size={29} /></span><h3>{findingCount ? "No matching findings" : "No findings from these checks"}</h3><p>{findingCount ? "Adjust the search or severity filter to see other findings." : "The supported rules did not flag a pattern in this snapshot. Unsupported code and runtime problems can still exist; review the scan coverage above."}</p><span className="subtle-badge"><ShieldCheck size={13} />Static analysis only</span></div>
        : <div className="findings-list">{filteredFindings.map((finding) => {const file=graph?.files.find(file=>file.path===finding.path);return <FindingCard key={finding.id} finding={finding} sourceUrl={sourceUrl} explorerUrl={file?fileHref(project.id,snapshot.id,file.id,finding.lineStart,finding.lineEnd):undefined}/>;})}</div>}
      {findingCount > findings.length && <p className="coverage-inline">Showing the first {findings.length} of {findingCount} stored findings. Filters apply to the loaded findings.</p>}
      {!!snapshot.escapedJsonLd?.length && <section className="plain-guide"><h3><ShieldCheck size={18} /> Recognized protection: escaped JSON-LD</h3><p>{snapshot.escapedJsonLd.length} JSON-LD script block(s) serialize data and escape every less-than character before insertion. This prevents data from closing the script element. These blocks are excluded from raw HTML warnings; other application risks still need review.</p><ul>{snapshot.escapedJsonLd.slice(0, 20).map((item) => <li key={`${item.path}:${item.line_start}`}><a href={sourceUrl(item.path, item.line_start, item.line_end)} target="_blank" rel="noreferrer">{item.path}:{item.line_start}–{item.line_end}</a></li>)}</ul>{snapshot.escapedJsonLd.length > 20 && <p>Showing the first 20 recognized blocks.</p>}</section>}
    </section>}

    {initialView === "files" && <section className="files-section"><div className="section-heading"><div><h2>File explorer</h2><p>Read analyzed files, review their findings and follow their import connections.</p></div><span className="subtle-badge">{graph?.files.length ?? snapshot.files} files</span></div>{error ? errorPanel : !graph ? loading : <FileExplorer graph={graph} projectId={project.id} sourceUrl={sourceUrl}/>}</section>}
  </div>;
}
