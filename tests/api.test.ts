import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));

import { createSupabaseServerClient } from "../lib/supabase/server";
import { GET as list } from "../app/api/projects/route";
import { GET as detail } from "../app/api/projects/[id]/route";

const getUser = vi.fn();
const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), range: vi.fn(), maybeSingle: vi.fn(),
};
const from = vi.fn().mockReturnValue(query);
const projectId = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser }, from } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  getUser.mockResolvedValue({ data: { user: { id: "owner-id", is_anonymous: false } }, error: null });
});

describe("project API authorization and errors", () => {
  it("denies unsigned and anonymous users before querying data", async () => {
    for (const user of [null, { id: "anonymous-id", is_anonymous: true }]) {
      getUser.mockResolvedValue({ data: { user }, error: null });
      expect((await list(new NextRequest("http://localhost/api/projects"))).status).toBe(401);
      expect((await detail(new NextRequest("http://localhost/api/projects/x"), { params: Promise.resolve({ id: projectId }) })).status).toBe(401);
    }
    expect(from).not.toHaveBeenCalled();
  });
  it("bounds pagination before querying", async () => {
    const response = await list(new NextRequest("http://localhost/api/projects?limit=10000"));
    expect(response.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it("queries by verified owner and returns bounded pagination with a request ID", async () => {
    query.range.mockResolvedValue({ data: [{ id: "a" }, { id: "b" }, { id: "c" }], error: null });
    const response = await list(new NextRequest("http://localhost/api/projects?limit=2"));
    expect(query.eq).toHaveBeenCalledWith("user_id", "owner-id");
    expect(query.range).toHaveBeenCalledWith(0, 2);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body.projects).toHaveLength(2);
    expect(body.nextOffset).toBe(2);
    expect(body.requestId).toBe(response.headers.get("x-request-id"));
  });
  it("returns the same 404 for missing, invalid and inaccessible IDs", async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    for (const id of ["invalid", projectId]) {
      const response = await detail(new NextRequest("http://localhost/api/projects/x"), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe("NOT_FOUND");
    }
    expect(query.eq).toHaveBeenCalledWith("user_id", "owner-id");
  });
  it("does not expose database diagnostics", async () => {
    query.range.mockResolvedValue({ data: null, error: { message: "private diagnostic" } });
    const response = await list(new NextRequest("http://localhost/api/projects"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private diagnostic");
  });
});
