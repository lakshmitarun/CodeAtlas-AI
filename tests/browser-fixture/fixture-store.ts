// Local browser fixture only: no hosted URLs, credentials or repository downloads.
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import {analyze} from "../../worker/parser/analyze.mjs";
import {redactSource} from "../../lib/source-redaction";
import {sourceWindow} from "../../lib/source-window";
import {parseFindingQuery,snapshotFindingsPageSchema} from "../../lib/snapshot-findings";
import {snapshotHistorySchema,snapshotCleanupSchema} from "../../lib/project-management";
import type {NextRequest} from "next/server";
export const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
export const project={id:id(1),owner:"browser-fixture",repo:"findings-journeys"};
export const commitSha="a".repeat(40),latestId=id(3),oldId=id(2);
const sources=Array.from({length:137},(_,i)=>({path:`src/case-${String(i+1).padStart(3,"0")}.tsx`,content:`// Deliberately unsafe local fixture ${i+1}; never executed.\nexport function Example({html}:{html:string}) {\n  return <div dangerouslySetInnerHTML={{__html:html}} />;\n}\n`}));
type Store={db:PGlite;files:Map<string,{snapshotId:string;path:string;content:string}>;findings:Map<string,{fileId:string;start:number;end:number}>};
async function initialize():Promise<Store>{
  const db=new PGlite(),files:Store["files"]=new Map(),findings:Store["findings"]=new Map();
  await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  for(const name of ["202612250001_foundation.sql","202612280014_repository_cleanup.sql","202612280015_findings_pagination.sql"])await db.exec(readFileSync(path.resolve(process.cwd(),"../../supabase/migrations",name),"utf8"));
  await db.query("insert into auth.users(id) values($1)",[id(9)]);
  await db.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values($1,$2,1,$3,$4,'main')",[project.id,id(9),project.owner,project.repo]);
  const result=analyze(sources);
  if(result.findings.length!==137)throw new Error("Fixture must contain 137 real parser findings");
  for(const [snapshotId,version,createdAt] of [[oldId,"js-ts-v13","2026-01-01"],[latestId,"js-ts-v14","2026-01-02"]]){
    await db.query("insert into snapshots(id,project_id,commit_sha,analyzer_version,status,coverage,created_at) values($1,$2,$3,$4,'succeeded',$5,$6)",[snapshotId,project.id,commitSha,version,JSON.stringify({eligible_files:sources.length}),createdAt]);
    for(const [i,source] of sources.entries()){
      const fileId=id((snapshotId===oldId?1000:2000)+i),findingId=id((snapshotId===oldId?10000:20000)+i);
      const finding=result.findings.find((finding:{path:string})=>finding.path===source.path)!;
      await db.query("insert into repository_files(id,snapshot_id,path,language,content_hash,size_bytes,line_count) values($1,$2,$3,'tsx',$4,$5,$6)",[fileId,snapshotId,source.path,createHash("sha256").update(source.content).digest("hex"),Buffer.byteLength(source.content),source.content.split('\n').length]);
      await db.query("insert into findings(id,snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[findingId,snapshotId,fileId,finding.rule_id,finding.severity,finding.confidence,finding.category,finding.line_start,finding.line_end,finding.message,finding.remediation,version]);
      files.set(fileId,{snapshotId,path:source.path,content:source.content});findings.set(findingId,{fileId,start:finding.line_start,end:finding.line_end});
    }
  }
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id(9),is_anonymous:false})]);
  await db.exec("set role authenticated");return {db,files,findings};
}
const globalStore=globalThis as typeof globalThis&{browserJourneyStore?:Promise<Store>};
export function store(){return globalStore.browserJourneyStore??=initialize();}
export async function rpc(name:"project_snapshot_history"|"snapshot_findings_page"|"delete_project_snapshots",args:unknown[]){
  const {db}=await store();return (await db.query<{value:unknown}>(`select public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) as value`,args)).rows[0].value;
}
export async function graph(snapshotId:string){
  const {db}=await store();const rows=await db.query<{id:string;path:string;language:string;lineCount:number;sizeBytes:number}>(`select id,path,language,line_count as "lineCount",size_bytes as "sizeBytes" from repository_files where snapshot_id=$1 order by path`,[snapshotId]);
  return {snapshotId,commitSha,analyzerVersion:"js-ts-v14",files:rows.rows,edges:[]};
}
export async function handle(request:NextRequest,path:string[]){
  const url=new URL(request.url),{db,files,findings}=await store();
  const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
  try{
    const [kind,item,action]=path;
    if(kind==="projects"&&item===project.id&&action==="snapshots"){
      if(request.method==="GET")return json({history:snapshotHistorySchema.parse(await rpc("project_snapshot_history",[item,Number(url.searchParams.get("offset")??0)]))});
      const body=snapshotCleanupSchema.parse(await request.json());
      // The fixture is bound to loopback on one fixed port. Next's internal
      // request URL can use localhost while Chrome uses 127.0.0.1.
      if(!["http://127.0.0.1:3002","http://localhost:3002"].includes(request.headers.get("origin")??"")||request.headers.get("sec-fetch-site")==="cross-site")return json({error:{code:"INVALID_ORIGIN"}},403);
      return json(await rpc("delete_project_snapshots",[item,body.snapshotIds,body.confirmation]));
    }
    const exists=async(snapshotId:string)=>(await db.query("select id from snapshots where id=$1",[snapshotId])).rows.length>0;
    if(kind==="snapshots"&&await exists(item)){
      if(action==="graph")return json({graph:await graph(item)});
      if(action==="findings"){
        const query=parseFindingQuery(url.searchParams);if(!query.success)return json({error:{code:"INVALID_FILTERS"}},400);
        const q=query.data;return json({page:snapshotFindingsPageSchema.parse(await rpc("snapshot_findings_page",[item,q.search,q.severity,q.confidence,q.sort,(q.page-1)*50]))});
      }
    }
    if(kind==="findings"&&action==="source"){
      const found=findings.get(item),file=found&&files.get(found.fileId);
      if(file&&found&&await exists(file.snapshotId))return json({source:{path:file.path,commitSha,redaction:redactSource(file.content,file.path).redaction,...sourceWindow(redactSource(file.content,file.path).content,found.start,found.end,Number(url.searchParams.get("context")??15))}});
    }
    if(kind==="files"){
      const file=files.get(item);
      if(file&&await exists(file.snapshotId)){
        if(action==="source")return json({source:{fileId:item,snapshotId:file.snapshotId,path:file.path,commitSha,...redactSource(file.content,file.path),totalLines:file.content.split('\n').length}});
        if(action==="findings"){
          const page=snapshotFindingsPageSchema.parse(await rpc("snapshot_findings_page",[file.snapshotId,file.path,"all","all","severity",0]));
          return json({fileId:item,snapshotId:file.snapshotId,commitSha,findings:page.findings,total:page.total,offset:0,hasMore:false});
        }
      }
    }
    return json({error:{code:"NOT_FOUND"}},404);
  }catch(error){const code=error instanceof Error&&["LATEST_SNAPSHOT_PROTECTED","NOT_FOUND","CONFIRMATION_REQUIRED"].includes(error.message)?error.message:"FIXTURE_ERROR";console.error(code);return json({error:{code}},400);}
}
