"use client";

import Link from "next/link";
import { useState } from "react";
import type { GraphData } from "@/lib/graph";
import { coverageReasonLabel } from "@/lib/analysis-coverage";
import { findingCheckLabel } from "@/lib/finding-guidance";
import { fileHref } from "@/lib/file-explorer";

type Row = {id:string;path:string;line?:number;end?:number;label:string;detail:string};
function CoverageList({title,description,rows,total=rows.length,fileUrl}:{title:string;description:string;rows:Row[];total?:number;fileUrl:(row:Row)=>string|undefined}) {
  const [search,setSearch]=useState(""),[page,setPage]=useState(0);
  const matches=rows.filter(row=>`${row.path} ${row.label} ${row.detail}`.toLowerCase().includes(search.toLowerCase()));
  const pages=Math.max(1,Math.ceil(matches.length/20)),current=Math.min(page,pages-1);
  return <section className="coverage-group"><h3>{title} <span className="subtle-badge">{total}</span></h3><p>{description}</p>
    {total>rows.length&&<p className="notice">Source details are available for the first {rows.length} of {total} records. Counts include all recorded gaps.</p>}
    {!!rows.length&&<><label className="coverage-search">Search {title.toLowerCase()}<input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}} /></label>
      <ul className="coverage-rows">{matches.slice(current*20,current*20+20).map(row=>{const href=fileUrl(row);return <li key={row.id}><div>{href?<Link href={href}>{row.path}{row.line?`:${row.line}${row.end&&row.end>row.line?`–${row.end}`:""}`:""}</Link>:<span>{row.path}</span>}<strong>{row.label}</strong></div><p>{row.detail}</p></li>;})}</ul>
      {!matches.length&&<p>No records match this search.</p>}
      <div className="coverage-pagination"><span>{matches.length?`${current*20+1}–${Math.min((current+1)*20,matches.length)} of ${matches.length}`:"0 matching records"}{search?" matching stored details":" stored details"}</span><button className="secondary small-button" disabled={!current} onClick={()=>setPage(current-1)}>Previous</button><button className="secondary small-button" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div></>}
  </section>;
}

export function AnalysisCoverage({graph,projectId,unresolvedImports,externalImports,assetImports,excludedEntries,checks,limitations}:{graph:GraphData;projectId:string;unresolvedImports:number;externalImports?:number;assetImports?:number;excludedEntries:number;checks?:string[];limitations:string[]}) {
  const flows=graph.flows,details=graph.coverageDetails;
  const sourceFiles=graph.files.filter(file=>file.language!=="json"),configs=graph.files.length-sourceFiles.length;
  const connectedOperations=new Set(flows?.links.filter(link=>link.basis!=="import-reachability").map(link=>link.operation_id));
  const connectedRoutes=new Set(flows?.links.filter(link=>link.basis!=="import-reachability").map(link=>link.route_id));
  const fileUrl=(row:Row)=>{const file=graph.files.find(file=>file.path===row.path);return file?fileHref(projectId,graph.snapshotId,file.id,row.line,row.end):undefined;};
  return <section className="analysis-coverage"><div className="section-heading"><div><h2>Analysis coverage</h2><p>What was checked, what was mapped and where the scan needs your review.</p></div><span className="subtle-badge">{graph.analyzerVersion} · {graph.commitSha.slice(0,7)}</span></div>
    <div className="coverage-summary"><div><strong>{sourceFiles.length}</strong><span>Source files parsed</span></div><div><strong>{configs}</strong><span>Configuration files read as data</span></div><div><strong>{excludedEntries}</strong><span>Archive files excluded</span></div></div>
    <p className="notice">This is static analysis of the pinned commit. No repository code, build or tests were run. A completed scan and zero recorded gaps do not prove complete coverage or that the project is safe.</p>
    <details className="plain-guide"><summary>Checks and exclusions</summary><p>JavaScript, TypeScript, JSX and TSX receive source parsing and the supported pattern rules. Package and TypeScript/JavaScript configuration files are read as data for metadata and import resolution; they do not receive the source security checks.</p>
      {checks?.length?<ul>{checks.map(check=><li key={check}>{findingCheckLabel(check)}</li>)}</ul>:<p>This older snapshot did not record the exact rule list.</p>}
      <p>The archive policy excludes hidden paths, dependencies, generated/build folders, minified JavaScript and unsupported file types, including SQL, Python, images and styles. The excluded total counts files, not directories. Older snapshots retain only this total, not individual excluded paths. Resource-limit failures stop analysis rather than silently publishing a partial scan.</p>
      <ul>{limitations.map((item,index)=><li key={index}>{item}</li>)}</ul></details>
    <CoverageList title="Files included" description="Open any stored file to read the pinned source and related findings or connections. Inclusion does not mean every behavior in the file can be understood by the analyzer." rows={graph.files.map(file=>({id:file.id,path:file.path,label:file.language==="json"?"Configuration data":"Source parsing + supported rules",detail:`${file.language} · ${file.lineCount} lines · ${file.sizeBytes.toLocaleString()} bytes`}))} fileUrl={fileUrl}/>
    <section className="coverage-group"><h3>Import coverage</h3><p>{graph.edges.length} local import records mapped. {externalImports===undefined?"This older snapshot does not distinguish external packages from unresolved imports.":`${externalImports} external package imports and ${assetImports??0} asset imports counted separately. Package implementation code is outside this scan.`}</p>
      {!details?<p className="notice">This snapshot reports {unresolvedImports} unresolved imports but has no source details for them. Run updated analysis to record their locations.</p>:!unresolvedImports?<p>No unresolved imports were recorded. Computed configuration and unsupported resolution patterns can still hide connections.</p>:null}
      {details&&<CoverageList title="Unresolved imports" total={unresolvedImports} description="These imports could not be connected to an analyzed local file. This can be a resolver limitation, an excluded target or a missing file; it does not by itself prove the application is broken." rows={details.unresolved_imports.map((gap,index)=>({id:String(index),path:gap.path,line:gap.line,end:gap.end_line,label:coverageReasonLabel[gap.reason],detail:"Review the import at this source location and the repository’s resolver configuration. Import values are not copied into diagnostics."}))} fileUrl={fileUrl}/>}</section>
    <section className="coverage-group"><h3>Database connection coverage</h3><p>Supported bindings: Mongoose, native MongoDB, Prisma and Supabase. Unknown or injected clients, other drivers, SQL files and runtime-generated queries can remain invisible; the recorded gap count is not a count of all missed database calls.</p>
      {!flows?<p className="notice">This snapshot predates API/database flow detection. Run updated analysis to inspect these connections.</p>:<><p>{flows.operations.length} operations recognized; {connectedOperations.size} have a source-connected API handler. {flows.unresolved_routes} route registrations or mounts could not be fully resolved.</p>
        {flows.unresolved_database_details===undefined?<p className="notice">This snapshot records {flows.unresolved_database_calls} unresolved database calls without source details. Run updated analysis to record their locations.</p>:<CoverageList title="Database calls not fully traced" total={flows.unresolved_database_calls} description="A known database binding was recognized here, but the target or method could not be fully traced. These are coverage gaps, not security findings." rows={flows.unresolved_database_details.map((gap,index)=>({id:String(index),path:gap.path,line:gap.line,end:gap.end_line,label:coverageReasonLabel[gap.reason],detail:`${gap.provider} · Review the call and how its database target is supplied. Query strings, credentials and input values are not copied into diagnostics.`}))} fileUrl={fileUrl}/>}
        <CoverageList title="Routes without a source-connected database operation" description="Some routes do not use a database. Other routes may call one through unsupported or runtime behavior. Import-only candidates are not established handler calls." rows={flows.routes.filter(route=>!connectedRoutes.has(route.id)).map(route=>({id:route.id,path:route.path,line:route.line,end:route.end_line,label:`${route.method} ${route.route}`,detail:`${route.handlers?.length??0} handler(s) resolved · ${flows.links.filter(link=>link.route_id===route.id&&link.basis==="import-reachability").length} import-only candidates${route.mounted?"":" · mount path unresolved"}. Review the route and handler source.`}))} fileUrl={fileUrl}/>
        <CoverageList title="Operations without a source-connected API route" description="These may belong to scripts, background jobs, unused helpers or unsupported call paths. A missing API link does not mean the operation is unused." rows={flows.operations.filter(operation=>!connectedOperations.has(operation.id)).map(operation=>({id:operation.id,path:operation.path,line:operation.line,end:operation.end_line,label:`${operation.provider} · ${operation.target}.${operation.operation}`,detail:"The database operation was recognized, but an API handler call path was not established."}))} fileUrl={fileUrl}/>
      </>}
    </section>
  </section>;
}
