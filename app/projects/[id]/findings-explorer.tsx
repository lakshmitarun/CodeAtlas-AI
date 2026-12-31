"use client";

import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {Check,LoaderCircle,Search,ShieldCheck} from "lucide-react";
import {findingQueryParams,findingsHref,parseFindingQuery,snapshotFindingsPageSchema,findingsPageSize,type FindingQuery,type SnapshotFindingsPage} from "@/lib/snapshot-findings";
import {fileHref} from "@/lib/file-explorer";
import {FindingCard} from "./finding-card";

const findingErrors:Record<string,string>={UNAUTHENTICATED:"Your session expired. Sign in again to browse findings.",NOT_FOUND:"This snapshot is no longer available. Open the repository to choose another result.",ANALYSIS_NOT_COMPLETE:"This snapshot has not completed analysis.",INVALID_FILTERS:"The search, filter or page is invalid. Reset the filters and try again.",FINDINGS_SETUP_REQUIRED:"Findings pagination needs database migration 015.",FINDINGS_UNAVAILABLE:"Findings could not be loaded. Please try again."};

export function FindingsPagination({projectId,snapshotId,query,total}:{projectId:string;snapshotId:string;query:FindingQuery;total:number}){
  const pages=Math.max(1,Math.ceil(total/findingsPageSize));
  const control=(label:string,page:number,enabled:boolean)=>enabled?<Link className="button secondary small-button" href={findingsHref(projectId,snapshotId,{...query,page})} scroll={false} prefetch={false}>{label}</Link>:<button className="secondary small-button" disabled>{label}</button>;
  return <nav className="findings-pagination" aria-label="Findings pages"><span>Page {query.page} of {pages}</span><div>{control("First",1,query.page>1)}{control("Previous",Math.max(1,query.page-1),query.page>1)}{control("Next",query.page+1,query.page<pages)}{control("Last",pages,total>0&&query.page!==pages)}</div></nav>;
}

export function FindingsPageContents({data,projectId,query,sourceUrl}:{data:SnapshotFindingsPage;projectId:string;query:FindingQuery;sourceUrl:(path:string,line?:number,end?:number)=>string}){
  const beyondPage=query.page>1&&!data.findings.length;
  return <>
    <p className="findings-count" role="status">{data.findings.length?`Showing ${data.offset+1}–${data.offset+data.findings.length} of ${data.total} matching findings`:`${data.total} matching findings`} · {data.unfilteredTotal} total in this snapshot</p>
    {!data.findings.length?<div className="findings-empty"><span><Check size={29}/></span><h3>{beyondPage?"This page is beyond the results":data.unfilteredTotal?"No matching findings":"No findings from these checks"}</h3><p>{beyondPage?"Go to the first page to browse the matching findings.":data.unfilteredTotal?"Try another search or reset the filters. Search and filters cover every finding in this snapshot.":"The supported rules did not flag a pattern in this snapshot. Unsupported code and runtime problems can still exist; review the scan coverage."}</p>{(beyondPage||data.unfilteredTotal>0)&&<Link href={findingsHref(projectId,data.snapshotId,beyondPage?{...query,page:1}:{search:"",severity:"all",confidence:"all",sort:"severity",page:1})} scroll={false}>{beyondPage?"Go to first page":"Reset filters"}</Link>}<span className="subtle-badge"><ShieldCheck size={13}/>Static analysis only</span></div>
      :<div className="findings-list">{data.findings.map(finding=><FindingCard key={finding.id} finding={finding} sourceUrl={sourceUrl} explorerUrl={fileHref(projectId,data.snapshotId,finding.fileId,finding.lineStart,finding.lineEnd)}/>)}</div>}
    <FindingsPagination projectId={projectId} snapshotId={data.snapshotId} query={query} total={data.total}/>
  </>;
}

function FindingsResults({projectId,snapshotId,commitSha,query,sourceUrl}:{projectId:string;snapshotId:string;commitSha:string;query:FindingQuery;sourceUrl:(path:string,line?:number,end?:number)=>string}){
  const router=useRouter();
  const [data,setData]=useState<SnapshotFindingsPage|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const results=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(data){
      results.current?.focus({preventScroll:true});
      results.current?.scrollIntoView({block:"start",behavior:"instant"});
    }
  },[data]);
  const queryString=findingQueryParams(query).toString();
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/snapshots/${snapshotId}/findings${queryString?`?${queryString}`:""}`,{cache:"no-store",signal:controller.signal}).then(async response=>{
      const body=await response.json();
      if(!response.ok)throw new Error(findingErrors[body.error?.code]??findingErrors.FINDINGS_UNAVAILABLE);
      const parsed=snapshotFindingsPageSchema.safeParse(body.page);
      if(!parsed.success||parsed.data.snapshotId!==snapshotId||parsed.data.commitSha!==commitSha||parsed.data.offset!==(query.page-1)*findingsPageSize||parsed.data.filters.search!==query.search||parsed.data.filters.severity!==query.severity||parsed.data.filters.confidence!==query.confidence||parsed.data.filters.sort!==query.sort)throw new Error(findingErrors.FINDINGS_UNAVAILABLE);
      if(!controller.signal.aborted){setData(parsed.data);setError("");}
    }).catch(failure=>{if(!controller.signal.aborted)setError(failure instanceof Error?failure.message:findingErrors.FINDINGS_UNAVAILABLE);});
    return()=>controller.abort();
  },[snapshotId,commitSha,queryString,query.page,query.search,query.severity,query.confidence,query.sort,retry]);
  function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget),params=new URLSearchParams();
    for(const name of ["q","severity","confidence","sort"])params.set(name,String(form.get(name)??""));
    const parsed=parseFindingQuery(params);
    if(parsed.success)router.push(findingsHref(projectId,snapshotId,parsed.data),{scroll:false});
  }
  const resetHref=findingsHref(projectId,snapshotId,{search:"",severity:"all",confidence:"all",sort:"severity",page:1});
  return <div className="findings-browser">
    <form className="findings-filters" onSubmit={apply}><label className="findings-search">Search all findings<div className="search-field"><Search size={15}/><input name="q" type="search" defaultValue={query.search} maxLength={200} placeholder="File path, rule, message or category…"/></div></label>
      <label>Severity<select name="severity" defaultValue={query.severity}><option value="all">All severities</option>{["critical","high","medium","low","info"].map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <label>Confidence<select name="confidence" defaultValue={query.confidence}><option value="all">All confidence levels</option>{["high","medium","low"].map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <label>Sort by<select name="sort" defaultValue={query.sort}><option value="severity">Severity, highest first</option><option value="file">File and line</option><option value="rule">Rule and file</option></select></label>
      <button type="submit" className="secondary small-button">Apply filters</button><button type="button" className="secondary small-button" onClick={event=>{event.currentTarget.form?.reset();router.push(resetHref,{scroll:false});}}>Reset</button>
    </form><p className="coverage-inline">Search and filters apply to all findings in this pinned snapshot. Results are loaded 50 at a time.</p>
    <div ref={results} tabIndex={-1} role="region" aria-label="Finding results" className="findings-results">{error?<div className="notice" role="alert"><p>{error}</p><button className="secondary small-button" onClick={()=>{setError("");setData(null);setRetry(value=>value+1);}}>Try again</button></div>:data?<FindingsPageContents data={data} projectId={projectId} query={query} sourceUrl={sourceUrl}/>:<div className="graph-loading" role="status"><LoaderCircle className="spinning" size={22}/><p>Loading findings across this snapshot…</p></div>}</div>
  </div>;
}

export function FindingsExplorer({projectId,snapshotId,commitSha,sourceUrl}:{projectId:string;snapshotId:string;commitSha:string;sourceUrl:(path:string,line?:number,end?:number)=>string}){
  const params=useSearchParams(),query=parseFindingQuery(params);
  if(!query.success)return <div className="notice" role="alert"><p>{findingErrors.INVALID_FILTERS}</p><Link href={findingsHref(projectId,snapshotId,{search:"",severity:"all",confidence:"all",sort:"severity",page:1})}>Reset filters</Link></div>;
  return <FindingsResults key={`${snapshotId}:${findingQueryParams(query.data)}`} projectId={projectId} snapshotId={snapshotId} commitSha={commitSha} query={query.data} sourceUrl={sourceUrl}/>;
}
