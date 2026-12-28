import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {snapshotFindingsPageSchema} from "../lib/snapshot-findings";

const id=(value:number)=>`00000000-0000-4000-8000-${String(value).padStart(12,"0")}`;
let db:PGlite;
beforeAll(async()=>{
  db=new PGlite();await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  for(const name of ["202612250001_foundation.sql","202612280015_findings_pagination.sql"])await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`,import.meta.url),"utf8"));
  await db.exec(readFileSync(new URL("../supabase/migrations/202612280015_findings_pagination.sql",import.meta.url),"utf8"));
  await db.query("insert into auth.users(id) values($1),($2)",[id(1),id(2)]);
  for(let user=1;user<=2;user++){
    await db.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values($1,$2,$3,'octocat','Hello-World','main')",[id(100+user),id(user),user]);
    await db.query("insert into snapshots(id,project_id,commit_sha,analyzer_version,status) values($1,$2,$3,'js-ts-v11','succeeded')",[id(200+user),id(100+user),"a".repeat(40)]);
    for(let file=1;file<=2;file++)await db.query("insert into repository_files(id,snapshot_id,path,language,content_hash,size_bytes,line_count) values($1,$2,$3,'typescript',$4,100,10000)",[id(user*1000+file),id(200+user),file===1?"src/a.ts":"src/b.ts","b".repeat(64)]);
    await db.query(`insert into findings(id,snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version)
      select ('00000000-0000-4000-8000-'||lpad(($1::integer*10000+i)::text,12,'0'))::uuid,$2::uuid,
        case when i%2=0 then $3::uuid else $4::uuid end,
        case when i%2=0 then 'security/example' else 'syntax/TS1005' end,
        (array['critical','high','medium','low','info'])[i%5+1],(array['high','medium','low'])[i%3+1],case when i%2=0 then 'security' else 'syntax' end,
        10,10,case when i=137 then 'Unique NEEDLE after old 100 limit' when i=133 then 'literal 100% _ [value],quote''.' else 'Potential issue '||i end,'Review the source','js-ts-v11'
      from generate_series(1,137) i`,[user,id(200+user),id(user*1000+1),id(user*1000+2)]);
  }
});
afterAll(async()=>{await db?.close();});
async function transaction(run:()=>Promise<void>){await db.exec("begin");try{await run();}finally{await db.exec("rollback");}}
async function caller(user=1,anonymous=false){await db.exec("reset role");await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id(user),is_anonymous:anonymous})]);await db.exec("set local role authenticated");}
async function page(options:{snapshot?:string;search?:string;severity?:string;confidence?:string;sort?:string;offset?:number}={}){
  const result=(await db.query<{value:unknown}>("select snapshot_findings_page($1,$2,$3,$4,$5,$6) as value",[options.snapshot??id(201),options.search??"",options.severity??"all",options.confidence??"all",options.sort??"severity",options.offset??0])).rows[0].value;
  return snapshotFindingsPageSchema.parse(result);
}
async function rejected(run:()=>Promise<unknown>,message:string){await db.exec("savepoint failure");await expect(run()).rejects.toThrow(message);await db.exec("rollback to savepoint failure");}
describe("global finding search and complete stable pagination",()=>{
  it("reads every finding beyond 100 with stable ties and no duplicate or omitted rows",async()=>transaction(async()=>{
    await caller();const first=await page(),second=await page({offset:50}),last=await page({offset:100});
    expect(first.total).toBe(137);expect(first.unfilteredTotal).toBe(137);expect(first.findings).toHaveLength(50);expect(second.findings).toHaveLength(50);expect(last.findings).toHaveLength(37);
    const all=[...first.findings,...second.findings,...last.findings];expect(new Set(all.map(row=>row.id)).size).toBe(137);
    expect((await page()).findings.map(row=>row.id)).toEqual(first.findings.map(row=>row.id));
    expect(first.findings[0].severity).toBe("critical");expect(all.every(row=>row.fileId===id(1001)||row.fileId===id(1002))).toBe(true);
    expect(last.hasMore).toBe(false);
  }));
  it("searches every row and path rather than the first loaded page",async()=>transaction(async()=>{
    await caller();const needle=await page({search:"nEeDlE"});expect(needle.total).toBe(1);expect(needle.unfilteredTotal).toBe(137);expect(needle.findings[0].id).toBe(id(10137));
    expect((await page({search:"src/B.ts"})).findings.every(row=>row.path==="src/b.ts")).toBe(true);
    expect((await page({search:"security/example"})).total).toBe(68);
    expect((await page({search:"syntax"})).total).toBe(69);
  }));
  it("applies severity, confidence and search together before counting and paging",async()=>transaction(async()=>{
    await caller();const value=await page({severity:"high",confidence:"low",search:"security"});
    const expected=Array.from({length:137},(_,i)=>i+1).filter(i=>i%5===1&&i%3===2&&i%2===0);
    expect(value.total).toBe(expected.length);expect(value.findings.every(row=>row.severity==="high"&&row.confidence==="low"&&row.ruleId==="security/example")).toBe(true);
    expect((await page({search:"absent"}))).toMatchObject({total:0,unfilteredTotal:137,findings:[],hasMore:false});
  }));
  it("treats wildcard punctuation and SQL-like text literally",async()=>transaction(async()=>{
    await caller();for(const search of ["100%","_ [value],quote'."]){const value=await page({search});expect(value.total).toBe(1);expect(value.findings[0].id).toBe(id(10133));}
    expect((await page({search:"%"})).total).toBe(1);expect((await page({search:"' OR true --"})).total).toBe(0);
  }));
  it("supports deterministic file and rule ordering and an explicit page beyond the results",async()=>transaction(async()=>{
    await caller();const file=await page({sort:"file"}),rule=await page({sort:"rule"});expect(file.findings.every(row=>row.path==="src/a.ts")).toBe(true);expect(rule.findings.every(row=>row.ruleId==="security/example")).toBe(true);
    expect(await page({offset:4950})).toMatchObject({total:137,offset:4950,findings:[],hasMore:false});
  }));
  it("keeps snapshots and tenants isolated, rejects incomplete analyses and needs no elevated role",async()=>transaction(async()=>{
    await caller();await rejected(()=>page({snapshot:id(202)}),"NOT_FOUND");await rejected(()=>page({snapshot:id(999)}),"NOT_FOUND");
    await db.exec("reset role");await db.query("update snapshots set status='running' where id=$1",[id(201)]);await caller();await rejected(()=>page(),"ANALYSIS_NOT_COMPLETE");
    await caller(1,true);await rejected(()=>page(),"UNAUTHENTICATED");
    for(const role of ["anon","codeatlas_worker"]){await db.exec(`set local role ${role}`);await rejected(()=>page(),"permission denied");}
  }));
  it("enforces bounded filter inputs independently of the HTTP API",async()=>transaction(async()=>{
    await caller();for(const options of [{offset:-50},{offset:1},{offset:5000},{severity:"unknown"},{confidence:"critical"},{sort:"id desc"},{search:"a".repeat(201)},{search:"line\nbreak"}])await rejected(()=>page(options),"INVALID_FILTERS");
  }));
  it("reaches the last supported page at 5000 findings and rejects a silently truncated result set",async()=>transaction(async()=>{
    await db.query(`insert into findings(id,snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version)
      select ('00000000-0000-4000-8000-'||lpad((10000+i)::text,12,'0'))::uuid,$1,$2,'test','info','high','test',1,1,'test','test','js-ts-v11' from generate_series(138,5000) i`,[id(201),id(1001)]);
    await caller();const last=await page({offset:4950});expect(last.total).toBe(5000);expect(last.findings).toHaveLength(50);expect(last.hasMore).toBe(false);
    await db.exec("reset role");await db.query("insert into findings(snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version) values($1,$2,'test','info','high','test',1,1,'test','test','js-ts-v11')",[id(201),id(1001)]);
    await caller();await rejected(()=>page(),"FINDINGS_LIMIT");
  }));
});
