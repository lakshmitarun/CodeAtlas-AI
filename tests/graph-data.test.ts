import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
import { loadGraph } from "../lib/graph-data";

describe("complete graph retrieval", () => {
  it("reads dependency pages beyond Supabase's default row cap", async () => {
    const ranges: number[][] = [];
    const file = { id: "file", path: "a.ts", language: "typescript", line_count: 4, size_bytes: 40 };
    const edge = (i: number) => ({ id: String(i), source_file_id: "file", target_file_id: "file", kind: "import", confidence: "high", evidence_path: "a.ts", evidence_line: 1 });
    const supabase = { from(table: string) { const query = {
      select: () => query, eq: () => query, order: () => query,
      range: async (start: number, end: number) => {
        if (table === "repository_files") return { data: [file], count: 1, error: null };
        ranges.push([start, end]);
        return { data: Array.from({ length: Math.min(end + 1, 1002) - start }, (_, i) => edge(start + i)), count: 1002, error: null };
      },
    }; return query; } } as unknown as SupabaseClient;
    const result = await loadGraph(supabase, { id: "snapshot", commit_sha: "a".repeat(40), analyzer_version: "v1" });
    expect(result.edges).toHaveLength(1002); expect(ranges).toEqual([[0, 999], [1000, 1001]]);
  });
  it("fails closed if a supposedly complete page omits files", async () => {
    const supabase = { from() { const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: [], count: 1, error: null }) }; return query; } } as unknown as SupabaseClient;
    await expect(loadGraph(supabase, { id: "snapshot", commit_sha: "sha", analyzer_version: "v1" })).rejects.toThrow("GRAPH_UNAVAILABLE");
  });
});
