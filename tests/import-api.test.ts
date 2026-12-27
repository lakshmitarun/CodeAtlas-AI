import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("../lib/github/client", async (original) => {
  const actual = await original<typeof import("../lib/github/client")>();
  return { ...actual, resolvePublicRepository: vi.fn() };
});
import { createSupabaseServerClient } from "../lib/supabase/server";
import { GitHubError, resolvePublicRepository } from "../lib/github/client";
import { POST } from "../app/api/projects/route";
import { POST as analyze } from "../app/api/projects/[id]/analyze/route";
import { DELETE as cancel, GET as jobStatus } from "../app/api/jobs/[id]/route";

const id = "00000000-0000-4000-8000-000000000001";
const getUser = vi.fn(), rpc = vi.fn();
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const from = vi.fn().mockReturnValue(query);
const resolved = { githubRepoId: 123, owner: "octocat", repo: "Hello-World", defaultBranch: "main", commitSha: "a".repeat(40) };
const request = (repository = "octocat/Hello-World", headers: Record<string, string> = {}) => new NextRequest("http://localhost/api/projects", {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ repository }),
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser }, rpc, from } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  getUser.mockResolvedValue({ data: { user: { id, is_anonymous: false } }, error: null });
  vi.mocked(resolvePublicRepository).mockResolvedValue(resolved);
  rpc.mockImplementation(async (name: string) => name === "reserve_repository_import" ? { data: id, error: null } :
    name === "cancel_analysis_job" ? { data: true, error: null } :
      { data: { projectId: id, snapshotId: id, jobId: id, status: "queued", reused: false }, error: null });
});

describe("GitHub import API", () => {
  it("uses the test reservation only for explicitly enabled loopback development", async () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("LOCAL_DISABLE_IMPORT_HOURLY_LIMIT", "1"); vi.stubEnv("APP_URL", "http://localhost:3000");
    rpc.mockImplementation(async (name: string) => name.startsWith("reserve_repository_import") ? { data: id, error: null } : { data: { projectId: id, snapshotId: id, jobId: id, status: "queued", reused: false }, error: null });
    try {
      expect((await POST(request())).status).toBe(202);
      expect(rpc).toHaveBeenNthCalledWith(1, "reserve_repository_import_local");
      rpc.mockClear(); vi.stubEnv("NODE_ENV", "production");
      expect((await POST(request())).status).toBe(202);
      expect(rpc).toHaveBeenNthCalledWith(1, "reserve_repository_import");
    } finally { vi.unstubAllEnvs(); }
  });
  it("requires authentication before reading input or contacting GitHub", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(request())).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled(); expect(resolvePublicRepository).not.toHaveBeenCalled();
  });
  it("rejects cross-origin browser mutations", async () => {
    expect((await POST(request("octocat/Hello-World", { origin: "https://attacker.example" }))).status).toBe(403);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
  it.each(["http://127.0.0.1/private", "https://github.com/a/b/tree/main", "a/../b"])("rejects unsafe input before GitHub/queue calls", async (input) => {
    expect((await POST(request(input))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled(); expect(resolvePublicRepository).not.toHaveBeenCalled();
  });
  it("bounds actual streamed input even without content-length and rejects malformed JSON", async () => {
    const large = new NextRequest("http://localhost/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(5000) });
    expect((await POST(large)).status).toBe(413);
    const malformed = new NextRequest("http://localhost/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: "{broken" });
    expect((await POST(malformed)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("reserves durable quota before resolving GitHub and enqueues validated metadata", async () => {
    const response = await POST(request());
    expect(response.status).toBe(202);
    expect(rpc).toHaveBeenNthCalledWith(1, "reserve_repository_import");
    expect(rpc).toHaveBeenNthCalledWith(2, "import_repository", { p_ticket: id, p_github_repo_id: 123, p_owner: "octocat", p_repo: "Hello-World", p_default_branch: "main", p_commit_sha: "a".repeat(40) });
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(resolvePublicRepository).mock.invocationCallOrder[0]);
    expect((await response.json()).commitSha).toBe("a".repeat(40));
  });
  it("fails closed when the database migration is absent", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "private schema diagnostic" } });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("IMPORT_SETUP_REQUIRED");
    expect(resolvePublicRepository).not.toHaveBeenCalled();
  });
  it("does not spend GitHub quota when local quota is exhausted", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "IMPORT_RATE_LIMIT" } });
    const response = await POST(request());
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("3600");
    expect(resolvePublicRepository).not.toHaveBeenCalled();
  });
  it("surfaces GitHub quota reset without enqueuing a partial import", async () => {
    vi.mocked(resolvePublicRepository).mockRejectedValue(new GitHubError("GITHUB_RATE_LIMIT", 429, 120));
    const response = await POST(request());
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("120");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("hides unexpected exceptions", async () => {
    vi.mocked(resolvePublicRepository).mockRejectedValue(new Error("private secret diagnostic"));
    const response = await POST(request());
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("private secret");
  });
});

describe("job and refresh authorization", () => {
  it("returns 404 for inaccessible projects before resolving GitHub", async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await analyze(request(), { params: Promise.resolve({ id }) })).status).toBe(404);
    expect(query.eq).toHaveBeenCalledWith("user_id", id);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("checks the repository ID on refresh to detect replaced GitHub names", async () => {
    query.maybeSingle.mockResolvedValue({ data: { owner: "octocat", repo: "Hello-World", github_repo_id: 999 }, error: null });
    const response = await analyze(request(), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(409); expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("uses the owner-checking cancellation RPC and hides foreign jobs", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const response = await cancel(new NextRequest(`http://localhost/api/jobs/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(404); expect(rpc).toHaveBeenCalledWith("cancel_analysis_job", { p_job_id: id });
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await jobStatus(new NextRequest(`http://localhost/api/jobs/${id}`), { params: Promise.resolve({ id }) })).status).toBe(404);
  });
});
