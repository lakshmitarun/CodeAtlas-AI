import type { GraphData, GraphFile } from "./graph";
import type { FlowAnalysis } from "./analysis-flow";
import { fileSourceSchema } from "./file-explorer";
import { databaseAccessGroups } from "./explanations";

export type OverviewEvidence = { path: string; line?: number; end?: number };
export type ManifestFacts = { path: string; name?: string; description?: string; dependencies: string[]; development: string[] };
type Route = FlowAnalysis["routes"][number];
export type OverviewFlow = { route: Route; operation: FlowAnalysis["operations"][number]; link: FlowAnalysis["links"][number] };

const supportingFile = (path: string) => /(^|\/)(?:tests?|__tests__|fixtures?|examples?|scripts?|vendor|node_modules)(\/|$)/i.test(path) || /\.(?:test|spec)\.[^.]+$/.test(path);
const frontendPackages = new Set(["react", "react-dom", "next", "vue", "svelte", "@angular/core", "vite"]);
const backendPackages = new Set(["express", "next", "fastify", "@nestjs/core", "koa", "hono"]);
const databasePackages = new Set(["mongoose", "mongodb", "@prisma/client", "@supabase/supabase-js", "@supabase/ssr", "pg", "mysql2", "better-sqlite3", "drizzle-orm", "sequelize"]);

export function overviewManifests(graph: GraphData) {
  const all = graph.files.filter(file => /(^|\/)package\.json$/.test(file.path) && !supportingFile(file.path))
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return { files: all.slice(0, 4), total: all.length };
}

export function parseOverviewManifest(path: string, content: string): ManifestFacts {
  const value: unknown = JSON.parse(content);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_MANIFEST");
  const record = value as Record<string, unknown>;
  const text = (key: string, limit: number) => {
    if (typeof record[key] !== "string") return undefined;
    const value = (record[key] as string).replace(/\s+/g, " ").trim();
    return value.length > limit ? `${value.slice(0, limit)}…` : value || undefined;
  };
  const names = (key: string) => {
    const section = record[key];
    return section && typeof section === "object" && !Array.isArray(section)
      ? Object.entries(section).filter(([, version]) => typeof version === "string").map(([name]) => name) : [];
  };
  return { path, name: text("name", 120), description: text("description", 600), dependencies: names("dependencies"), development: names("devDependencies") };
}

export async function loadOverviewManifests(graph: GraphData, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const files = overviewManifests(graph).files;
  const settled = await Promise.allSettled(files.map(async file => {
    const response = await fetcher(`/api/files/${file.id}/source`, { signal, cache: "no-store" });
    if (!response.ok) throw new Error("MANIFEST_UNAVAILABLE");
    const body = await response.json();
    const parsed = fileSourceSchema.safeParse(body.source);
    if (!parsed.success || parsed.data.fileId !== file.id || parsed.data.snapshotId !== graph.snapshotId ||
      parsed.data.commitSha !== graph.commitSha || parsed.data.path !== file.path || parsed.data.totalLines !== file.lineCount) throw new Error("MANIFEST_MISMATCH");
    return parseOverviewManifest(file.path, parsed.data.content);
  }));
  return {
    facts: settled.flatMap(result => result.status === "fulfilled" ? [result.value] : []),
    unavailable: settled.flatMap((result, index) => result.status === "rejected" ? [files[index].path] : []),
  };
}

function routeArea(route: Route) {
  const parts = route.route.split("/").filter(part => part && part !== "api" && !/^v\d+$/.test(part));
  const label = parts[0] && !/^[:[*]/.test(parts[0]) ? parts[0] : "other";
  return { key: label, label: label.replace(/[-_]/g, " "), prefix: "/" + route.route.split("/").filter(Boolean).slice(0, route.route.split("/").filter(Boolean).indexOf(label) + 1).join("/") };
}

function representativeFlows(flows?: FlowAnalysis): OverviewFlow[] {
  if (!flows) return [];
  const operations = new Map(flows.operations.map(operation => [operation.id, operation]));
  const linked = new Map<string, FlowAnalysis["links"]>();
  for (const link of flows.links) if (link.basis !== "import-reachability") {
    if (!linked.has(link.route_id)) linked.set(link.route_id, []);
    linked.get(link.route_id)!.push(link);
  }
  const candidates = flows.routes.filter(route => route.mounted && linked.has(route.id)).map(route => {
    const links = linked.get(route.id)!;
    const link = [...links].sort((a, b) => (a.trace?.length ?? 99) - (b.trace?.length ?? 99) || a.operation_id.localeCompare(b.operation_id))[0];
    return { route, link, operation: operations.get(link.operation_id)! };
  }).filter(item => item.operation).sort((a, b) => a.route.route.localeCompare(b.route.route) || a.route.method.localeCompare(b.route.method));
  const selected: OverviewFlow[] = [], areas = new Set<string>();
  for (const candidate of candidates) {
    const area = routeArea(candidate.route).key;
    if (areas.has(area)) continue;
    selected.push(candidate); areas.add(area);
    if (selected.length === 4) break;
  }
  // When one API area contains the entire app, still show different endpoints.
  for (const candidate of candidates) {
    if (selected.length === 4) break;
    if (!selected.some(item => item.route.route === candidate.route.route && item.route.method === candidate.route.method)) selected.push(candidate);
  }
  return selected;
}

export function buildRepositoryOverview(graph: GraphData, manifests: ManifestFacts[] = []) {
  const files = new Map(graph.files.map(file => [file.path, file]));
  const evidence = (path: string, line?: number, end?: number): OverviewEvidence | undefined => {
    const file = files.get(path);
    return file && (line === undefined || line >= 1 && line <= file.lineCount && (end === undefined || end >= line && end <= file.lineCount)) ? { path, line, end } : undefined;
  };
  const refs = (items: OverviewEvidence[], limit = 3) => {
    const found = new Map<string, OverviewEvidence>();
    for (const item of items) { const ref = evidence(item.path, item.line, item.end); if (ref && !found.has(ref.path)) found.set(ref.path, ref); }
    return [...found.values()].slice(0, limit);
  };
  const sourceFiles = graph.files.filter(file => !supportingFile(file.path));
  const uiFiles = sourceFiles.filter(file => ["jsx", "tsx"].includes(file.language) && !/(^|\/)api\/|(^|\/)route\.[cm]?[jt]s$/.test(file.path));
  const uiPriority = (file: GraphFile) => /(^|\/)(?:main|App|page|layout|index)\.[jt]sx$/.test(file.path) ? 0 : 1;
  uiFiles.sort((a, b) => uiPriority(a) - uiPriority(b) || a.path.localeCompare(b.path));
  const frontHints = sourceFiles.filter(file => /(^|\/)(?:frontend|client|web)\//.test(file.path));
  const backendHints = sourceFiles.filter(file => /(^|\/)(?:backend|server|controllers|routes)\//.test(file.path));
  const routes = graph.flows?.routes ?? [], operations = graph.flows?.operations ?? [];
  const backendRefs = refs(routes.flatMap(route => [
    ...route.mount_evidence.map(item => ({ path: item.path, line: item.line, end: item.end_line })),
    { path: route.path, line: route.line, end: route.end_line },
    ...(route.handlers ?? []).map(handler => ({ path: handler.path, line: handler.line, end: handler.end_line })),
  ]));
  const trustedManifests = manifests.filter(manifest => files.has(manifest.path) && /(^|\/)package\.json$/.test(manifest.path));
  const declarations = (allowed: Set<string>) => trustedManifests.flatMap(manifest => [
    ...manifest.dependencies.filter(name => allowed.has(name)).map(name => ({ name, development: false, path: manifest.path })),
    ...manifest.development.filter(name => allowed.has(name) && !manifest.dependencies.includes(name)).map(name => ({ name, development: true, path: manifest.path })),
  ]).slice(0, 12);
  const providers = databaseAccessGroups(operations);
  const groups = new Map<string, { label: string; prefix: string; count: number; evidence: OverviewEvidence }>();
  for (const route of routes.filter(route => route.mounted)) {
    const area = routeArea(route), ref = evidence(route.path, route.line, route.end_line);
    if (!ref) continue;
    const existing = groups.get(area.key);
    if (existing) existing.count++;
    else groups.set(area.key, { label: area.label, prefix: area.prefix, count: 1, evidence: ref });
  }
  const targets = new Map<string, { provider: string; target: string; count: number; evidence: OverviewEvidence }>();
  for (const operation of operations) {
    const key = `${operation.provider}:${operation.target}`, ref = evidence(operation.path, operation.line, operation.end_line);
    if (!ref) continue;
    const existing = targets.get(key);
    if (existing) existing.count++;
    else targets.set(key, { provider: operation.provider, target: operation.target, count: 1, evidence: ref });
  }
  return {
    descriptions: trustedManifests.filter(manifest => manifest.description).slice(0, 3),
    frontend: { count: uiFiles.length, hinted: !uiFiles.length && !!frontHints.length, evidence: refs((uiFiles.length ? uiFiles : frontHints).map(file => ({ path: file.path }))), declarations: declarations(frontendPackages) },
    backend: { count: graph.flows ? routes.length : undefined, hinted: !backendRefs.length && !!backendHints.length, evidence: backendRefs.length ? backendRefs : refs(backendHints.map(file => ({ path: file.path }))), declarations: declarations(backendPackages) },
    database: { count: graph.flows ? operations.length : undefined, providers:providers.map(provider=>({...provider,evidence:provider.evidence.map(ref=>({path:ref.path,line:ref.line,end:ref.end_line}))})), targets: [...targets.values()].sort((a, b) => b.count - a.count || a.target.localeCompare(b.target)).slice(0, 5), declarations: declarations(databasePackages) },
    areas: [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 6),
    flows: representativeFlows(graph.flows),
    hasFlowData: !!graph.flows,
    flowCount: graph.flows?.links.filter(link => link.basis !== "import-reachability").length,
  };
}
