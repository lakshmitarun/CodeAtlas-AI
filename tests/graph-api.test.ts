import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("../lib/graph-data", () => ({ loadGraph: vi.fn() }));
import { createSupabaseServerClient } from "../lib/supabase/server";
import { loadGraph } from "../lib/graph-data";
import { GET } from "../app/api/snapshots/[id]/graph/route";

const id = "00000000-0000-4000-8000-000000000001";
const getUser = vi.fn();
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const from = vi.fn().mockReturnValue(query);
const request = () => new NextRequest(`http://localhost/api/snapshots/${id}/graph`);
const params = () => ({ params: Promise.resolve({ id }) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser }, from } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  getUser.mockResolvedValue({ data: { user: { id: "verified-user", is_anonymous: false } }, error: null });
  query.maybeSingle.mockResolvedValueOnce({ data: { id, project_id: id, status: "succeeded", commit_sha: "a".repeat(40), analyzer_version: "v1" }, error: null })
    .mockResolvedValue({ data: { id }, error: null });
  vi.mocked(loadGraph).mockResolvedValue({ snapshotId: id, commitSha: "a".repeat(40), analyzerVersion: "v1", files: [], edges: [] });
});
describe("snapshot graph authorization", () => {
  it("denies unsigned and anonymous requests before loading graph data", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await GET(request(), params())).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: { id, is_anonymous: true } }, error: null });
    expect((await GET(request(), params())).status).toBe(401);
    expect(from).not.toHaveBeenCalled(); expect(loadGraph).not.toHaveBeenCalled();
  });
  it("returns 404 for foreign or missing snapshots", async () => {
    query.maybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
    expect((await GET(request(), params())).status).toBe(404);
    expect(loadGraph).not.toHaveBeenCalled();
  });
  it("checks the project owner independently before returning graph records", async () => {
    const response = await GET(request(), params());
    expect(response.status).toBe(200);
    expect(query.eq).toHaveBeenCalledWith("user_id", "verified-user");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(loadGraph).toHaveBeenCalledTimes(1);
  });
  it("denies a snapshot whose project is inaccessible", async () => {
    query.maybeSingle.mockReset().mockResolvedValueOnce({ data: { id, project_id: id, status: "succeeded" }, error: null }).mockResolvedValueOnce({ data: null, error: null });
    expect((await GET(request(), params())).status).toBe(404); expect(loadGraph).not.toHaveBeenCalled();
  });
  it("does not show incomplete analyses as a complete map", async () => {
    query.maybeSingle.mockReset().mockResolvedValueOnce({ data: { id, project_id: id, status: "running" }, error: null }).mockResolvedValueOnce({ data: { id }, error: null });
    expect((await GET(request(), params())).status).toBe(409); expect(loadGraph).not.toHaveBeenCalled();
  });
  it("never leaks database diagnostics", async () => {
    vi.mocked(loadGraph).mockRejectedValue(new Error("private diagnostic"));
    const response = await GET(request(), params()); expect(response.status).toBe(503); expect(await response.text()).not.toContain("private diagnostic");
  });
});
