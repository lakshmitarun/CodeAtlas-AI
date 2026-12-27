import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GraphData, GraphEdge } from "./graph";
import { flowAnalysisSchema } from "./analysis-flow";

export async function loadGraph(supabase: SupabaseClient, snapshot: { id: string; commit_sha: string; analyzer_version: string; coverage?: { flows?: unknown } }): Promise<GraphData> {
  const [filesResult, firstEdges] = await Promise.all([
    supabase.from("repository_files").select("id, path, language, line_count, size_bytes", { count: "exact" }).eq("snapshot_id", snapshot.id).order("path").range(0, 999),
    supabase.from("dependencies").select("id, source_file_id, target_file_id, kind, confidence, evidence_path, evidence_line", { count: "exact" })
      .eq("snapshot_id", snapshot.id).order("id").range(0, 999),
  ]);
  if (filesResult.error || firstEdges.error || !filesResult.data || !firstEdges.data || filesResult.count === null || firstEdges.count === null) throw new Error("GRAPH_UNAVAILABLE");
  if (filesResult.count > 1000 || firstEdges.count > 20000) throw new Error("GRAPH_LIMIT");
  const records = [...firstEdges.data];
  // Supabase caps rows per response. Read every bounded page, never silently
  // present its first 1,000 dependency records as the complete graph.
  for (let offset = records.length; offset < firstEdges.count; offset += 1000) {
    const { data, error } = await supabase.from("dependencies").select("id, source_file_id, target_file_id, kind, confidence, evidence_path, evidence_line")
      .eq("snapshot_id", snapshot.id).order("id").range(offset, Math.min(offset + 999, firstEdges.count - 1));
    if (error || !data || !data.length) throw new Error("GRAPH_UNAVAILABLE");
    records.push(...data);
  }
  if (filesResult.data.length !== filesResult.count || records.length !== firstEdges.count) throw new Error("GRAPH_UNAVAILABLE");
  const files = filesResult.data.map((file) => ({ id: file.id, path: file.path, language: file.language, lineCount: file.line_count, sizeBytes: file.size_bytes }));
  const ids = new Set(files.map((file) => file.id));
  const edges: GraphEdge[] = records.map((edge) => ({ id: edge.id, source: edge.source_file_id, target: edge.target_file_id, kind: edge.kind,
    confidence: edge.confidence, evidencePath: edge.evidence_path, evidenceLine: edge.evidence_line }));
  if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) throw new Error("GRAPH_UNAVAILABLE");
  const flows = snapshot.coverage?.flows === undefined ? undefined : flowAnalysisSchema.parse(snapshot.coverage.flows);
  if (flows) {
    const paths = new Map(files.map((file) => [file.path, file.lineCount]));
    const routes = new Set(flows.routes.map((route) => route.id)), operations = new Set(flows.operations.map((operation) => operation.id));
    if (routes.size !== flows.routes.length || operations.size !== flows.operations.length ||
      [...flows.routes, ...flows.routes.flatMap((route) => route.mount_evidence), ...flows.routes.flatMap((route) => route.handlers ?? []), ...flows.operations, ...flows.links.flatMap((link) => link.evidence), ...flows.links.flatMap((link) => link.trace ?? [])].some((item) => !paths.has(item.path) || item.line > paths.get(item.path)! || item.end_line !== undefined && (item.end_line < item.line || item.end_line > paths.get(item.path)!)) ||
      flows.routes.some((route) => route.handler_paths.some((path) => !paths.has(path))) ||
      flows.links.some((link) => !routes.has(link.route_id) || !operations.has(link.operation_id))) throw new Error("GRAPH_UNAVAILABLE");
  }
  return { snapshotId: snapshot.id, commitSha: snapshot.commit_sha, analyzerVersion: snapshot.analyzer_version, files, edges, ...(flows ? { flows } : {}) };
}
