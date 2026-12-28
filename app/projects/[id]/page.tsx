import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Clock3, LoaderCircle } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { WorkspaceShell } from "@/app/components/workspace-shell";
import { ProjectWorkbench, type SnapshotView } from "./project-workbench";
import { htmlRecognitionSchema } from "@/lib/html-recognition";
import { ProjectHistory } from "./project-history";

type ProjectSearch={view?:string;snapshot?:string;file?:string;line?:string;end?:string;flow?:string};
async function Results({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<ProjectSearch> }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  if(search.snapshot!==undefined&&!z.uuid().safeParse(search.snapshot).success)notFound();
  if(search.file!==undefined&&!z.uuid().safeParse(search.file).success)notFound();
  if(search.flow!==undefined&&!z.string().regex(/^route-\d{1,4}$/).safeParse(search.flow).success)notFound();
  for(const value of [search.line,search.end])if(value!==undefined&&!z.string().regex(/^[1-9]\d{0,5}$/).refine(value=>Number(value)<=262145).safeParse(value).success)notFound();
  if(search.end!==undefined&&Number(search.end)<Number(search.line??1))notFound();
  const { supabase, user } = await requireUser();
  const { data: project, error: projectError } = await supabase.from("projects").select("id,owner,repo").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (projectError) return <WorkspaceShell email={user.email}><div role="alert" className="notice">The repository could not be loaded. Please try again.</div></WorkspaceShell>;
  if (!project) notFound();
  if(search.view==="history")return <WorkspaceShell email={user.email} project={project} active="history"><ProjectHistory project={project}/></WorkspaceShell>;
  const view = ["overview", "architecture", "flows", "findings", "files", "coverage"].includes(search.view ?? "") ? search.view! : "overview";
  let snapshotQuery=supabase.from("snapshots").select("id,commit_sha,status,coverage,created_at,analyzer_version").eq("project_id",id);
  if(search.snapshot)snapshotQuery=snapshotQuery.eq("id",search.snapshot);
  const { data: snapshot, error } = await snapshotQuery.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return <WorkspaceShell email={user.email} project={project} active={view}><div role="alert" className="notice">The analysis could not be loaded. Please try again.</div></WorkspaceShell>;
  if(search.snapshot&&!snapshot)notFound();
  if (!snapshot || snapshot.status !== "succeeded") return <WorkspaceShell email={user.email} project={project} active={view}><div className="empty-state"><Clock3 size={32} /><h1>Your map is on its way.</h1><p>This repository doesn’t have a completed analysis yet.</p><Link href="/dashboard" className="button">Check analysis status</Link></div></WorkspaceShell>;
  const { error: findingsError, count } = await supabase.from("findings")
    .select("id", { count: "exact", head:true }).eq("snapshot_id", snapshot.id);
  const coverage = snapshot.coverage as { eligible_files?: number; frameworks?: string[]; unresolved_imports?: number; external_imports?: number; asset_imports?: number; excluded_entries?: number; limitations?: string[]; escaped_json_ld?: unknown; recognized_html?: unknown; checks?: unknown };
  const protections = z.array(z.object({ path: z.string().min(1).max(512), line_start: z.number().int().positive(), line_end: z.number().int().positive() })).max(5000).safeParse(coverage.escaped_json_ld);
  const checks = z.array(z.string().min(1).max(100)).max(20).safeParse(coverage.checks);
  const recognizedHtml = z.array(htmlRecognitionSchema).max(5000).safeParse(coverage.recognized_html);
  const presented: SnapshotView = { id: snapshot.id, commitSha: snapshot.commit_sha, createdAt: snapshot.created_at, analyzerVersion: snapshot.analyzer_version,
    files: coverage.eligible_files ?? 0, frameworks: coverage.frameworks ?? [], unresolvedImports: coverage.unresolved_imports ?? 0,
    excludedEntries: coverage.excluded_entries ?? 0, limitations: coverage.limitations ?? [], externalImports: coverage.external_imports, assetImports: coverage.asset_imports,
    escapedJsonLd: protections.success ? protections.data : [], recognizedHtml: recognizedHtml.success ? recognizedHtml.data : [], checks: checks.success ? checks.data : undefined };
  return <WorkspaceShell email={user.email} project={project} active={view} snapshotId={snapshot.id}>{findingsError||count===null ? <div className="notice" role="alert">Findings could not be loaded. Refresh to try again.</div> : <ProjectWorkbench key={snapshot.id} project={project} snapshot={presented} findingCount={count} initialView={view} initialFlowId={view==="flows"?search.flow:undefined} />}</WorkspaceShell>;
}

export default function ProjectResults({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<ProjectSearch> }) {
  return <Suspense fallback={<WorkspaceShell><div className="graph-loading"><LoaderCircle size={26} className="spinning" /><strong>Opening your repository…</strong><span>Loading its pinned analysis snapshot.</span></div></WorkspaceShell>}><Results params={params} searchParams={searchParams} /></Suspense>;
}
