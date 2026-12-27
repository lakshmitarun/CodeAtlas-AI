"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleCheck, FileCode2, GitCommitHorizontal, GitFork, Info, LayoutDashboard, LoaderCircle, Network, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import type { GraphData } from "@/lib/graph";
import { folderOf } from "@/lib/graph";
import { FlowExplorer } from "./flow-explorer";
import { ReanalyzeButton } from "./reanalyze-button";
import { FindingCard } from "./finding-card";

const ArchitectureGraph = dynamic(() => import("./architecture-graph"), { ssr: false, loading: () => <div className="graph-loading"><LoaderCircle className="spinning" size={24} /><strong>Drawing your architecture…</strong><span>Connecting the pieces of your repository.</span></div> });
export type FindingView = { id: string; ruleId: string; severity: string; confidence: string; path: string; lineStart: number; lineEnd: number; message: string; remediation: string };
export type SnapshotView = { id: string; commitSha: string; createdAt: string; analyzerVersion: string; files: number; frameworks: string[]; unresolvedImports: number; excludedEntries: number; limitations: string[]; externalImports?: number; assetImports?: number; escapedJsonLd?: {path: string; line_start: number; line_end: number}[] };

export function ProjectWorkbench({ project, snapshot, findings, findingCount, initialView = "architecture" }: {
  project: { id: string; owner: string; repo: string }; snapshot: SnapshotView; findings: FindingView[]; findingCount: number; initialView?: string;
}) {
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [fileSearch, setFileSearch] = useState("");
  const [language, setLanguage] = useState("all");
  const [filePage, setFilePage] = useState(0);
  const [severity, setSeverity] = useState("all");
  const [findingSearch, setFindingSearch] = useState("");
  const tabs = [{ id: "overview", label: "Overview", icon: LayoutDashboard }, { id: "architecture", label: "Architecture", icon: Network },
    { id: "flows", label: "API & database", icon: GitFork }, { id: "findings", label: "Findings", icon: TriangleAlert }, { id: "files", label: "Files", icon: FileCode2 }];
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/snapshots/${snapshot.id}/graph`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(response.status === 401 ? "Your session expired. Sign in again to load this map." : "The architecture map couldn’t be loaded. Please try again.");
      const body = await response.json();
      if (!body.graph || !Array.isArray(body.graph.files) || !Array.isArray(body.graph.edges)) throw new Error("The map response was incomplete. Please try again.");
      if (!controller.signal.aborted) { setGraph(body.graph); setError(""); }
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [snapshot.id, retry]);

  const files = useMemo(() => graph?.files.filter((file) => file.path.toLowerCase().includes(fileSearch.toLowerCase()) && (language === "all" || file.language === language)) ?? [], [graph, fileSearch, language]);
  const languages = [...new Set(graph?.files.map((file) => file.language) ?? [])].sort();
  const filteredFindings = findings.filter((finding) => (severity === "all" || finding.severity === severity) && `${finding.path} ${finding.ruleId} ${finding.message}`.toLowerCase().includes(findingSearch.toLowerCase()));
  const sourceUrl = (path: string, line?: number, end?: number) => `https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/blob/${snapshot.commitSha}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}${end && end > line ? `-L${end}` : ""}` : ""}`;
  const date = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(snapshot.createdAt));
  const loading = <div className="graph-loading"><LoaderCircle className="spinning" size={24} /><strong>Loading repository connections…</strong><span>Your map is built from the completed snapshot.</span></div>;
  const errorPanel = <div className="graph-loading"><TriangleAlert size={25} /><strong>We couldn’t load the map</strong><p>{error}</p><button className="secondary small-button" onClick={() => { setError(""); setRetry((value) => value + 1); }}>Try again</button></div>;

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
    <nav className="project-tabs" aria-label="Repository views">{tabs.map(({ id, label, icon: Icon }) => <Link key={id} className={initialView === id ? "selected" : ""} href={`/projects/${project.id}?view=${id}`} aria-current={initialView === id ? "page" : undefined}><Icon size={15} />{label}{id === "findings" && <span>{findingCount}</span>}</Link>)}<span className="tabs-evidence"><ShieldCheck size={13} />Evidence-linked</span></nav>

    {initialView === "architecture" && <section className="architecture-section"><div className="section-heading"><div><h2>Architecture map</h2><p>Your repository’s structure, one connection at a time.</p></div><span className="subtle-badge"><GitCommitHorizontal size={12} />Pinned snapshot</span></div>{error ? errorPanel : graph ? <ArchitectureGraph graph={graph} owner={project.owner} repo={project.repo} /> : loading}
      <div className="coverage-inline"><Info size={15} /><p><strong>Know the limits of the map.</strong> {snapshot.unresolvedImports} imports remain unresolved. {snapshot.externalImports !== undefined ? `${snapshot.externalImports} external package imports and ${snapshot.assetImports ?? 0} asset imports are counted separately.` : "This older scan includes external packages in its unresolved count."} Dynamic expressions and unsupported configuration may not appear as connections.</p></div>
    </section>}

    {initialView === "flows" && <section><div className="section-heading"><div><h2>API & database flows</h2><p>Routes, data operations and the source evidence connecting them.</p></div><ReanalyzeButton projectId={project.id} /></div>{error ? errorPanel : !graph ? loading : <FlowExplorer flows={graph.flows} sourceUrl={sourceUrl} />}</section>}

    {initialView === "overview" && <div className="overview-grid"><section className="panel overview-card"><span className="section-kicker">AT A GLANCE</span><h2>A clearer picture of your repository.</h2><p>Explore the {snapshot.files} eligible files in this snapshot, inspect their local dependencies and review potential issues with source evidence.</p><Link href={`/projects/${project.id}?view=architecture`} className="button small-button">Explore the architecture <ArrowRight size={15} /></Link>
      <div className="overview-facts"><div><span>Analyzer</span><code>{snapshot.analyzerVersion}</code></div><div><span>Excluded archive entries</span><strong>{snapshot.excludedEntries}</strong></div><div><span>Snapshot</span><code title={snapshot.commitSha}>{snapshot.commitSha.slice(0, 12)}</code></div></div></section>
      <section className="panel overview-card"><span className="section-kicker">SCAN COVERAGE</span><h2>Evidence, with context.</h2><p>These results describe the code at a fixed commit. They don’t predict every runtime path or prove the repository is free of issues.</p><ul className="coverage-list">{snapshot.limitations.map((item) => <li key={item}><Info size={15} /><span>{item}</span></li>)}</ul></section></div>}

    {initialView === "findings" && <section className="findings-section"><div className="section-heading"><div><h2>Code findings</h2><p>Potential issues, grounded in source evidence.</p></div><ReanalyzeButton projectId={project.id} /></div>
      <div className="table-toolbar"><div className="search-field"><Search size={15} /><input placeholder="Search findings or file paths…" aria-label="Search findings" value={findingSearch} onChange={(event) => setFindingSearch(event.target.value)} /></div><select aria-label="Filter findings by severity" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">All severities</option>{["critical", "high", "medium", "low", "info"].map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
      {!filteredFindings.length ? <div className="findings-empty"><span><Check size={29} /></span><h3>{findingCount ? "No matching findings" : "No findings from the initial checks"}</h3><p>{findingCount ? "Adjust the search or severity filter to see other findings." : "The initial rules didn’t flag a pattern in this snapshot. This is a starting point, not a complete security review."}</p><span className="subtle-badge"><ShieldCheck size={13} />Static analysis only</span></div>
        : <div className="findings-list">{filteredFindings.map((finding) => <FindingCard key={finding.id} finding={finding} sourceUrl={sourceUrl} />)}</div>}
      {findingCount > findings.length && <p className="coverage-inline">Showing the first {findings.length} of {findingCount} stored findings. Filters apply to the loaded findings.</p>}
      {!!snapshot.escapedJsonLd?.length && <section className="plain-guide"><h3><ShieldCheck size={18} /> Recognized protection: escaped JSON-LD</h3><p>{snapshot.escapedJsonLd.length} JSON-LD script block(s) serialize data and escape every less-than character before insertion. This prevents data from closing the script element. These blocks are excluded from raw HTML warnings; other application risks still need review.</p><ul>{snapshot.escapedJsonLd.slice(0, 20).map((item) => <li key={`${item.path}:${item.line_start}`}><a href={sourceUrl(item.path, item.line_start, item.line_end)} target="_blank" rel="noreferrer">{item.path}:{item.line_start}–{item.line_end}</a></li>)}</ul>{snapshot.escapedJsonLd.length > 20 && <p>Showing the first 20 recognized blocks.</p>}</section>}
    </section>}

    {initialView === "files" && <section className="files-section"><div className="section-heading"><div><h2>File explorer</h2><p>The source files included in this analysis snapshot.</p></div><span className="subtle-badge">{graph?.files.length ?? snapshot.files} files</span></div>
      {error ? errorPanel : !graph ? loading : <div className="file-table-panel"><div className="table-toolbar"><div className="search-field"><Search size={15} /><input placeholder="Search by file path…" aria-label="Search files" value={fileSearch} onChange={(event) => { setFileSearch(event.target.value); setFilePage(0); }} /></div><select aria-label="Filter files by language" value={language} onChange={(event) => { setLanguage(event.target.value); setFilePage(0); }}><option value="all">All languages</option>{languages.map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
        <div className="table-scroll"><table className="file-table"><thead><tr><th>File</th><th>Language</th><th>Lines</th><th><span className="sr-only">Source</span></th></tr></thead><tbody>{files.slice(filePage * 20, filePage * 20 + 20).map((file) => <tr key={file.id}><td><FileCode2 size={16} /><div><strong>{file.path.split("/").at(-1)}</strong><span>{folderOf(file.path) === "." ? "Root" : folderOf(file.path)}</span></div></td><td><span className="language-tag">{file.language}</span></td><td>{file.lineCount.toLocaleString()}</td><td><a href={sourceUrl(file.path)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.path} at pinned commit`}><ArrowUpRight size={16} /></a></td></tr>)}</tbody></table></div>
        {!files.length && <div className="empty-state"><Search size={23} /><h3>No matching files</h3><p>Try another path or language.</p></div>}
        <div className="table-pagination"><span>{files.length ? filePage * 20 + 1 : 0}–{Math.min(filePage * 20 + 20, files.length)} of {files.length} files</span><div><button className="icon-button" aria-label="Previous files page" disabled={!filePage} onClick={() => setFilePage((page) => page - 1)}><ArrowLeft size={15} /></button><button className="icon-button" aria-label="Next files page" disabled={(filePage + 1) * 20 >= files.length} onClick={() => setFilePage((page) => page + 1)}><ArrowRight size={15} /></button></div></div>
      </div>}
    </section>}
  </div>;
}
