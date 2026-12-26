"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleCheck, FileCode2, GitCommitHorizontal, GitFork, Info, LayoutDashboard, LoaderCircle, Network, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import type { GraphData } from "@/lib/graph";
import { folderOf } from "@/lib/graph";

const ArchitectureGraph = dynamic(() => import("./architecture-graph"), { ssr: false, loading: () => <div className="graph-loading"><LoaderCircle className="spinning" size={24} /><strong>Drawing your architecture…</strong><span>Connecting the pieces of your repository.</span></div> });
export type FindingView = { id: string; ruleId: string; severity: string; confidence: string; path: string; lineStart: number; lineEnd: number; message: string; remediation: string };
export type SnapshotView = { id: string; commitSha: string; createdAt: string; analyzerVersion: string; files: number; frameworks: string[]; unresolvedImports: number; excludedEntries: number; limitations: string[] };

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
    { id: "findings", label: "Findings", icon: TriangleAlert }, { id: "files", label: "Files", icon: FileCode2 }];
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
  const sourceUrl = (path: string, line?: number) => `https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/blob/${snapshot.commitSha}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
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
      <div><span className="metric-icon amber"><TriangleAlert size={17} /></span><strong>{findingCount}</strong><span>Static findings</span></div>
      <div><span className="metric-icon purple"><GitFork size={17} /></span><strong>{snapshot.unresolvedImports}</strong><span>Unresolved imports</span><span className="metric-info" title="Includes imports the current resolver cannot map, such as external packages, aliases and dynamic expressions."><Info size={13} /></span></div></div>
    <nav className="project-tabs" aria-label="Repository views">{tabs.map(({ id, label, icon: Icon }) => <Link key={id} className={initialView === id ? "selected" : ""} href={`/projects/${project.id}?view=${id}`} aria-current={initialView === id ? "page" : undefined}><Icon size={15} />{label}{id === "findings" && <span>{findingCount}</span>}</Link>)}<span className="tabs-evidence"><ShieldCheck size={13} />Evidence-linked</span></nav>

    {initialView === "architecture" && <section className="architecture-section"><div className="section-heading"><div><h2>Architecture map</h2><p>Your repository’s structure, one connection at a time.</p></div><span className="subtle-badge"><GitCommitHorizontal size={12} />Pinned snapshot</span></div>{error ? errorPanel : graph ? <ArchitectureGraph graph={graph} owner={project.owner} repo={project.repo} /> : loading}
      <div className="coverage-inline"><Info size={15} /><p><strong>Know the limits of the map.</strong> {snapshot.unresolvedImports} imports remain unresolved. External packages, aliases and dynamic expressions may not appear as connections.</p></div>
    </section>}

    {initialView === "overview" && <div className="overview-grid"><section className="panel overview-card"><span className="section-kicker">AT A GLANCE</span><h2>A clearer picture of your repository.</h2><p>Explore the {snapshot.files} eligible files in this snapshot, inspect their local dependencies and review potential issues with source evidence.</p><Link href={`/projects/${project.id}?view=architecture`} className="button small-button">Explore the architecture <ArrowRight size={15} /></Link>
      <div className="overview-facts"><div><span>Analyzer</span><code>{snapshot.analyzerVersion}</code></div><div><span>Excluded archive entries</span><strong>{snapshot.excludedEntries}</strong></div><div><span>Snapshot</span><code title={snapshot.commitSha}>{snapshot.commitSha.slice(0, 12)}</code></div></div></section>
      <section className="panel overview-card"><span className="section-kicker">SCAN COVERAGE</span><h2>Evidence, with context.</h2><p>These results describe the code at a fixed commit. They don’t predict every runtime path or prove the repository is free of issues.</p><ul className="coverage-list">{snapshot.limitations.map((item) => <li key={item}><Info size={15} /><span>{item}</span></li>)}</ul></section></div>}

    {initialView === "findings" && <section className="findings-section"><div className="section-heading"><div><h2>Code findings</h2><p>Potential issues, grounded in source evidence.</p></div><span className="subtle-badge">Initial static rule set</span></div>
      <div className="table-toolbar"><div className="search-field"><Search size={15} /><input placeholder="Search findings or file paths…" aria-label="Search findings" value={findingSearch} onChange={(event) => setFindingSearch(event.target.value)} /></div><select aria-label="Filter findings by severity" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">All severities</option>{["critical", "high", "medium", "low", "info"].map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
      {!filteredFindings.length ? <div className="findings-empty"><span><Check size={29} /></span><h3>{findingCount ? "No matching findings" : "No findings from the initial checks"}</h3><p>{findingCount ? "Adjust the search or severity filter to see other findings." : "The initial rules didn’t flag a pattern in this snapshot. This is a starting point, not a complete security review."}</p><span className="subtle-badge"><ShieldCheck size={13} />Static analysis only</span></div>
        : <div className="findings-list">{filteredFindings.map((finding) => <details className="finding-row" key={finding.id}><summary><span className={`severity-indicator severity-${finding.severity}`} /><div><strong>{finding.ruleId}</strong><span>{finding.path}:{finding.lineStart}</span></div><span className={`severity-badge severity-${finding.severity}`}>{finding.severity}</span><ChevronRight size={16} /></summary><div className="finding-detail"><p>{finding.message}</p><h4>Suggested next step</h4><p>{finding.remediation}</p><div className="row"><span className="subtle-badge">{finding.confidence} confidence · lines {finding.lineStart}–{finding.lineEnd}</span><a href={sourceUrl(finding.path, finding.lineStart)} target="_blank" rel="noopener noreferrer">View source evidence <ArrowUpRight size={13} /></a></div></div></details>)}</div>}
      {findingCount > findings.length && <p className="coverage-inline">Showing the first {findings.length} of {findingCount} stored findings. Filters apply to the loaded findings.</p>}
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
