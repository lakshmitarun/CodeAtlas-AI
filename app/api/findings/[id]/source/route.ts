import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiResponse } from "@/lib/api";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadPinnedSource, SourceError } from "@/lib/github/source";
import { GitHubError } from "@/lib/github/client";
import { sourceWindow } from "@/lib/source-window";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
    const context = z.coerce.number().int().min(1).max(60).safeParse(request.nextUrl.searchParams.get("context") ?? "15");
    if (!context.success) return apiResponse({ error: { code: "INVALID_CONTEXT" } }, 400);
    const { data: finding, error } = await supabase.from("findings").select("id,snapshot_id,file_id,line_start,line_end").eq("id", id).maybeSingle();
    if (error) return apiResponse({ error: { code: "SOURCE_UNAVAILABLE" } }, 503);
    if (!finding) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
    const { data: snapshot, error: snapshotError } = await supabase.from("snapshots").select("id,project_id,commit_sha,status").eq("id", finding.snapshot_id).maybeSingle();
    if (snapshotError) return apiResponse({ error: { code: "SOURCE_UNAVAILABLE" } }, 503);
    if (!snapshot) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
    const { data: project, error: projectError } = await supabase.from("projects").select("owner,repo,github_repo_id").eq("id", snapshot.project_id).eq("user_id", user.id).maybeSingle();
    if (projectError) return apiResponse({ error: { code: "SOURCE_UNAVAILABLE" } }, 503);
    if (!project) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
    if (snapshot.status !== "succeeded") return apiResponse({ error: { code: "ANALYSIS_NOT_COMPLETE" } }, 409);
    const { data: file, error: fileError } = await supabase.from("repository_files").select("path,content_hash,size_bytes,line_count").eq("id", finding.file_id).eq("snapshot_id", snapshot.id).maybeSingle();
    if (fileError) return apiResponse({ error: { code: "SOURCE_UNAVAILABLE" } }, 503);
    if (!file) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
    const source = await loadPinnedSource({ owner: project.owner, repo: project.repo, githubRepoId: project.github_repo_id, commitSha: snapshot.commit_sha,
      path: file.path, contentHash: file.content_hash, sizeBytes: file.size_bytes, lineCount: file.line_count });
    return apiResponse({ source: { path: source.path, commitSha: source.commitSha, redaction:source.redaction, ...sourceWindow(source.content, finding.line_start, finding.line_end, context.data) } });
  } catch (error) {
    if (error instanceof SourceError) return apiResponse({ error: { code: error.code } }, error.status);
    if (error instanceof GitHubError && error.code === "GITHUB_RATE_LIMIT") {
      const response = apiResponse({ error: { code: error.code } }, 429);
      response.headers.set("Retry-After", String(error.retryAfter ?? 60)); return response;
    }
    return apiResponse({ error: { code: "SOURCE_UNAVAILABLE" } }, 503);
  }
}
