"use client";

import { memo, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow,
  type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import { ArrowDown, ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Box, Crosshair, Download, FileCode2, Folder, FolderTree, Info, Layers3, MousePointer2, Search, X } from "lucide-react";
import { buildMap, graphSelectionChange, shortName, type GraphData, type MapNode } from "@/lib/graph";
import { fileHref } from "@/lib/file-explorer";
import "@xyflow/react/dist/style.css";

type AtlasNode = Node<MapNode & Record<string, unknown>, "atlas">;
type AtlasEdge = Edge<{ evidenceIds: string[] }>;
const area = (path: string) => path.startsWith("backend") ? "backend" : path.startsWith("frontend") ? "frontend" : "shared";

const AtlasFileNode = memo(function AtlasFileNode({ data, selected }: NodeProps<AtlasNode>) {
  const Icon = data.kind === "folder" ? Folder : FileCode2;
  return <div className={`atlas-node area-${area(data.path)} ${selected ? "is-selected" : ""}`}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <div className="atlas-node-icon"><Icon size={18} /></div><div className="atlas-node-copy"><strong title={data.path}>{data.label}</strong>
      <span>{data.kind === "folder" ? `${data.fileIds.length} files` : data.language} <span className="node-dot">·</span> {data.lines.toLocaleString()} lines</span></div>
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </div>;
});
const nodeTypes = { atlas: AtlasFileNode };

export default function ArchitectureGraph({ graph, owner, repo, projectId }: { graph: GraphData; owner: string; repo: string; projectId:string }) {
  const [mode, setMode] = useState<"folders" | "files">("folders");
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const instance = useRef<ReactFlowInstance<AtlasNode, AtlasEdge> | null>(null);
  const view = useMemo(() => buildMap(graph, { mode, search, scope }), [graph, mode, search, scope]);
  const selected = view.nodes.find((node) => node.id === selectedId);
  const selectedEdge = view.edges.find((edge) => edge.id === selectedEdgeId);
  const fileMap = useMemo(() => new Map(graph.files.map((file) => [file.id, file])), [graph.files]);
  const scopes = useMemo(() => [...new Set(graph.files.map((file) => file.path.includes("/") ? file.path.split("/")[0] : "."))].sort(), [graph.files]);
  const positioned = useMemo(() => {
    const layout = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
    layout.setGraph({ rankdir: "LR", nodesep: 30, ranksep: 80, marginx: 36, marginy: 36 });
    for (const node of view.nodes) layout.setNode(node.id, { width: 220, height: 72 });
    for (const edge of view.edges) layout.setEdge(edge.source, edge.target);
    if (view.nodes.length) dagre.layout(layout);
    return view.nodes.map((node) => ({ id: node.id, type: "atlas" as const, data: { ...node },
      position: { x: layout.node(node.id).x - 110, y: layout.node(node.id).y - 36 } }));
  }, [view.nodes, view.edges]);
  const canvasBounds: [[number, number], [number, number]] = positioned.length ? [
    [Math.min(...positioned.map((node) => node.position.x)) - 240, Math.min(...positioned.map((node) => node.position.y)) - 240],
    [Math.max(...positioned.map((node) => node.position.x)) + 460, Math.max(...positioned.map((node) => node.position.y)) + 312],
  ] : [[-240, -240], [460, 312]];
  const pan = (x: number, y: number) => {
    const flow = instance.current;
    if (!flow) return;
    const viewport = flow.getViewport();
    void flow.setViewport({ ...viewport, x: viewport.x + x, y: viewport.y + y }, { duration: 180 });
  };
  const neighbors = new Set(selected ? view.edges.filter((edge) => edge.source === selected.id || edge.target === selected.id).flatMap((edge) => [edge.source, edge.target]) : []);
  const nodes: AtlasNode[] = positioned.map((node) => ({ ...node, selected: node.id === selectedId,
    ariaRole:"button",ariaLabel:`${node.data.kind==="folder"?"Folder":"File"}: ${node.data.path==="."?"Root files":node.data.path}`,
    style: { opacity: selected && node.id !== selected.id && !neighbors.has(node.id) ? .28 : 1 } }));
  const edges: AtlasEdge[] = view.edges.map((edge) => {
    const highlighted = edge.id === selectedEdgeId || !!selected && (edge.source === selected.id || edge.target === selected.id);
    return { ...edge, type: "default", selected: edge.id === selectedEdgeId, data: { evidenceIds: edge.evidenceIds },
      ariaRole:"button",ariaLabel:`Import from ${view.nodes.find(node=>node.id===edge.source)?.path??edge.source} to ${view.nodes.find(node=>node.id===edge.target)?.path??edge.target}`,
      label: mode === "folders" && edge.evidenceIds.length > 1 ? String(edge.evidenceIds.length) : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: highlighted ? "#089b91" : "#9aaebb" },
      style: { stroke: highlighted ? "#089b91" : "#a9b9c4", strokeWidth: highlighted ? 2.2 : 1.3, opacity: selected && !highlighted ? .15 : .85 },
      labelStyle: { fontSize: 10, fill: "#607581" }, labelBgStyle: { fill: "#f7fafc", fillOpacity: .95 }, interactionWidth: 24 };
  });
  const sourceUrl = (path: string, line?: number) => `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${graph.commitSha}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
  const connected = selected ? graph.edges.filter((edge) => selected.fileIds.includes(edge.source) || selected.fileIds.includes(edge.target)) : [];
  const evidence = selectedEdge ? graph.edges.filter((edge) => selectedEdge.evidenceIds.includes(edge.id)) : [];
  const clear = () => { setSelectedId(null); setSelectedEdgeId(null); };
  const chooseFile = (id: string) => { const file = fileMap.get(id); if (file) { setMode("files"); setSearch(""); setScope(file.path.includes("/") ? file.path.split("/")[0] : "."); setSelectedId(id); setSelectedEdgeId(null); } };
  const exportGraph = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `codeatlas-${repo}-${graph.commitSha.slice(0, 7)}.json`; anchor.click(); URL.revokeObjectURL(url);
  };

  return <div className="architecture-panel" onKeyDown={event=>{if(event.key===" "&&(event.target as HTMLElement).closest(".react-flow__node,.react-flow__edge"))event.preventDefault();}}>
    <div className="map-toolbar"><div className="segmented-control" aria-label="Map grouping"><button className={mode === "folders" ? "selected" : ""} onClick={() => { setMode("folders"); clear(); }} aria-pressed={mode === "folders"}><FolderTree size={14} />Folders</button>
      <button className={mode === "files" ? "selected" : ""} onClick={() => { setMode("files"); clear(); }} aria-pressed={mode === "files"}><FileCode2 size={14} />Files</button></div>
      <div className="map-toolbar-right"><div className="search-field map-search"><Search size={14} /><input aria-label="Search architecture files" placeholder="Find a file or folder…" value={search} onChange={(event) => { setSearch(event.target.value); clear(); }} />{search && <button className="icon-button" aria-label="Clear graph search" onClick={() => setSearch("")}><X size={13} /></button>}</div>
        <select aria-label="Filter graph by directory" value={scope} onChange={(event) => { setScope(event.target.value); clear(); }}><option value="all">All directories</option>{scopes.map((item) => <option key={item} value={item}>{item === "." ? "Root files" : item}</option>)}</select>
        <button className="icon-button map-export" onClick={exportGraph} aria-label="Export graph as JSON" title="Export graph as JSON"><Download size={16} /></button></div>
    </div>
    <details className="map-reading-guide"><summary>How to read this architecture map</summary><p>Each box is a folder or file. An arrow means the source file imports code from the file it points to. Click a box to explore its files; click an arrow to see the exact source line.</p><p>Keyboard: use Tab to reach a node or connection, Enter or Space to inspect it, and Escape to clear selection. Search narrows the map. You can skip the graph to reach its inspector.</p><p>Imports explain code structure. They do not prove the order in which features run. Colors follow folder names, rather than verified system roles.</p></details>
    <a className="skip-link" href="#architecture-inspector">Skip graph to inspector</a>
    <div className="map-body"><div className="map-canvas">
      <div className="map-caption"><span className="live-dot" />{mode === "folders" ? "FOLDER DEPENDENCIES" : "FILE DEPENDENCIES"}<span>{view.nodes.length} nodes · {view.edges.length} connections</span></div>
      {!view.nodes.length ? <div className="graph-no-results"><Search size={25} /><h3>No matching files</h3><p>Try another search or directory.</p><button className="secondary small-button" onClick={() => { setSearch(""); setScope("all"); }}>Reset filters</button></div> :
        <ReactFlow<AtlasNode, AtlasEdge> key={`${mode}:${scope}:${search}`} nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onInit={(flow) => { instance.current = flow; }} onNodeClick={(_event, node) => { setSelectedId(node.id); setSelectedEdgeId(null); }}
          onEdgeClick={(_event, edge) => { setSelectedEdgeId(edge.id); setSelectedId(null); }} onPaneClick={clear}
          onNodesChange={changes=>{const id=graphSelectionChange(selectedId,changes);if(id!==undefined){setSelectedId(id);if(id)setSelectedEdgeId(null);}}}
          onEdgesChange={changes=>{const id=graphSelectionChange(selectedEdgeId,changes);if(id!==undefined){setSelectedEdgeId(id);if(id)setSelectedId(null);}}}
          nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} fitView fitViewOptions={{ padding: .15, minZoom: .35, maxZoom: 1.05 }}
          panOnDrag panOnScroll zoomOnScroll={false} zoomOnPinch zoomOnDoubleClick={false} preventScrolling
          translateExtent={canvasBounds} minZoom={.05} maxZoom={2} onlyRenderVisibleElements aria-label="Repository architecture graph">
          <Background color="#ccd9e1" gap={20} size={1} variant={BackgroundVariant.Dots} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={(node) => area(String(node.data.path)) === "backend" ? "#69b1e6" : area(String(node.data.path)) === "frontend" ? "#9b91da" : "#71b8a9"} maskColor="rgba(242,247,250,.7)" />
        </ReactFlow>}
      <button className="fit-map-button" onClick={() => { void instance.current?.fitView({ padding: .22, duration: 300, maxZoom: 1.1 }); }}><Crosshair size={14} />Fit map</button>
      <div className="map-pan-controls" role="group" aria-label="Move around the map">
        <button onClick={() => pan(150, 0)} aria-label="View left" title="View left"><ArrowLeft size={15} /></button>
        <button onClick={() => pan(0, 150)} aria-label="View above" title="View above"><ArrowUp size={15} /></button>
        <button onClick={() => pan(0, -150)} aria-label="View below" title="View below"><ArrowDown size={15} /></button>
        <button onClick={() => pan(-150, 0)} aria-label="View right" title="View right"><ArrowRight size={15} /></button>
      </div>
      <div className="map-legend"><span><i className="legend-dot backend-dot" />Backend</span><span><i className="legend-dot frontend-dot" />Frontend</span><span><i className="legend-dot shared-dot" />Other</span><span className="legend-arrow"><ArrowRight size={13} />Imports</span></div>
    </div>
    <aside id="architecture-inspector" tabIndex={-1} className="map-inspector" aria-label="Graph inspector"><div className="inspector-heading"><span><MousePointer2 size={15} />Inspector</span>{(selected || selectedEdge) && <button className="icon-button" aria-label="Clear selection" onClick={clear}><X size={14} /></button>}</div>
      {selected ? <div className="inspector-content"><span className={`inspector-node-icon area-${area(selected.path)}`}>{selected.kind === "folder" ? <Folder size={25} /> : <FileCode2 size={25} />}</span>
        <span className="eyebrow">{selected.kind === "folder" ? "DIRECTORY" : "SOURCE FILE"}</span><h3>{selected.label}</h3><code className="inspector-path">{selected.path === "." ? "/" : selected.path}</code>
        <div className="inspector-stats"><div><strong>{selected.kind === "folder" ? selected.fileIds.length : selected.lines.toLocaleString()}</strong><span>{selected.kind === "folder" ? "files" : "lines"}</span></div><div><strong>{connected.length}</strong><span>import records</span></div></div>
        {selected.kind === "folder" ? <><h4>Files in this directory</h4><div className="inspector-file-list">{selected.fileIds.slice(0, 12).map((id) => <button key={id} onClick={() => chooseFile(id)}><FileCode2 size={13} /><span>{shortName(fileMap.get(id)!.path)}</span><ArrowUpRight size={12} /></button>)}</div>
          {selected.fileIds.length > 12 && <p className="muted">Showing 12 of {selected.fileIds.length} files.</p>}<p className="inspector-hint">{selected.internalImports} imports stay within this directory.</p></>
          : <><Link className="button secondary small-button inspector-source" href={fileHref(projectId,graph.snapshotId,selected.fileIds[0])}>Read file in explorer <FileCode2 size={14}/></Link><a className="button secondary small-button inspector-source" href={sourceUrl(selected.path)} target="_blank" rel="noopener noreferrer">Open pinned GitHub source <ArrowUpRight size={14} /></a>
            <h4>Connections</h4>{!connected.length ? <p className="muted">No resolved local imports for this file.</p> : connected.slice(0, 14).map((edge) => <div className="inspector-connection" key={edge.id}><span>{edge.source === selected.id ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}{shortName(fileMap.get(edge.source === selected.id ? edge.target : edge.source)!.path)}</span>
              <a href={sourceUrl(edge.evidencePath, edge.evidenceLine)} target="_blank" rel="noopener noreferrer">{shortName(edge.evidencePath)}:{edge.evidenceLine}</a></div>)}</>}
      </div> : selectedEdge ? <div className="inspector-content"><span className="inspector-node-icon"><Layers3 size={25} /></span><span className="eyebrow">SOURCE EVIDENCE</span><h3>{evidence.length} import{evidence.length === 1 ? "" : "s"}</h3><p className="muted">Each connection comes from a literal import in the pinned snapshot.</p>
        {evidence.slice(0, 20).map((edge) => <div className="edge-evidence" key={edge.id}><strong>{shortName(fileMap.get(edge.source)!.path)}</strong><span><ArrowRight size={12} />{shortName(fileMap.get(edge.target)!.path)}</span><a href={sourceUrl(edge.evidencePath, edge.evidenceLine)} target="_blank" rel="noopener noreferrer">Line {edge.evidenceLine} <ArrowUpRight size={11} /></a><span className="confidence-tag">{edge.confidence} confidence</span></div>)}
        {evidence.length > 20 && <p className="muted">Showing the first 20 evidence records.</p>}</div>
        : <div className="inspector-empty"><span className="inspector-illustration"><MousePointer2 size={27} /><span className="illustration-node one" /><span className="illustration-node two" /></span><h3>A closer look at your code</h3><p>Select a node to explore its files and connections. Select a line to see the import evidence.</p>
          <div className="inspector-tip"><Box size={14} /><span>Start with folders, then switch to files for the details.</span></div>
          <div className="inspector-tip"><Search size={14} /><span>Search by any part of a file path.</span></div></div>}
      <div className="inspector-footnote"><Info size={13} /><span>Static connections describe source imports, not guaranteed runtime behavior.</span></div>
    </aside></div>
    <div className="map-statusbar"><span><span className="live-dot" />{view.matchingFiles} of {graph.files.length} files in view</span><span>Drag or scroll to move · + / − or pinch to zoom · Fit map to reset</span></div>
    {(view.hiddenNodes > 0 || view.hiddenEdges > 0) && <p className="canvas-limit" role="status">Canvas limit: {view.hiddenNodes} additional nodes and {view.hiddenEdges} connections are not drawn. Narrow the directory/search filter. The JSON export includes the complete stored graph.</p>}
  </div>;
}
