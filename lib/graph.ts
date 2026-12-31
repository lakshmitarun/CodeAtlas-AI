export type GraphFile = { id: string; path: string; language: string; lineCount: number; sizeBytes: number };
export type GraphEdge = { id: string; source: string; target: string; kind: string; confidence: string; evidencePath: string; evidenceLine: number };
import type { FlowAnalysis } from "./analysis-flow";
import type { CoverageDetails } from "./analysis-coverage";
export type GraphData = { snapshotId: string; commitSha: string; analyzerVersion: string; files: GraphFile[]; edges: GraphEdge[]; flows?: FlowAnalysis; coverageDetails?: CoverageDetails };
export type MapNode = { id: string; label: string; path: string; kind: "file" | "folder"; language: string; fileIds: string[]; lines: number; internalImports: number };
export type MapEdge = { id: string; source: string; target: string; evidenceIds: string[] };

export function folderOf(path: string) { const index = path.lastIndexOf("/"); return index < 0 ? "." : path.slice(0, index); }
export function shortName(path: string) { return path.split("/").at(-1) ?? path; }

// Dimension/position updates must not change the inspector. Keyboard selection
// arrives as selection changes rather than the mouse click callbacks.
export function graphSelectionChange(current:string|null,changes:Iterable<{type:string;id?:string;selected?:boolean}>):string|null|undefined {
  let selected:string|undefined,cleared=false;
  for(const change of changes){
    if(change.type!=="select")continue;
    if(change.selected&&change.id)selected=change.id;
    else if(change.id===current&&change.selected===false)cleared=true;
  }
  if(selected!==undefined)return selected;
  if(cleared)return null;
}

export function buildMap(data: GraphData, options: { mode: "folders" | "files"; search: string; scope: string }) {
  const search = options.search.trim().toLowerCase();
  const files = data.files.filter((file) => (!search || file.path.toLowerCase().includes(search)) &&
    (options.scope === "all" || options.scope === "." && folderOf(file.path) === "." || file.path.startsWith(options.scope + "/")));
  const nodes = new Map<string, MapNode>();
  const fileToNode = new Map<string, string>();
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const folder = folderOf(file.path);
    const id = options.mode === "folders" ? `folder:${folder}` : file.id;
    fileToNode.set(file.id, id);
    const existing = nodes.get(id);
    if (existing) { existing.fileIds.push(file.id); existing.lines += file.lineCount; }
    else nodes.set(id, { id, label: options.mode === "folders" ? folder === "." ? "Root files" : shortName(folder) : shortName(file.path),
      path: options.mode === "folders" ? folder : file.path, kind: options.mode === "folders" ? "folder" : "file", language: file.language,
      fileIds: [file.id], lines: file.lineCount, internalImports: 0 });
  }
  const edges = new Map<string, MapEdge>();
  for (const edge of data.edges) {
    const source = fileToNode.get(edge.source), target = fileToNode.get(edge.target);
    if (!source || !target) continue;
    if (source === target && options.mode === "folders") { nodes.get(source)!.internalImports++; continue; }
    const id = JSON.stringify([source, target]);
    const existing = edges.get(id);
    if (existing) existing.evidenceIds.push(edge.id);
    else edges.set(id, { id, source, target, evidenceIds: [edge.id] });
  }
  const visibleNodes = [...nodes.values()].slice(0, 250);
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const connectedEdges = [...edges.values()].filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target));
  return { nodes: visibleNodes, edges: connectedEdges.slice(0, 2000), matchingFiles: files.length,
    hiddenNodes: nodes.size - visibleNodes.length, hiddenEdges: connectedEdges.length - Math.min(connectedEdges.length, 2000) };
}
