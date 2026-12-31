"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Box, FileCode2, FolderGit2, GitCommitHorizontal, Search } from "lucide-react";
import { StatusBadge } from "@/app/components/status-badge";
import { JobControls } from "./job-controls";
import {ReanalyzeButton} from "@/app/projects/[id]/reanalyze-button";

export type RepositoryCard = { id: string; owner: string; repo: string; status: string; commit: string | null; files: number;
  frameworks: string[]; createdAt: string; jobId?: string; progress?: number; cancelRequested?: boolean; errorCode?: string | null; latestCompletedSnapshotId?:string };

export function RepositoryList({ projects }: { projects: RepositoryCard[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const filtered = projects.filter((project) => {
    const matchesStatus = filter === "all" || (filter === "active" ? ["queued", "running"].includes(project.status) : project.status === filter);
    return matchesStatus && `${project.owner}/${project.repo}`.toLowerCase().includes(search.toLowerCase());
  });
  return <section className="repositories-section" aria-labelledby="repositories-title">
    <div className="section-heading"><div><h2 id="repositories-title">Your repositories <span className="count-pill">{projects.length}</span></h2><p>Pick a repository to explore what’s under the hood.</p></div>
      <div className="list-filters"><div className="search-field"><Search size={15} /><input aria-label="Search repositories" placeholder="Find a repository…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <select aria-label="Filter repositories by status" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All statuses</option><option value="succeeded">Analyzed</option><option value="active">In progress</option><option value="failed">Needs attention</option><option value="cancelled">Cancelled</option></select></div>
    </div>
    {!projects.length ? <div className="empty-state"><span className="empty-icon"><FolderGit2 size={29} /></span><h3>Your next discovery starts here.</h3><p>Import a public GitHub repository to map its structure and explore its code.</p><a href="#repository-import" className="button">Import your first repository <ArrowUpRight size={15} /></a></div>
      : !filtered.length ? <div className="empty-state"><Search size={26} /><h3>No repositories match</h3><p>Try a different name or status.</p><button className="secondary small-button" onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</button></div>
        : <div className="repository-grid">{filtered.map((project) => <article className="repo-tile" key={project.id}>
          <div className="repo-tile-top"><span className="repo-icon"><FolderGit2 size={21} /></span><StatusBadge status={project.status} /></div>
          <div className="repo-tile-name"><span>{project.owner}</span><h3>{project.repo}</h3></div>
          <div className="framework-tags">{project.frameworks.length ? project.frameworks.map((framework) => <span key={framework}><span className={`framework-dot framework-${framework}`} />{framework}</span>) : <span><Box size={12} />Public repository</span>}</div>
          <div className="repo-tile-metrics"><span><FileCode2 size={14} />{project.status === "succeeded"||project.latestCompletedSnapshotId ? `${project.files} files` : "Awaiting analysis"}</span>{project.commit && <span><GitCommitHorizontal size={14} /><code>{project.commit.slice(0, 7)}</code></span>}</div>
          {project.status === "running" && <div className="scan-progress"><div><span>Analyzing source</span><span>{project.progress ?? 0}%</span></div><progress max={100} value={project.progress ?? 0} /></div>}
          {project.status === "queued" && <p className="repo-state-copy">Ready in the queue. The worker will pick this up.</p>}
          {project.status === "failed" && <p className="repo-state-copy error-copy">Scan stopped: {project.errorCode ?? "ANALYSIS_FAILED"}. No partial scan was published.</p>}
          {project.cancelRequested && project.status === "running" && <p className="repo-state-copy">Stopping analysis safely…</p>}
          <Link className="repo-manage-link" href={`/projects/${project.id}?view=history`}>Manage snapshots and deletion</Link>
          <div className="repo-tile-bottom"><div className="repo-footer-actions">{(project.status==="succeeded"||project.latestCompletedSnapshotId)&&<Link href={`/projects/${project.id}${project.latestCompletedSnapshotId?`?snapshot=${project.latestCompletedSnapshotId}`:""}`} className="repo-explore">{project.status==="succeeded"?"Explore repository":"Open last completed scan"}<ArrowUpRight size={16} /></Link>}
            {project.jobId&&["queued","running"].includes(project.status)?<JobControls jobId={project.jobId}/>:project.status!=="succeeded"?<ReanalyzeButton projectId={project.id} label="Retry analysis"/>:null}</div>
            <a className="github-source-link" href={`https://github.com/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${project.repo} on GitHub`} title="Open on GitHub"><GitCommitHorizontal size={17} /></a>
          </div>
        </article>)}</div>}
  </section>;
}
