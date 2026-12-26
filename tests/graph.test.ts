import { describe, expect, it } from "vitest";
import { buildMap, folderOf, type GraphData } from "../lib/graph";

const graph: GraphData = {
  snapshotId: "snapshot", commitSha: "a".repeat(40), analyzerVersion: "js-ts-v1",
  files: [
    { id: "a", path: "backend/routes/index.js", language: "javascript", lineCount: 10, sizeBytes: 100 },
    { id: "b", path: "backend/controllers/auth.js", language: "javascript", lineCount: 20, sizeBytes: 200 },
    { id: "c", path: "backend/routes/users.js", language: "javascript", lineCount: 30, sizeBytes: 300 },
    { id: "d", path: "frontend/App.tsx", language: "tsx", lineCount: 40, sizeBytes: 400 },
    { id: "root", path: "package.json", language: "json", lineCount: 5, sizeBytes: 50 },
  ],
  edges: [
    { id: "ab", source: "a", target: "b", kind: "import", confidence: "high", evidencePath: "backend/routes/index.js", evidenceLine: 1 },
    { id: "cb", source: "c", target: "b", kind: "import", confidence: "high", evidencePath: "backend/routes/users.js", evidenceLine: 2 },
    { id: "ac", source: "a", target: "c", kind: "import", confidence: "high", evidencePath: "backend/routes/index.js", evidenceLine: 3 },
  ],
};

describe("evidence-linked graph views", () => {
  it("groups folders and aggregates only real cross-folder imports", () => {
    const map = buildMap(graph, { mode: "folders", search: "", scope: "all" });
    const routes = map.nodes.find((node) => node.path === "backend/routes")!;
    expect(routes.fileIds).toEqual(["a", "c"]);
    expect(routes.lines).toBe(40);
    expect(routes.internalImports).toBe(1);
    expect(map.edges).toHaveLength(1);
    expect(map.edges[0].evidenceIds).toEqual(["ab", "cb"]);
    expect(map.nodes.find((node) => node.path === ".")?.label).toBe("Root files");
  });
  it("keeps file edges and exact evidence when switching grouping", () => {
    const map = buildMap(graph, { mode: "files", search: "", scope: "all" });
    expect(map.nodes).toHaveLength(5);
    expect(map.edges.flatMap((edge) => edge.evidenceIds)).toEqual(["ab", "cb", "ac"]);
    expect(map.nodes.find((node) => node.id === "a")?.path).toBe("backend/routes/index.js");
  });
  it("filters paths case-insensitively and never draws dangling connections", () => {
    const map = buildMap(graph, { mode: "files", search: "ROUTES", scope: "backend" });
    expect(map.nodes.map((node) => node.id)).toEqual(["a", "c"]);
    expect(map.edges).toHaveLength(1);
    expect(map.edges[0].evidenceIds).toEqual(["ac"]);
    expect(buildMap(graph, { mode: "files", search: "", scope: "." }).nodes.map((node) => node.id)).toEqual(["root"]);
    expect(buildMap(graph, { mode: "folders", search: "does-not-exist", scope: "all" }).nodes).toHaveLength(0);
  });
  it("bounds the rendered graph and reports omitted nodes", () => {
    const large = { ...graph, files: Array.from({ length: 300 }, (_, i) => ({ id: String(i), path: `src/file-${i}.ts`, language: "typescript", lineCount: 1, sizeBytes: 1 })), edges: [] };
    const map = buildMap(large, { mode: "files", search: "", scope: "all" });
    expect(map.nodes).toHaveLength(250); expect(map.hiddenNodes).toBe(50); expect(map.matchingFiles).toBe(300);
    expect(folderOf("root.ts")).toBe(".");
  });
});
