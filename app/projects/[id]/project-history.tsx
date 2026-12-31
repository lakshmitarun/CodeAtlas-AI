"use client";

import Link from "next/link";
import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {ArrowLeft,History,LoaderCircle,RefreshCw,Trash2} from "lucide-react";
import {managementMessages,snapshotHistorySchema,snapshotCleanupResultSchema,projectDeletionResultSchema,type SnapshotHistory,type SnapshotHistoryRow} from "@/lib/project-management";
import {StatusBadge} from "@/app/components/status-badge";
import {ReanalyzeButton} from "./reanalyze-button";

export function DeletionDialog({repository,targets,total,busy,error,onConfirm,onCancel,returnFocus}:{repository:string;targets:SnapshotHistoryRow[]|null;total:number;busy:boolean;error:string;onConfirm:()=>void;onCancel:()=>void;returnFocus?:HTMLElement}){
  const dialog=useRef<HTMLDialogElement>(null),keepButton=useRef<HTMLButtonElement>(null),title=useRef<HTMLHeadingElement>(null),titleId=useId(),descriptionId=useId(),inputId=useId();
  const [confirmation,setConfirmation]=useState("");
  useEffect(()=>{
    const element=dialog.current;element?.showModal();
    if(element&&element.scrollHeight>element.clientHeight){element.scrollTop=0;title.current?.focus({preventScroll:true});}
    else keepButton.current?.focus();
    return()=>{element?.close();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});};
  },[returnFocus]);
  const project=targets===null;
  function submit(event:FormEvent){event.preventDefault();if(!busy&&confirmation===repository)onConfirm();}
  return <dialog ref={dialog} className="deletion-dialog" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event=>{event.preventDefault();if(!busy)onCancel();}} onKeyDown={event=>{
    if(event.key!=="Tab")return;
    const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href],select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')).filter(element=>element.getClientRects().length>0);
    const first=controls[0],last=controls.at(-1),active=document.activeElement;
    if(!first){event.preventDefault();return;}
    if(event.shiftKey&&(active===first||active===title.current)){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&active===last){event.preventDefault();first.focus();}
  }}>
    <form onSubmit={submit}><h2 ref={title} tabIndex={-1} id={titleId}>{project?"Delete repository?":`Delete ${targets.length} snapshot${targets.length===1?"":"s"}?`}</h2>
      <p id={descriptionId}>{project?`This permanently removes ${repository} and all ${total} saved snapshots, findings, connections and related CodeAtlas data. Active analyses will be stopped. Your GitHub repository will not be changed.`:"This permanently removes the selected scans and their findings and connections. Each removed snapshot frees one slot in this repository’s snapshot allowance. The newest completed result is kept."}</p>
      {!project&&<ul className="deletion-targets">{targets.map(row=><li key={row.id}><code>{row.commitSha.slice(0,7)}</code> · {row.analyzerVersion} · {new Date(row.createdAt).toLocaleString()} · {row.status}</li>)}</ul>}
      <p><strong>This cannot be undone.</strong> Previously copied links to removed results will stop working.</p>
      <label htmlFor={inputId}>Type <strong>{repository}</strong> to confirm</label><input id={inputId} autoComplete="off" spellCheck={false} value={confirmation} disabled={busy} onChange={event=>setConfirmation(event.target.value)}/>
      {error&&<p role="alert" className="error-copy">{error}</p>}
      <div className="deletion-actions"><button ref={keepButton} autoFocus type="button" className="secondary" disabled={busy} onClick={onCancel}>Keep {project?"repository":"snapshots"}</button><button className="danger-button" type="submit" disabled={busy||confirmation!==repository}>{busy?<LoaderCircle size={15} className="spinning"/>:<Trash2 size={15}/>} {busy?"Deleting…":project?"Delete repository permanently":`Delete ${targets.length} snapshot${targets.length===1?"":"s"} permanently`}</button></div>
    </form>
  </dialog>;
}

export function ProjectHistory({project}:{project:{id:string;owner:string;repo:string}}){
  const router=useRouter(),repository=`${project.owner}/${project.repo}`;
  const [history,setHistory]=useState<SnapshotHistory|null>(null),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0),[loadError,setLoadError]=useState("");
  const [selected,setSelected]=useState<string[]>([]),[confirmation,setConfirmation]=useState<{targets:SnapshotHistoryRow[]|null;opener:HTMLButtonElement}|null>(null);
  const [busy,setBusy]=useState(false),[mutationError,setMutationError]=useState(""),[notice,setNotice]=useState("");
  const fetching=history===null&&!loadError;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/projects/${project.id}/snapshots?offset=${offset}`,{cache:"no-store",signal:controller.signal}).then(async response=>{
      const body=await response.json();
      if(!response.ok)throw new Error(managementMessages[body.error?.code]??managementMessages.MANAGEMENT_UNAVAILABLE);
      const parsed=snapshotHistorySchema.safeParse(body.history);
      if(!parsed.success||parsed.data.projectId!==project.id||parsed.data.offset!==offset)throw new Error(managementMessages.MANAGEMENT_UNAVAILABLE);
      if(!controller.signal.aborted){setHistory(parsed.data);setLoadError("");}
    }).catch(error=>{if(!controller.signal.aborted)setLoadError(error instanceof Error?error.message:managementMessages.MANAGEMENT_UNAVAILABLE);});
    return()=>controller.abort();
  },[project.id,offset,refresh]);
  function reload(nextOffset=offset){setHistory(null);setLoadError("");setSelected([]);setOffset(nextOffset);setRefresh(value=>value+1);}
  function open(targets:SnapshotHistoryRow[]|null,opener:HTMLButtonElement){setMutationError("");setConfirmation({targets,opener});}
  async function remove(){
    if(!confirmation||busy)return;
    setBusy(true);setMutationError("");
    const targets=confirmation.targets;
    try{
      const response=await fetch(`/api/projects/${project.id}${targets?"/snapshots":""}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({confirmation:repository,...(targets?{snapshotIds:targets.map(row=>row.id)}:{})})});
      const body=await response.json();
      if(!response.ok){setMutationError(managementMessages[body.error?.code]??managementMessages.MANAGEMENT_UNAVAILABLE);return;}
      if(targets){
        const parsed=snapshotCleanupResultSchema.safeParse(body);
        if(!parsed.success||parsed.data.projectId!==project.id||parsed.data.deletedCount!==targets.length)throw new Error("INVALID_RESULT");
        setConfirmation(null);setNotice(`Removed ${parsed.data.deletedCount} snapshot${parsed.data.deletedCount===1?"":"s"}. ${parsed.data.remainingCount} remain. The removed snapshot slots are available for new scans.`);reload(0);router.refresh();
      }else{
        const parsed=projectDeletionResultSchema.safeParse(body);
        if(!parsed.success||parsed.data.projectId!==project.id)throw new Error("INVALID_RESULT");
        setConfirmation(null);router.replace("/dashboard");router.refresh();
      }
    }catch{setMutationError(managementMessages.MANAGEMENT_UNAVAILABLE);}
    finally{setBusy(false);}
  }
  const removable=history?.snapshots.filter(row=>row.canDelete)??[],chosen=removable.filter(row=>selected.includes(row.id));
  return <div className="project-history"><Link className="back-link" href="/dashboard"><ArrowLeft size={14}/>All repositories</Link>
    <div className="section-heading"><div><h1>Manage snapshots</h1><p>{repository}</p></div><button className="secondary small-button" disabled={busy} onClick={()=>reload()}><RefreshCw size={14}/>Refresh list</button></div>
    <div className="notice"><History size={18}/><p>Delete old scans to free snapshot slots. The newest completed result is kept, and active scans must stop before individual snapshots can be removed. Cleanup does not reset hourly import limits.</p></div>
    {notice&&<p role="status" className="notice">{notice}</p>}
    {fetching?<div className="graph-loading"><LoaderCircle className="spinning"/><p>Loading snapshot history…</p></div>:loadError?<div className="notice" role="alert"><p>{loadError}</p><button className="secondary small-button" onClick={()=>reload()}>Try again</button></div>:history&&<>
      <div className="history-tools"><strong>{history.total} saved snapshot{history.total===1?"":"s"}</strong><button className="secondary small-button" disabled={!removable.length||busy} onClick={()=>setSelected(removable.map(row=>row.id))}>Select removable on this page</button><button className="secondary small-button" disabled={!selected.length||busy} onClick={()=>setSelected([])}>Clear selection</button><button className="danger-button small-button" disabled={!chosen.length||busy} onClick={event=>open(chosen,event.currentTarget)}><Trash2 size={14}/>Delete selected ({chosen.length})</button></div>
      {!history.total?<div className="empty-state"><h2>No saved snapshots</h2><p>Run analysis to create a new snapshot for this repository.</p><ReanalyzeButton projectId={project.id}/></div>:<ul className="snapshot-history-list">{history.snapshots.map(row=><li key={row.id} className="snapshot-history-row"><input type="checkbox" aria-label={`Select snapshot ${row.commitSha.slice(0,7)} ${row.analyzerVersion} ${new Date(row.createdAt).toISOString()}`} disabled={!row.canDelete||busy} checked={selected.includes(row.id)} onChange={event=>setSelected(ids=>event.target.checked?[...ids,row.id]:ids.filter(id=>id!==row.id))}/><div><div className="snapshot-history-title"><code>{row.commitSha.slice(0,7)}</code><span>{row.analyzerVersion}</span><StatusBadge status={row.status}/>{row.isLatestCompleted&&<span className="subtle-badge">Newest completed · kept</span>}</div><p>{new Date(row.createdAt).toLocaleString()} · {row.files} files · snapshot {row.id.slice(0,8)}</p>
        {row.activeJobId||["queued","running"].includes(row.status)?<p>Active analysis. <Link href="/dashboard">Cancel on the dashboard</Link>, then refresh this list when it has stopped.</p>:row.isLatestCompleted?<p>This result is protected from snapshot cleanup. Delete the whole repository below if you want to remove everything.</p>:null}
        </div><div className="snapshot-history-actions">{row.status==="succeeded"&&<Link className="secondary small-button" href={`/projects/${project.id}?snapshot=${row.id}`}>Open results</Link>}{row.canDelete&&<button className="secondary small-button" disabled={busy} onClick={event=>open([row],event.currentTarget)}>Delete snapshot</button>}</div></li>)}</ul>}
      <div className="coverage-pagination"><span>{history.total?`${offset+1}–${Math.min(offset+50,history.total)} of ${history.total}`:"0 snapshots"}</span><button className="secondary small-button" disabled={!offset||busy} onClick={()=>reload(Math.max(0,offset-50))}>Previous</button><button className="secondary small-button" disabled={!history.hasMore||busy} onClick={()=>reload(offset+50)}>Next</button></div>
    </>}
    <section className="repository-danger-zone"><div><h2>Delete repository</h2><p>Remove this repository and every saved result from CodeAtlas. Active analyses will be stopped. Your GitHub repository stays unchanged.</p></div><button className="danger-button" disabled={busy||history===null} onClick={event=>open(null,event.currentTarget)}><Trash2 size={15}/>Delete repository…</button></section>
    {confirmation&&<DeletionDialog key={confirmation.targets?.map(row=>row.id).join(",")??"project"} repository={repository} returnFocus={confirmation.opener} targets={confirmation.targets} total={history?.total??0} busy={busy} error={mutationError} onConfirm={()=>void remove()} onCancel={()=>{if(!busy)setConfirmation(null);}}/>}
  </div>;
}
