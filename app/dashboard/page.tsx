import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, CircleCheck, FileCode2, FolderGit2, Layers3, Plus, ScanLine, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { hasSupabaseConfig } from "@/lib/config";
import { WorkspaceShell } from "@/app/components/workspace-shell";
import { ImportForm } from "./import-form";
import { RepositoryList, type RepositoryCard } from "./repository-list";

async function Projects() {
  if (!hasSupabaseConfig(process.env)) return <main className="shell"><p>Configure Supabase to open your workspace. <Link href="/login">Sign in</Link></p></main>;
  const { user, supabase } = await requireUser();
  const { data: projects, error } = await supabase.from("projects")
    .select("id, owner, repo, created_at, snapshots(id, commit_sha, status, coverage, created_at, analysis_jobs(id, status, progress, error_code, cancel_requested, created_at))")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
  const cards: RepositoryCard[] = (projects ?? []).map((project) => {
    const snapshots=[...project.snapshots].sort((a,b)=>b.created_at.localeCompare(a.created_at));
    const snapshot = snapshots[0],completed=snapshots.find(snapshot=>snapshot.status==="succeeded");
    const job = snapshot ? [...snapshot.analysis_jobs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : undefined;
    const coverage = (completed??snapshot)?.coverage as { eligible_files?: number; frameworks?: string[] } | undefined;
    return { id: project.id, owner: project.owner, repo: project.repo, createdAt: project.created_at, status: job?.status ?? snapshot?.status ?? "none",
      commit: snapshot?.commit_sha ?? null, files: coverage?.eligible_files ?? 0, frameworks: coverage?.frameworks ?? [], jobId: job?.id,
      progress: job?.progress, cancelRequested: job?.cancel_requested, errorCode: job?.error_code,latestCompletedSnapshotId:completed?.id };
  });
  const complete = cards.filter((project) => project.status === "succeeded"||project.latestCompletedSnapshotId);
  const active = cards.filter((project) => ["queued", "running"].includes(project.status));
  const stats = [
    { label: "Repositories", value: cards.length, detail: "In your personal workspace", icon: FolderGit2, color: "blue" },
    { label: "Files analyzed", value: complete.reduce((total, project) => total + project.files, 0), detail: "Across latest completed scans", icon: FileCode2, color: "teal" },
    { label: "Completed scans", value: complete.length, detail: "Ready for a closer look", icon: CircleCheck, color: "purple" },
    { label: "Active scans", value: active.length, detail: active.length ? "Queued or being analyzed" : "Your queue is clear", icon: ScanLine, color: "amber" },
  ];
  return <WorkspaceShell email={user.email}><div className="page-heading"><div><span className="section-kicker">YOUR ENGINEERING WORKSPACE</span><h1>A little clarity. A lot of code.</h1><p>Map your repositories, follow their connections, and find your next improvement.</p></div><a className="button" href="#repository-import"><Plus size={16} />New repository</a></div>
    <section className="dashboard-stats" aria-label="Workspace statistics">{stats.map(({ label, value, detail, icon: Icon, color }) => <article className="stat-card" key={label}><div><span>{label}</span><span className={`metric-icon ${color}`}><Icon size={17} /></span></div><strong>{error ? "—" : value.toLocaleString()}</strong><p>{detail}</p></article>)}</section>
    <ImportForm />
    {error ? <div className="notice" role="alert">Your repositories couldn’t be loaded. Please refresh and try again.</div> : <RepositoryList projects={cards} />}
    <section className="workflow-strip" id="how-it-works"><div><span className="workflow-strip-icon"><Layers3 size={22} /></span><div><h3>From repository to understanding.</h3><p>Import a public repository. Let the worker map its source. Explore the connections.</p></div></div><span className="read-only-label"><ShieldCheck size={14} />Read-only by design <ArrowRight size={15} /></span></section>
  </WorkspaceShell>;
}

export default function DashboardPage() {
  return <Suspense fallback={<WorkspaceShell><div className="page-heading"><div><span className="section-kicker">YOUR ENGINEERING WORKSPACE</span><h1>Your repository workspace</h1><p>Loading your repositories…</p></div></div><div className="dashboard-stats">{[1, 2, 3, 4].map((item) => <div className="stat-card skeleton-card" key={item} />)}</div></WorkspaceShell>}><Projects /></Suspense>;
}
