import "server-only";
import { z } from "zod";
import { apiResponse } from "./api";
import { parseRepository } from "./github/repository";
import { GitHubError, resolvePublicRepository } from "./github/client";
import { createSupabaseServerClient } from "./supabase/server";
import { localImportQuotaEnabled } from "./local-testing";

const importBody = z.object({ repository: z.string().trim().min(3).max(250) }).strict();
const resultSchema = z.object({ projectId: z.uuid(), snapshotId: z.uuid(), jobId: z.uuid(),
  status: z.enum(["queued", "running", "succeeded"]), reused: z.boolean() });

export async function readSmallJson(request: Request) {
  if (!request.headers.get("content-type")?.split(";")[0].trim().match(/^application\/json$/i)) {
    throw new GitHubError("JSON_REQUIRED", 415);
  }
  if (Number(request.headers.get("content-length")) > 4096) throw new GitHubError("INPUT_TOO_LARGE", 413);
  if (!request.body) throw new GitHubError("INVALID_INPUT", 400);
  const reader = request.body.getReader();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}); }, 5000);
  let size = 0, text = "";
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new GitHubError("INPUT_TIMEOUT", 408);
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); throw new GitHubError("INPUT_TOO_LARGE", 413); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { clearTimeout(timer); reader.releaseLock(); }
  try { return JSON.parse(text) as unknown; }
  catch { throw new GitHubError("INVALID_INPUT", 400); }
}

export function importFailure(error: { message?: string; code?: string }) {
  const message = error.message;
  const codes: Record<string, number> = {
    UNAUTHENTICATED: 401, IMPORT_RATE_LIMIT: 429, ACTIVE_JOB_EXISTS: 409,
    PROJECT_LIMIT: 409, SNAPSHOT_LIMIT: 409, RETRY_LIMIT: 409, GLOBAL_JOB_LIMIT: 429,
    INVALID_IMPORT_TICKET: 409, INVALID_REPOSITORY: 400, LOCAL_TESTING_NOT_ENABLED: 403,
  };
  const code = message && Object.hasOwn(codes, message) ? message :
    error.code === "PGRST202" || error.code === "42883" ? "IMPORT_SETUP_REQUIRED" : "IMPORT_UNAVAILABLE";
  const response = apiResponse({ error: { code } }, codes[code] ?? 503);
  if (code === "IMPORT_RATE_LIMIT") response.headers.set("Retry-After", "3600");
  return response;
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  // API clients without Origin are allowed; cookie-based cross-origin browser
  // mutations are rejected. JSON + no CORS also prevents simple-form CSRF.
  return (!origin || origin === new URL(request.url).origin) && request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function importRepository(request: Request, expectedProjectId?: string) {
  if (!sameOrigin(request)) return apiResponse({ error: { code: "INVALID_ORIGIN" } }, 403);
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.is_anonymous) return apiResponse({ error: { code: "UNAUTHENTICATED" } }, 401);
    let identifier: { owner: string; repo: string };
    let existingRepoId: number | undefined;
    if (expectedProjectId) {
      if (!z.uuid().safeParse(expectedProjectId).success) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
      const { data, error } = await supabase.from("projects").select("owner, repo, github_repo_id")
        .eq("id", expectedProjectId).eq("user_id", user.id).maybeSingle();
      if (error) return apiResponse({ error: { code: "IMPORT_UNAVAILABLE" } }, 503);
      if (!data) return apiResponse({ error: { code: "NOT_FOUND" } }, 404);
      identifier = parseRepository(`${data.owner}/${data.repo}`);
      existingRepoId = Number(data.github_repo_id);
    } else {
      const parsed = importBody.safeParse(await readSmallJson(request));
      if (!parsed.success) return apiResponse({ error: { code: "INVALID_REPOSITORY" } }, 400);
      try { identifier = parseRepository(parsed.data.repository); }
      catch { return apiResponse({ error: { code: "INVALID_REPOSITORY" } }, 400); }
    }
    const { data: ticket, error: quotaError } = await supabase.rpc(localImportQuotaEnabled(request, process.env) ? "reserve_repository_import_local" : "reserve_repository_import");
    if (quotaError) return importFailure(quotaError);
    if (!z.uuid().safeParse(ticket).success) return apiResponse({ error: { code: "IMPORT_UNAVAILABLE" } }, 503);
    const resolved = await resolvePublicRepository(identifier);
    if (existingRepoId !== undefined && resolved.githubRepoId !== existingRepoId) {
      return apiResponse({ error: { code: "REPOSITORY_ID_CHANGED" } }, 409);
    }
    const { data, error } = await supabase.rpc("import_repository", {
      p_ticket: ticket, p_github_repo_id: resolved.githubRepoId, p_owner: resolved.owner,
      p_repo: resolved.repo, p_default_branch: resolved.defaultBranch, p_commit_sha: resolved.commitSha,
    });
    if (error) return importFailure(error);
    const result = resultSchema.safeParse(data);
    if (!result.success) return apiResponse({ error: { code: "IMPORT_UNAVAILABLE" } }, 503);
    return apiResponse({ ...result.data, repository: `${resolved.owner}/${resolved.repo}`, commitSha: resolved.commitSha }, result.data.status === "succeeded" ? 200 : 202);
  } catch (error) {
    if (error instanceof GitHubError) {
      const response = apiResponse({ error: { code: error.code }, ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) }, error.status);
      if (error.retryAfter) response.headers.set("Retry-After", String(error.retryAfter));
      return response;
    }
    return apiResponse({ error: { code: "IMPORT_UNAVAILABLE" } }, 503);
  }
}
