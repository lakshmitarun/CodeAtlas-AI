import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
import { loadGraph } from "../lib/graph-data";
import { analyze } from "../worker/parser/analyze.mjs";

describe("complete graph retrieval", () => {
  it("returns validated flow evidence and fails closed on unknown source paths", async () => {
    const analysis = analyze([{ path: "api.ts", content: 'import express from "express"; import { PrismaClient } from "@prisma/client"; const db=new PrismaClient(); const app=express(); app.get("/users",()=>db.user.findMany());' }]);
    const supabase = { from(table: string) { const query = { select: () => query, eq: () => query, order: () => query,
      range: async () => ({ data: table === "repository_files" ? [{ id: "file", path: "api.ts", language: "typescript", line_count: 1, size_bytes: 100 }] : [], count: table === "repository_files" ? 1 : 0, error: null }) }; return query; } } as unknown as SupabaseClient;
    const snapshot = { id: "snapshot", commit_sha: "a".repeat(40), analyzer_version: "js-ts-v2", coverage: analysis.coverage };
    expect((await loadGraph(supabase, snapshot)).flows?.routes).toHaveLength(1);
    analysis.coverage.flows!.links[0].trace![0].end_line = 999;
    await expect(loadGraph(supabase, snapshot)).rejects.toThrow("GRAPH_UNAVAILABLE");
    analysis.coverage.flows!.links[0].trace![0].end_line = 1;
    analysis.coverage.flows!.routes[0].handlers![0].path = "foreign-handler.ts";
    await expect(loadGraph(supabase, snapshot)).rejects.toThrow("GRAPH_UNAVAILABLE");
    analysis.coverage.flows!.routes[0].handlers![0].path = "api.ts";
    analysis.coverage.flows!.operations[0].path = "foreign.ts";
    await expect(loadGraph(supabase, snapshot)).rejects.toThrow("GRAPH_UNAVAILABLE");
  });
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
