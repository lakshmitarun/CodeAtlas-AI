"use client";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, FileCode2, LoaderCircle, Search } from "lucide-react";
import { fileConnections, fileFindingsSchema, fileHref, type FileFindings } from "@/lib/file-explorer";
import type { GraphData, GraphFile } from "@/lib/graph";
import { FileCodeViewer } from "./file-code-viewer";
import { FindingCard } from "./finding-card";

function RelatedFindings({file,graph,onNavigate,sourceUrl}:{file:GraphFile;graph:GraphData;onNavigate:(line:number,end?:number)=>void;sourceUrl:(path:string,line?:number,end?:number)=>string}){
  const [offset,setOffset]=useState(0),[retry,setRetry]=useState(0);
  const [state,setState]=useState<{key:string;data?:FileFindings;error?:string}>({key:""});
  const key=`${file.id}:${offset}:${retry}`;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/files/${file.id}/findings?offset=${offset}`,{signal:controller.signal,cache:"no-store"}).then(async response=>{
      if(!response.ok)throw new Error(response.status===401?"Your session expired. Sign in again.":"Findings could not be loaded. Retry to check this file.");
      const parsed=fileFindingsSchema.safeParse(await response.json());
      if(!parsed.success||parsed.data.fileId!==file.id||parsed.data.snapshotId!==graph.snapshotId||parsed.data.commitSha!==graph.commitSha||parsed.data.offset!==offset||parsed.data.findings.some(item=>item.path!==file.path||item.lineEnd<item.lineStart||item.lineEnd>file.lineCount))throw new Error("The findings response does not match this file and snapshot.");
      if(!controller.signal.aborted)setState({key,data:parsed.data});
    }).catch((error:unknown)=>{if(!controller.signal.aborted)setState({key,error:error instanceof Error?error.message:"Findings unavailable."});});
    return ()=>controller.abort();
  },[file.id,file.path,file.lineCount,graph.snapshotId,graph.commitSha,offset,key]);
  const data=state.key===key?state.data:undefined,error=state.key===key?state.error:undefined;
  return <section className="file-related-section" aria-label="Findings in selected file"><h3>Findings in this file {data&&<span>({data.total})</span>}</h3>
    {!data&&!error&&<p role="status"><LoaderCircle size={15} className="spinning"/>Loading this file’s findings…</p>}
    {error&&<div role="alert"><p>{error}</p><button className="secondary small-button" onClick={()=>setRetry(value=>value+1)}>Retry findings</button></div>}
    {data&&!data.total&&<p>No findings were recorded for this file by this scan’s supported checks. This does not prove the file is free of issues.</p>}
    {data?.findings.map(finding=><div key={finding.id} className="file-related-finding"><button className="secondary small-button" onClick={()=>onNavigate(finding.lineStart,finding.lineEnd)}>Jump to line {finding.lineStart}{finding.lineEnd>finding.lineStart?`–${finding.lineEnd}`:""}</button><FindingCard finding={finding} sourceUrl={sourceUrl} onShowSource={()=>onNavigate(finding.lineStart,finding.lineEnd)}/></div>)}
    {data&&data.total>50&&<div className="table-pagination"><span>{offset+1}–{offset+data.findings.length} of {data.total}</span><button className="secondary small-button" disabled={!offset} onClick={()=>setOffset(value=>value-50)}>Previous findings</button><button className="secondary small-button" disabled={!data.hasMore} onClick={()=>setOffset(value=>value+50)}>Next findings</button></div>}
  </section>;
}

export function FileExplorer({graph,projectId,sourceUrl}:{graph:GraphData;projectId:string;sourceUrl:(path:string,line?:number,end?:number)=>string}){
  const params=useSearchParams();
  const [search,setSearch]=useState(""),[language,setLanguage]=useState("all"),[page,setPage]=useState(()=>Math.max(0,Math.floor(graph.files.findIndex(file=>file.id===params.get("file"))/20)));
  const [connectionLimit,setConnectionLimit]=useState(50);
  const selected=graph.files.find(file=>file.id===params.get("file"));
  const codeHidden=params.get("code")==="hide";
  const showCode=!!selected&&!codeHidden;
  const line=Number(params.get("line")??1),end=Number(params.get("end")??line);
  const files=useMemo(()=>graph.files.filter(file=>file.path.toLowerCase().includes(search.toLowerCase())&&(language==="all"||file.language===language)),[graph.files,search,language]);
  const languages=[...new Set(graph.files.map(file=>file.language))].sort();
  const related=useMemo(()=>selected?fileConnections(graph,selected):undefined,[graph,selected]);
  function open(fileId:string,line?:number,end?:number){
    const href=fileHref(projectId,graph.snapshotId,fileId,line,end);
    window.history.pushState(null,"",href+(codeHidden?"&code=hide":""));setConnectionLimit(50);
    const index=files.findIndex(file=>file.id===fileId);
    if(index>=0)setPage(Math.floor(index/20));else{setSearch("");setLanguage("all");setPage(Math.max(0,Math.floor(graph.files.findIndex(file=>file.id===fileId)/20)));}
  }
  function navigate(line:number,end?:number){if(selected)window.history.pushState(null,"",fileHref(projectId,graph.snapshotId,selected.id,line,end));}
  function toggleCode(){
    if(!selected)return;
    const url=new URL(window.location.href);
    if(codeHidden)url.searchParams.delete("code");else url.searchParams.set("code","hide");
    window.history.pushState(null,"",url.pathname+url.search);
  }
  const operations=graph.flows?.operations.filter(item=>item.path===selected?.path)??[];
  return <section aria-label="File explorer"><div className="file-explorer-toolbar"><p>{selected?selected.path:params.get("file")?"This file is not in the selected snapshot":"Choose a file to read its code"}<small>{showCode?"Browse files alongside their code.":codeHidden?"Select files to browse. Show code whenever you need it.":"Select an analyzed file to open its code, findings and connections."}</small></p><button className="secondary small-button" disabled={!selected} aria-expanded={showCode} aria-controls="file-explorer-reader" onClick={toggleCode}><FileCode2 size={15}/>{showCode?"Hide code":"Show code"}</button></div>
    <div className={`file-explorer-layout${showCode?"":" is-files-only"}`}><aside className="file-browser" aria-label="Analyzed files"><div className="file-browser-tools"><div className="search-field"><Search size={14}/><input aria-label="Search analyzed files" placeholder="Search file paths…" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></div><select aria-label="Filter analyzed files by language" value={language} onChange={event=>{setLanguage(event.target.value);setPage(0);}}><option value="all">All languages</option>{languages.map(item=><option key={item}>{item}</option>)}</select></div>
    <nav className="file-browser-list" aria-label="Choose an analyzed file">{files.slice(page*20,page*20+20).map(file=><button key={file.id} className={selected?.id===file.id?"is-selected":""} aria-current={selected?.id===file.id?"true":undefined} onClick={()=>open(file.id)}><FileCode2 size={15}/><span>{file.path}<small>{file.language} · {file.lineCount.toLocaleString()} lines</small></span></button>)}</nav>
    {!files.length&&<p className="file-browser-empty">No files match these filters.</p>}<div className="table-pagination"><span>{files.length?page*20+1:0}–{Math.min(page*20+20,files.length)} of {files.length}</span><button className="icon-button" aria-label="Previous files page" disabled={!page} onClick={()=>setPage(value=>value-1)}><ArrowLeft size={14}/></button><button className="icon-button" aria-label="Next files page" disabled={(page+1)*20>=files.length} onClick={()=>setPage(value=>value+1)}><ArrowRight size={14}/></button></div></aside>
    {showCode&&<div id="file-explorer-reader" className="file-explorer-detail">
      <FileCodeViewer key={`source:${selected.id}`} file={selected} projectId={projectId} snapshotId={graph.snapshotId} commitSha={graph.commitSha} line={line} end={end} onNavigate={navigate} sourceUrl={sourceUrl(selected.path,line,end)}/>
      <RelatedFindings key={`findings:${selected.id}`} file={selected} graph={graph} onNavigate={navigate} sourceUrl={sourceUrl}/>
      {related&&<section className="file-related-section" aria-label="Import connections"><h3>Import connections</h3><p>Imports describe static code references, not guaranteed runtime execution. Click a connected file to open its code.</p>{[{title:"Imports",items:related.imports,outgoing:true},{title:"Imported by",items:related.importedBy,outgoing:false}].map(group=><div className="file-connection-group" key={group.title}><h4>{group.title} ({group.items.length})</h4>{!group.items.length&&<p>No resolved local imports in this direction.</p>}{group.items.slice(0,connectionLimit).map(({edge,file})=><div className="file-connection" key={edge.id}><button onClick={()=>open(file.id,group.outgoing?undefined:edge.evidenceLine)}>{file.path}</button><button className="secondary small-button" onClick={()=>{const source=graph.files.find(item=>item.path===edge.evidencePath);if(source)open(source.id,edge.evidenceLine);}}>View import at line {edge.evidenceLine}</button><span>{edge.confidence} confidence</span></div>)}{group.items.length>connectionLimit&&<button className="secondary small-button" onClick={()=>setConnectionLimit(value=>value+50)}>Show 50 more connections</button>}</div>)}</section>}
      {!!operations.length&&<section className="file-related-section"><h3>Database operations in this file ({operations.length})</h3>{operations.slice(0,50).map(operation=><button className="file-operation-jump" key={operation.id} onClick={()=>navigate(operation.line,operation.end_line)}>{operation.provider} · {operation.target}.{operation.operation} · line {operation.line}</button>)}{operations.length>50&&<p>Showing 50 operations. Open API & database for the full inventory.</p>}<Link href={`/projects/${projectId}?view=flows&snapshot=${graph.snapshotId}`}>Explore API & database flows</Link></section>}
    </div>}
  </div></section>;
}
