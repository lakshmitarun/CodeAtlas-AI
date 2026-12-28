import {readFileSync,readdirSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {snapshotHistorySchema} from "../lib/project-management";

const id=(value:number)=>`00000000-0000-4000-8000-${String(value).padStart(12,"0")}`;
let db:PGlite;
beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  for(const name of readdirSync(new URL("../supabase/migrations/",import.meta.url)).filter(name=>name.endsWith(".sql")).sort())await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`,import.meta.url),"utf8"));
  await db.exec(readFileSync(new URL("../supabase/migrations/202612280014_repository_cleanup.sql",import.meta.url),"utf8"));
  await db.query("insert into auth.users(id) values($1),($2)",[id(1),id(2)]);
});
afterAll(async()=>{await db?.close();});
async function transaction(run:()=>Promise<void>){await db.exec("begin");try{await run();}finally{await db.exec("rollback");}}
async function caller(user=1,anonymous=false){await db.exec("reset role");await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id(user),is_anonymous:anonymous})]);await db.exec("set local role authenticated");}
async function seed(user=1){
  await db.exec("reset role");const project=id(100+user);
  await db.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values($1,$2,$3,'octocat','Hello-World','main')",[project,id(user),user]);
  for(let index=1;index<=3;index++){
    const snapshot=id(user*1000+index),status=index===3?"cancelled":"succeeded";
    await db.query("insert into snapshots(id,project_id,commit_sha,analyzer_version,status,coverage,created_at) values($1,$2,$3,$4,$5,$6,$7)",[snapshot,project,"a".repeat(40),`js-ts-v${index}`,status,JSON.stringify({eligible_files:1}),`2026-01-0${index}T00:00:00Z`]);
    await db.query("insert into analysis_jobs(id,snapshot_id,status) values($1,$2,$3)",[id(user*1000+100+index),snapshot,status]);
  }
  const snapshot=id(user*1000+1),file=id(user*1000+201);
  await db.query("insert into repository_files(id,snapshot_id,path,language,content_hash,size_bytes,line_count) values($1,$2,'a.ts','typescript',$3,10,3)",[file,snapshot,"a".repeat(64)]);
  await db.query("insert into code_symbols(file_id,kind,name,start_line,end_line) values($1,'function','example',1,3)",[file]);
  await db.query("insert into dependencies(snapshot_id,source_file_id,target_file_id,kind,confidence,evidence_path,evidence_line) values($1,$2,$2,'import','high','a.ts',1)",[snapshot,file]);
  await db.query("insert into findings(id,snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version) values($1,$2,$3,'test','low','high','test',1,1,'test','test','js-ts-v1')",[id(user*1000+301),snapshot,file]);
  await db.query("insert into fix_suggestions(finding_id,snapshot_id,patch,explanation) values($1,$2,'test','test')",[id(user*1000+301),snapshot]);
  await db.query("insert into chat_sessions(id,project_id) values($1,$2)",[id(user*1000+401),project]);
  await db.query("insert into chat_messages(session_id,role,content) values($1,'user','test')",[id(user*1000+401)]);
  return project;
}
async function history(project=id(101),offset=0){const result=(await db.query<{value:unknown}>("select project_snapshot_history($1,$2) as value",[project,offset])).rows[0].value;return snapshotHistorySchema.parse(result);}
async function cleanup(snapshots:string[],project=id(101),confirmation="octocat/Hello-World"){return (await db.query<{value:{deletedCount:number;remainingCount:number}}>("select delete_project_snapshots($1,$2,$3) as value",[project,snapshots,confirmation])).rows[0].value;}
async function remove(project=id(101),confirmation="octocat/Hello-World"){return (await db.query<{value:{deleted:boolean;deletedSnapshots:number}}>("select delete_repository_project($1,$2) as value",[project,confirmation])).rows[0].value;}
async function rejected(run:()=>Promise<unknown>,message:string){await db.exec("savepoint rejected");await expect(run()).rejects.toThrow(message);await db.exec("rollback to savepoint rejected");}

describe("owner-confirmed cleanup lifecycle",()=>{
  it("lists exact owner history, keeps the newest completed snapshot and exposes no worker capability",async()=>transaction(async()=>{
    await seed();await caller();const value=await history();
    expect(value.total).toBe(3);expect(value.latestCompletedId).toBe(id(1002));
    expect(value.snapshots.map(row=>[row.id,row.canDelete])).toEqual([[id(1003),true],[id(1002),false],[id(1001),true]]);
    expect(JSON.stringify(value)).not.toMatch(/lease|token|deadline/);
    await caller(2);await rejected(()=>history(),"NOT_FOUND");
  }));
  it("deletes selected old results and cascades artifacts while retaining the project, newest result and other owner",async()=>transaction(async()=>{
    await seed();await seed(2);await caller();
    expect(await cleanup([id(1001),id(1003)])).toMatchObject({deletedCount:2,remainingCount:1});
    expect((await history()).snapshots[0].id).toBe(id(1002));
    await db.exec("reset role");
    for(const table of ["repository_files","code_symbols","dependencies","findings","fix_suggestions"])expect((await db.query(`select * from ${table}`)).rows).toHaveLength(1);
    expect((await db.query("select id from projects")).rows).toHaveLength(2);
    expect((await db.query("select id from chat_sessions")).rows).toHaveLength(2);
    expect((await db.query("select id from snapshots where project_id=$1",[id(102)])).rows).toHaveLength(3);
  }));
  it("rejects missing confirmation, mixed ownership, duplicate ids and protected selections atomically",async()=>transaction(async()=>{
    await seed();await seed(2);await caller();
    await rejected(()=>cleanup([id(1001)],id(101),"wrong"),"CONFIRMATION_REQUIRED");
    await rejected(()=>cleanup([id(1001),id(2001)]),"NOT_FOUND");
    await rejected(()=>cleanup([id(1001),id(1001)]),"INVALID_SELECTION");
    await rejected(()=>cleanup([]),"INVALID_SELECTION");
    await rejected(()=>cleanup([id(1001),id(1002)]),"LATEST_SNAPSHOT_PROTECTED");
    await rejected(()=>cleanup([id(9999)]),"NOT_FOUND");
    expect((await history()).total).toBe(3);
    await caller(2);await rejected(()=>remove(id(101)),"NOT_FOUND");
  }));
  it("protects active snapshots even after cancellation is requested and allows cleanup after the worker stops",async()=>transaction(async()=>{
    await seed();await db.query("update snapshots set status='queued' where id=$1",[id(1003)]);await db.query("update analysis_jobs set status='queued' where snapshot_id=$1",[id(1003)]);
    await db.exec("set local role codeatlas_worker");
    const job=(await db.query<{job:{jobId:string;leaseToken:string}}>("select claim_analysis_job() as job")).rows[0].job;
    await caller();expect((await history()).snapshots[0].canDelete).toBe(false);
    await rejected(()=>cleanup([id(1001),id(1003)]),"SNAPSHOT_BUSY");
    await db.query("select cancel_analysis_job($1)",[job.jobId]);await rejected(()=>cleanup([id(1003)]),"SNAPSHOT_BUSY");
    await db.exec("set local role codeatlas_worker");await db.query("select finish_analysis_job($1,$2,'CANCEL_REQUESTED',false)",[job.jobId,job.leaseToken]);
    await caller();expect(await cleanup([id(1003)])).toMatchObject({deletedCount:1,remainingCount:2});
  }));
  it("frees a real snapshot quota slot without resetting hourly budgets",async()=>transaction(async()=>{
    await seed();await caller();const ticket=(await db.query<{ticket:string}>("select reserve_repository_import() as ticket")).rows[0].ticket;
    await rejected(()=>db.query("select import_repository($1,1,'octocat','Hello-World','main',$2)",[ticket,"b".repeat(40)]),"SNAPSHOT_LIMIT");
    await cleanup([id(1001)]);
    const imported=(await db.query<{result:{snapshotId:string;status:string}}>("select import_repository($1,1,'octocat','Hello-World','main',$2) as result",[ticket,"b".repeat(40)])).rows[0].result;
    expect(imported.status).toBe("queued");expect((await history()).total).toBe(3);
    await db.exec("reset role");expect((await db.query<{attempts:number}>("select attempts from codeatlas_private.import_budgets where bucket=$1",[id(1)])).rows[0].attempts).toBe(1);
  }));
  it("deletes the whole project with all descendants, fences a running worker and permits a fresh import",async()=>transaction(async()=>{
    await seed();await seed(2);await db.query("update snapshots set status='queued' where id=$1",[id(1003)]);await db.query("update analysis_jobs set status='queued' where snapshot_id=$1",[id(1003)]);
    await db.exec("set local role codeatlas_worker");const old=(await db.query<{job:{jobId:string;leaseToken:string}}>("select claim_analysis_job() as job")).rows[0].job;
    await caller();await rejected(()=>remove(id(101),""),"CONFIRMATION_REQUIRED");
    expect(await remove()).toMatchObject({deleted:true,deletedSnapshots:3});
    await rejected(()=>history(),"NOT_FOUND");
    await db.exec("set local role codeatlas_worker");
    await rejected(()=>db.query("select publish_analysis_result($1,$2,'{}')",[old.jobId,old.leaseToken]),"LEASE_LOST");
    await rejected(()=>db.query("select heartbeat_analysis_job($1,$2,90)",[old.jobId,old.leaseToken]),"LEASE_LOST");
    expect((await db.query<{value:boolean}>("select finish_analysis_job($1,$2,'WORKER_STOPPED',false) as value",[old.jobId,old.leaseToken])).rows[0].value).toBe(false);
    await db.exec("reset role");
    for(const table of ["projects","repository_files","code_symbols","dependencies","findings","fix_suggestions","chat_sessions","chat_messages"])expect((await db.query(`select * from ${table}`)).rows).toHaveLength(1);
    expect((await db.query("select id from snapshots")).rows).toHaveLength(3);expect((await db.query("select id from analysis_jobs")).rows).toHaveLength(3);
    await caller();const ticket=(await db.query<{ticket:string}>("select reserve_repository_import() as ticket")).rows[0].ticket;
    const imported=(await db.query<{result:{projectId:string;status:string}}>("select import_repository($1,1,'octocat','Hello-World','main',$2) as result",[ticket,"a".repeat(40)])).rows[0].result;
    expect(imported.projectId).not.toBe(id(101));expect(imported.status).toBe("queued");
  }));
  it("rechecks newest-completed protection after another scan finishes",async()=>transaction(async()=>{
    await seed();await caller();expect((await history()).snapshots[0].canDelete).toBe(true);
    await db.exec("reset role");await db.query("update snapshots set status='succeeded' where id=$1",[id(1003)]);
    await caller();await rejected(()=>cleanup([id(1003)]),"LATEST_SNAPSHOT_PROTECTED");expect(await cleanup([id(1002)])).toMatchObject({deletedCount:1});
  }));
  it("can remove all failed/cancelled snapshots when no completed result exists",async()=>transaction(async()=>{
    await seed();await db.exec("update snapshots set status='failed';update analysis_jobs set status='failed'");await caller();
    expect(await cleanup([id(1001),id(1002),id(1003)])).toMatchObject({deletedCount:3,remainingCount:0});
    expect((await history()).snapshots).toEqual([]);expect(await remove()).toMatchObject({deletedSnapshots:0});
  }));
  it("paginates complete history without silently dropping snapshots",async()=>transaction(async()=>{
    await seed();for(let index=4;index<=54;index++)await db.query("insert into snapshots(project_id,commit_sha,analyzer_version,status) values($1,$2,$3,'failed')",[id(101),"b".repeat(40),`test-${index}`]);
    await caller();const first=await history(),last=await history(id(101),50);
    expect(first.total).toBe(54);expect(first.snapshots).toHaveLength(50);expect(first.hasMore).toBe(true);expect(last.snapshots).toHaveLength(4);expect(last.hasMore).toBe(false);
    expect(new Set([...first.snapshots,...last.snapshots].map(row=>row.id)).size).toBe(54);
  }));
  it("denies anonymous callers and worker access without granting direct table deletion",async()=>transaction(async()=>{
    await seed();await caller(1,true);await rejected(()=>history(),"UNAUTHENTICATED");await rejected(()=>remove(),"UNAUTHENTICATED");await rejected(()=>cleanup([id(1001)]),"UNAUTHENTICATED");
    for(const role of ["anon","codeatlas_worker"]){await db.exec(`set local role ${role}`);await rejected(()=>history(),"permission denied");await rejected(()=>remove(),"permission denied");}
    await caller();for(const table of ["projects","snapshots","analysis_jobs","repository_files"])await rejected(()=>db.exec(`delete from ${table}`),"permission denied");
  }));
});
