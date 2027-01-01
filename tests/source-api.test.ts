import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("../lib/github/source", async (original) => ({ ...await original<typeof import("../lib/github/source")>(), loadPinnedSource: vi.fn() }));
import { createSupabaseServerClient } from "../lib/supabase/server";
import { loadPinnedSource, SourceError } from "../lib/github/source";
import { GitHubError } from "../lib/github/client";
import { GET } from "../app/api/findings/[id]/source/route";

const id = "00000000-0000-4000-8000-000000000001";
const getUser = vi.fn(), queries: { table: string; filters: [string, unknown][] }[] = [];
let records: Record<string, unknown>;
let databaseError: boolean;
const from = vi.fn((table: string) => {
  const filters: [string, unknown][] = []; queries.push({ table, filters });
  const query = { select: () => query, eq: (key: string, value: unknown) => { filters.push([key, value]); return query; }, maybeSingle: async () => ({ data: records[table] ?? null, error: databaseError ? { message: "private database detail" } : null }) };
  return query;
});
const request = (query = "") => new NextRequest(`http://localhost/api/findings/${id}/source${query}`);
const params = (value = id) => ({ params: Promise.resolve({ id: value }) });
beforeEach(() => {
  vi.clearAllMocks(); queries.length = 0; databaseError = false;
  records = { findings: { id, snapshot_id: "snapshot", file_id: "file", line_start: 2, line_end: 2 }, snapshots: { id: "snapshot", project_id: "project", commit_sha: "a".repeat(40), status: "succeeded" }, projects: { owner: "octocat", repo: "Hello-World", github_repo_id: 123 }, repository_files: { path: "src/a.ts", content_hash: "b".repeat(64), size_bytes: 12, line_count: 4 } };
  getUser.mockResolvedValue({ data: { user: { id: "owner", is_anonymous: false } }, error: null });
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser }, from } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  vi.mocked(loadPinnedSource).mockResolvedValue({ redaction:{version:1,maskedValues:0}, content: 'first\n<script>alert("unsafe")</script>\nthird\nfourth', commitSha: "a".repeat(40), path: "src/a.ts" });
});
describe("finding source authorization", () => {
  it("denies unsigned and anonymous sessions before reading records or contacting GitHub", async () => {
    for (const user of [null, { id: "owner", is_anonymous: true }]) {
      getUser.mockResolvedValue({ data: { user }, error: null });
      expect((await GET(request(), params())).status).toBe(401);
    }
    expect(from).not.toHaveBeenCalled(); expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it("validates IDs and context before database/network work", async () => {
    expect((await GET(request(), params("invalid"))).status).toBe(404);
    for (const query of ["?context=10000", "?context=-1", "?context=1.2", "?context=no"]) expect((await GET(request(query), params())).status).toBe(400);
    expect(from).not.toHaveBeenCalled(); expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it.each(["findings", "snapshots", "projects", "repository_files"])("returns 404 when %s is inaccessible", async (table) => {
    records[table] = null;
    expect((await GET(request(), params())).status).toBe(404);
    expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it("checks the project owner and file's snapshot and returns only the bounded highlighted context", async () => {
    const response = await GET(request("?context=1&path=../../.env"), params());
    expect(response.status).toBe(200);
    expect(queries.find((query) => query.table === "projects")?.filters).toContainEqual(["user_id", "owner"]);
    expect(queries.find((query) => query.table === "repository_files")?.filters).toEqual([["id", "file"], ["snapshot_id", "snapshot"]]);
    expect(loadPinnedSource).toHaveBeenCalledWith(expect.objectContaining({ path: "src/a.ts", commitSha: "a".repeat(40), contentHash: "b".repeat(64) }));
    const body = await response.json();
    expect(body.source.lines.map((line: { number: number; highlighted: boolean }) => [line.number, line.highlighted])).toEqual([[1, false], [2, true], [3, false]]);
    expect(body.source.lines[1].text).toContain("<script>"); // JSON text, never rendered HTML.
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("rejects incomplete snapshots before downloading", async () => {
    records.snapshots = { id: "snapshot", project_id: "project", status: "running" };
    expect((await GET(request(), params())).status).toBe(409); expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it("never returns source on mismatch and hides unexpected provider/database diagnostics", async () => {
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new SourceError("SOURCE_MISMATCH", 409));
    const mismatch = await GET(request(), params()); expect(mismatch.status).toBe(409); expect((await mismatch.json()).source).toBeUndefined();
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new Error("private provider detail"));
    expect(await (await GET(request(), params())).text()).not.toContain("private provider detail");
    databaseError = true;
    expect(await (await GET(request(), params())).text()).not.toContain("private database detail");
  });
  it("returns a safe GitHub rate-limit code and retry delay", async () => {
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new GitHubError("GITHUB_RATE_LIMIT", 429, 60));
    const response = await GET(request(), params());
    expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("60");
  });
});
