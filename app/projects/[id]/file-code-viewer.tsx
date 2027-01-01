"use client";
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { ArrowLeft, ArrowRight, Copy, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { codePage, fileHref, fileSourceSchema, textMatches, type FileSource } from "@/lib/file-explorer";
import { SourceRedactionNotice } from "./source-redaction-notice";
import type { GraphFile } from "@/lib/graph";

const errors:Record<string,string>={IP_RATE_LIMIT:"Too many source requests from this network. Wait before retrying.",ABUSE_PROTECTION_UNAVAILABLE:"Request protection is temporarily unavailable. Please try again shortly.",UNAUTHENTICATED:"Your session expired. Sign in again to read this file.",NOT_FOUND:"This file is no longer available to your account.",SOURCE_MISMATCH:"The downloaded code does not match this scan. It has not been displayed.",GITHUB_RATE_LIMIT:"GitHub's source request limit was reached. Wait before retrying, or open the pinned source link.",SOURCE_TIMEOUT:"GitHub took too long to respond. You can retry.",SOURCE_UNAVAILABLE:"The pinned source could not be loaded. The repository may be unavailable or no longer public."};
export function FileCodeLines({lines,focusLine,focusedRef}:{lines:ReturnType<typeof codePage>["lines"];focusLine:number;focusedRef?:Ref<HTMLSpanElement>}){
  return <pre className="source-code"><code>{lines.map(item=><span key={item.number} ref={item.number===focusLine?focusedRef:undefined} className={`source-code-line ${item.highlighted?"is-reported":""}`}><span className="source-line-number" aria-hidden="true">{item.number}</span><span className="source-line-text">{item.text||" "}</span></span>)}</code></pre>;
}
export function FileCodeViewer({file,projectId,snapshotId,commitSha,line=1,end=line,onNavigate,sourceUrl}:{file:GraphFile;projectId:string;snapshotId:string;commitSha:string;line?:number;end?:number;onNavigate:(line:number,end?:number)=>void;sourceUrl:string}){
  const [state,setState]=useState<{key:string;source?:FileSource;error?:string}>({key:""});
  const [retry,setRetry]=useState(0),[query,setQuery]=useState(""),[notice,setNotice]=useState("");
  const viewport=useRef<HTMLDivElement>(null),focused=useRef<HTMLSpanElement>(null);
  const key=`${file.id}:${snapshotId}:${retry}`;
  const source=state.key===key?state.source:undefined;
  const error=state.key===key?state.error:undefined;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/files/${encodeURIComponent(file.id)}/source`,{signal:controller.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json();
      if(!response.ok)throw new Error(errors[body.error?.code]??"The source viewer is unavailable. Please retry.");
      const parsed=fileSourceSchema.safeParse(body.source);
      if(!parsed.success||parsed.data.fileId!==file.id||parsed.data.path!==file.path||parsed.data.snapshotId!==snapshotId||parsed.data.commitSha!==commitSha||parsed.data.totalLines!==file.lineCount||parsed.data.content.split(/\r\n|\r|\n/).length!==file.lineCount)throw new Error("The source response does not match the selected file and snapshot.");
      if(!controller.signal.aborted)setState({key,source:parsed.data});
    }).catch((failure:unknown)=>{if(!controller.signal.aborted)setState({key,error:failure instanceof Error?failure.message:"Source unavailable."});});
    return ()=>controller.abort();
  },[file.id,file.path,file.lineCount,snapshotId,commitSha,key]);
  const invalid=!!source&&(!Number.isInteger(line)||!Number.isInteger(end)||line>source.totalLines||end>source.totalLines||end<line||line<1);
  const page=useMemo(()=>source?codePage(source.content,invalid?1:line,invalid?1:end):undefined,[source,line,end,invalid]);
  const matches=useMemo(()=>source?textMatches(source.content,query):[],[source,query]);
  useEffect(()=>{
    if(page&&viewport.current&&focused.current){viewport.current.scrollTop=Math.max(0,viewport.current.scrollTop+focused.current.getBoundingClientRect().top-viewport.current.getBoundingClientRect().top-viewport.current.clientHeight/3);viewport.current.scrollIntoView({block:"nearest"});}
  },[page]);
  async function copyLink(){try{await navigator.clipboard.writeText(new URL(fileHref(projectId,snapshotId,file.id,invalid?1:line,invalid?1:end),window.location.origin).href);setNotice("File link copied, including this snapshot and selected line.");}catch{setNotice("Copy unavailable. Copy the page address instead.");}}
  function nextMatch(direction:1|-1){
    if(!matches.length)return;
    const current=matches.indexOf(line);
    const target=current>=0?matches[(current+direction+matches.length)%matches.length]:direction===1?(matches.find(item=>item>line)??matches[0]):([...matches].reverse().find(item=>item<line)??matches.at(-1)!);
    onNavigate(target);setNotice("");
  }
  return <section className="file-code-panel" aria-label={`Source of ${file.path}`}>
    <div className="file-code-heading"><div><h3>{file.path}</h3><p>{file.language} · {file.lineCount.toLocaleString()} lines · {file.sizeBytes.toLocaleString()} bytes</p></div><div className="file-code-actions"><a href={sourceUrl} target="_blank" rel="noopener noreferrer">Open original GitHub source (unmasked)</a><button className="secondary small-button" onClick={copyLink}><Copy size={13}/>Copy file link</button></div></div>
    <p className="file-pin">Read-only source from commit <code>{commitSha.slice(0,7)}</code>. Snapshot <code>{snapshotId.slice(0,8)}</code>.</p>
    {!source&&!error&&<div className="source-viewer-status" role="status"><LoaderCircle className="spinning" size={20}/>Loading and verifying this file against the scan…</div>}
    {error&&<div className="source-viewer-status source-viewer-error" role="alert"><p>{error}</p><button className="secondary small-button" onClick={()=>setRetry(value=>value+1)}><RefreshCw size={13}/>Retry source</button></div>}
    {source&&page&&<>
      <div className="file-code-tools"><form onSubmit={event=>{event.preventDefault();const value=Number(new FormData(event.currentTarget).get("line"));if(!Number.isInteger(value)||value<1||value>source.totalLines){setNotice(`Enter a line from 1 to ${source.totalLines}.`);return;}setNotice("");onNavigate(value);}}><label htmlFor="file-jump-line">Jump to line</label><input id="file-jump-line" name="line" type="number" min={1} max={source.totalLines} required/><button className="secondary small-button">Go</button></form>
      <form onSubmit={event=>{event.preventDefault();const value=String(new FormData(event.currentTarget).get("query")??"");setQuery(value);setNotice("");const found=textMatches(source.content,value);if(found.length)onNavigate(found[0]);}}><label htmlFor="file-find-text"><Search size={13}/>Find text</label><input id="file-find-text" name="query" type="search" maxLength={2000}/><button className="secondary small-button">Find</button></form></div>
      {query&&<div className="file-match-controls" role="status"><span>{matches.length} matching lines · case insensitive</span><button className="secondary small-button" disabled={!matches.length} onClick={()=>nextMatch(-1)}>Previous match</button><button className="secondary small-button" disabled={!matches.length} onClick={()=>nextMatch(1)}>Next match</button></div>}
      {invalid&&<p className="notice" role="alert">The requested line range is outside this file. Showing the first page; choose a valid line.</p>}
      <SourceRedactionNotice redaction={source.redaction}/><p className="source-line-explanation">Highlighted lines are navigation markers; they do not by themselves indicate an error.</p>
      <div className="source-code-viewport file-code-viewport" ref={viewport} tabIndex={0} aria-label={`Read-only ${file.path}, lines ${page.start} to ${page.end}`}><FileCodeLines lines={page.lines} focusLine={invalid?1:line} focusedRef={focused}/></div>
      <div className="source-viewer-footer"><span>Lines {page.start}–{page.end} of {page.total} · verified</span><div className="file-code-actions"><button className="secondary small-button" disabled={page.start===1} onClick={()=>onNavigate(Math.max(1,page.start-200))}><ArrowLeft size={13}/>Previous lines</button><button className="secondary small-button" disabled={page.end===page.total} onClick={()=>onNavigate(page.end+1)}>Next lines<ArrowRight size={13}/></button></div></div>
      {page.clipped&&<p className="source-context-note">The selected range continues beyond this page. Use Next lines to keep reading.</p>}
    </>}
    {notice&&<p className="source-context-note" role="status">{notice}</p>}
  </section>;
}
