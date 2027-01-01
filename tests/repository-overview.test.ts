import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { buildRepositoryOverview, loadOverviewManifests, overviewManifests, parseOverviewManifest } from "../lib/repository-overview";
import { RepositoryOverviewContent } from "../app/projects/[id]/repository-overview";
import type { GraphData } from "../lib/graph";

const source = [
  { path: "backend/package.json", content: JSON.stringify({ name: "task-api", description: "A learning and task management API.", dependencies: { express: "1", mongoose: "1", mysql2: "1" } }, null, 2) },
  { path: "frontend/package.json", content: JSON.stringify({ name: "task-ui", dependencies: { react: "1" }, devDependencies: { vite: "1" } }, null, 2) },
  { path: "frontend/src/App.tsx", content: "export default function App(){return <main>Tasks</main>;}" },
  { path: "backend/server.ts", content: 'import express from "express";\nimport {list,create} from "./service";\nconst app=express();\napp.get("/api/tasks",()=>list());\napp.post("/api/auth/signup",()=>create());\napp.get("/api/health",()=>{});' },
  { path: "backend/service.ts", content: 'import mongoose from "mongoose";\nconst Task=mongoose.model("Task",{});\nexport function list(){\nreturn Task.find({});\n}\nexport function create(){return Task.create({});}\nexport function unused(){return Task.deleteMany({});}' },
];
function graphOf(files = source): GraphData {
  const scan = analyze(files), ids = new Map(scan.files.map((file, index) => [file.path, `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`]));
  return { snapshotId: "00000000-0000-4000-8000-000000000100", commitSha: "a".repeat(40), analyzerVersion: "js-ts-v8",
    files: scan.files.map(file => ({ id: ids.get(file.path)!, path: file.path, language: file.language, lineCount: file.line_count, sizeBytes: file.size_bytes })),
    edges: scan.dependencies.map((edge, index) => ({ id: String(index), source: ids.get(edge.source_path)!, target: ids.get(edge.target_path)!, kind: edge.kind, confidence: edge.confidence, evidencePath: edge.source_path, evidenceLine: edge.evidence_line })), flows: scan.coverage.flows };
}
const graph = graphOf();
const manifests = source.filter(file => file.path.endsWith("package.json")).map(file => parseOverviewManifest(file.path, file.content));
const sourceUrl = (path: string, line?: number) => `https://github.com/example/project/blob/${graph.commitSha}/${path}${line ? `#L${line}` : ""}`;

describe("source-backed repository overview", () => {
  it("uses authored descriptions, observed source structure and actual database providers separately", () => {
    const overview = buildRepositoryOverview(graph, manifests);
    expect(overview.descriptions[0]).toMatchObject({ path: "backend/package.json", description: "A learning and task management API." });
    expect(overview.frontend.count).toBe(1); expect(overview.frontend.evidence).toMatchObject([{ path: "frontend/src/App.tsx" }]);
    expect(overview.backend.count).toBe(3);
    expect(overview.database.providers).toEqual([{ provider: "mongoose", label: "MongoDB (Mongoose)",evidence:[] }]);
    expect(overview.database.declarations.map(item => item.name)).toContain("mysql2");
    expect(overview.database.providers.map(item => item.label).join(" ")).not.toContain("MySQL");
    expect(overview.frontend.declarations.find(item => item.name === "vite")).toMatchObject({ development: true, path: "frontend/package.json" });
    expect(overview.backend.evidence.every(item => graph.files.some(file => file.path === item.path))).toBe(true);
  });
  it("uses diverse, mounted, source-connected examples and excludes import-only candidates", () => {
    const overview = buildRepositoryOverview(graph, manifests);
    expect(overview.flows).toHaveLength(2);
    expect(new Set(overview.flows.map(item => item.route.route))).toEqual(new Set(["/api/tasks", "/api/auth/signup"]));
    expect(overview.flows.every(item => item.link.basis !== "import-reachability")).toBe(true);
    expect(overview.flows.some(item => item.operation.operation === "deleteMany")).toBe(false);
    expect(overview.flows.find(item => item.route.route === "/api/tasks")?.link.trace).toMatchObject([
      { kind: "handler", path: "backend/server.ts", line: 4 },
      { kind: "call", line: 4 }, { kind: "function", name: "list", path: "backend/service.ts", line: 3, end_line: 5 },
      { kind: "database", path: "backend/service.ts", line: 4 },
    ]);
    expect(overview.areas).toContainEqual(expect.objectContaining({ label: "auth", prefix: "/api/auth", count: 1 }));
  });
  it("does not fabricate purpose, providers or route counts for older/empty scans", () => {
    const legacy = { ...graph, flows: undefined };
    const old = buildRepositoryOverview(legacy);
    expect(old.descriptions).toEqual([]); expect(old.backend.count).toBeUndefined(); expect(old.database.count).toBeUndefined(); expect(old.flows).toEqual([]);
    const empty = buildRepositoryOverview(graphOf([{ path: "backend/custom.js", content: "export {};" }]));
    expect(empty.backend.hinted).toBe(true); expect(empty.backend.count).toBe(0);
    expect(empty.database.providers).toEqual([]);
    const prisma = buildRepositoryOverview({ ...graph, flows: { ...graph.flows!, operations: [{ ...graph.flows!.operations[0], provider: "prisma" }] } });
    expect(prisma.database.providers[0].label).toBe("Prisma · database engine not identified");
  });
  it("ignores test/fixture manifests and bounds source reads to four shallow packages", () => {
    const many = graphOf(["package.json", "backend/package.json", "frontend/package.json", "apps/a/package.json", "apps/b/package.json", "tests/package.json", "fixtures/package.json"].map(path => ({ path, content: "{}" })));
    const selected = overviewManifests(many);
    expect(selected.total).toBe(5); expect(selected.files).toHaveLength(4); expect(selected.files[0].path).toBe("package.json");
    expect(selected.files.some(file => /tests|fixtures/.test(file.path))).toBe(false);
  });
  it("treats manifest fields as data and does not infer usage from a package name or script", () => {
    const facts = parseOverviewManifest("package.json", JSON.stringify({ description: "  A project\n description ", dependencies: ["mongoose"], devDependencies: { react: "1" }, scripts: { start: "do-not-run" }, homepage: "javascript:do-not-run" }));
    expect(facts).toEqual({ path: "package.json", description: "A project description", name: undefined, dependencies: [], development: ["react"] });
    expect(() => parseOverviewManifest("package.json", "[]")).toThrow("INVALID_MANIFEST");
    expect(buildRepositoryOverview(graph, [{ ...facts, path: "outside/package.json" }]).descriptions).toEqual([]);
  });
});

describe("verified manifest loading", () => {
  function fetcher(mutator: (body: Record<string, unknown>, path: string) => void = () => {}) {
    return vi.fn(async (url: RequestInfo | URL) => {
      const file = graph.files.find(file => String(url) === `/api/files/${file.id}/source`)!;
      const body = { redaction:{version:1,maskedValues:0}, fileId: file.id, snapshotId: graph.snapshotId, path: file.path, commitSha: graph.commitSha, content: source.find(item => item.path === file.path)!.content, totalLines: file.lineCount };
      mutator(body, file.path);
      return Response.json({ source: body });
    });
  }
  it("uses only owned inventory file IDs, validates response identity, and preserves partial results", async () => {
    const get = fetcher((body, path) => { if (path.startsWith("frontend/")) body.snapshotId = "00000000-0000-4000-8000-000000000999"; });
    const result = await loadOverviewManifests(graph, new AbortController().signal, get);
    expect(result.facts).toHaveLength(1); expect(result.facts[0].path).toBe("backend/package.json"); expect(result.unavailable).toEqual(["frontend/package.json"]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls.every(call => /^\/api\/files\/[a-f0-9-]+\/source$/.test(String(call[0])))).toBe(true);
  });
  it.each(["fileId", "snapshotId", "path", "commitSha", "totalLines"])("rejects mismatched %s instead of attributing a description to another snapshot", async field => {
    const result = await loadOverviewManifests(graph, new AbortController().signal, fetcher(body => { body[field] = field === "totalLines" ? 999 : "wrong"; }));
    expect(result.facts).toEqual([]); expect(result.unavailable).toHaveLength(2);
  });
  it("handles HTTP and malformed-manifest failures without losing stored structure", async () => {
    const unavailable = await loadOverviewManifests(graph, new AbortController().signal, vi.fn(async () => new Response("unavailable", { status: 503 })));
    expect(unavailable.unavailable).toHaveLength(2);
    const invalid = await loadOverviewManifests(graph, new AbortController().signal, fetcher(body => { body.content = "not json"; }));
    expect(invalid.facts).toEqual([]);
    expect(buildRepositoryOverview(graph, invalid.facts).flows).toHaveLength(2);
  });
});

describe("readable overview presentation", () => {
  const props = { graph, projectId: "project", sourceUrl, findingCount: 0, unresolvedImports: 2, excludedEntries: 4, limitations: ["Static analysis only."], manifests: { facts: manifests, unavailable: [], loading: false }, onRetry: () => {} };
  it("explains purpose, layers and flows with snapshot-pinned source and route links", () => {
    const html = renderToStaticMarkup(createElement(RepositoryOverviewContent, props));
    for (const label of ["What is this project for?", "A learning and task management API.", "Frontend", "Backend", "MongoDB (Mongoose)", "Helper function", "list", "Task.find"]) expect(html).toContain(label);
    expect(html).toContain(`view=files&amp;snapshot=${graph.snapshotId}`);
    expect(html).toContain("line=3&amp;end=5"); expect(html).toContain("line=4");
    expect(html).toContain(`view=flows&amp;snapshot=${graph.snapshotId}&amp;flow=route-`);
    expect(html).toContain(`view=architecture&amp;snapshot=${graph.snapshotId}`);
    expect(html).toContain("not a ranking of real traffic");
  });
  it("escapes project-authored descriptions and shows recovery guidance on a partial failure", () => {
    const html = renderToStaticMarkup(createElement(RepositoryOverviewContent, { ...props, manifests: { facts: [{ ...manifests[0], description: '<script>alert("x")</script>' }], unavailable: ["frontend/package.json"], loading: false } }));
    expect(html).not.toContain('<script>alert'); expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Retry package descriptions"); expect(html).toContain("Task.find");
  });
  it("shows explicit unknowns for a frontend-only repository and an older scan", () => {
    const single = graphOf([{ path: "app/page.tsx", content: "export default function Page(){return <main/>;}" }]);
    const html = renderToStaticMarkup(createElement(RepositoryOverviewContent, { ...props, graph: single, manifests: { facts: [], unavailable: [], loading: false } }));
    expect(html).toContain("do not declare a project description"); expect(html).toContain("No supported API routes were detected"); expect(html).toContain("No supported database operations were detected");
    const legacy = renderToStaticMarkup(createElement(RepositoryOverviewContent, { ...props, graph: { ...single, flows: undefined }, manifests: { facts: [], unavailable: [], loading: false } }));
    expect(legacy).toContain("older snapshot has no flow metadata");
  });
});
