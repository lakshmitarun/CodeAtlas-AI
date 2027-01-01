import {beforeEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
vi.mock("../lib/supabase/server",()=>({createSupabaseServerClient:vi.fn()}));
vi.mock("../lib/github/source",async original=>({...await original<typeof import("../lib/github/source")>(),loadPinnedSource:vi.fn()}));
import {createSupabaseServerClient} from "../lib/supabase/server";
import {loadPinnedSource,SourceError} from "../lib/github/source";
import {GitHubError} from "../lib/github/client";
import {GET as source} from "../app/api/files/[id]/source/route";
import {GET as findings} from "../app/api/files/[id]/findings/route";

const id="00000000-0000-4000-8000-000000000001",snapshot="00000000-0000-4000-8000-000000000002";
const auth=vi.fn();
let records:Record<string,unknown>,rows:Record<string,unknown>[],failure:string|undefined;
const queries:{table:string;filters:[string,unknown][];range?:number[]}[]=[];
const from=vi.fn((table:string)=>{
  const record:{table:string;filters:[string,unknown][];range?:number[]}={table,filters:[]};queries.push(record);
  const query={select:()=>query,eq:(key:string,value:unknown)=>{record.filters.push([key,value]);return query;},order:()=>query,
    maybeSingle:async()=>({data:records[table]??null,error:failure===table?{message:"PRIVATE_DATABASE_DETAIL"}:null}),
    range:async(start:number,end:number)=>{record.range=[start,end];return {data:rows.slice(start,end+1),count:rows.length,error:failure===table?{message:"PRIVATE_DATABASE_DETAIL"}:null};}};
  return query;
});
const params=(value=id)=>({params:Promise.resolve({id:value})});
const request=(suffix="")=>new NextRequest(`http://localhost/api/files/${id}/source${suffix}`);
beforeEach(()=>{
  vi.clearAllMocks();queries.length=0;failure=undefined;
  records={repository_files:{id,snapshot_id:snapshot,path:"src/a.ts",content_hash:"b".repeat(64),size_bytes:13,line_count:2},snapshots:{id:snapshot,project_id:"project",commit_sha:"a".repeat(40),status:"succeeded"},projects:{id:"project",owner:"octocat",repo:"Hello-World",github_repo_id:123}};
  rows=Array.from({length:51},(_,index)=>({id:`00000000-0000-4000-8000-${String(index+10).padStart(12,"0")}`,rule_id:"security/raw-html",severity:"medium",confidence:"high",line_start:1,line_end:2,message:"Review",remediation:"Check input"}));
  auth.mockResolvedValue({data:{user:{id:"owner",is_anonymous:false}},error:null});
  vi.mocked(createSupabaseServerClient).mockResolvedValue({auth:{getUser:auth},from} as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  vi.mocked(loadPinnedSource).mockResolvedValue({redaction:{version:1,maskedValues:0},path:"src/a.ts",commitSha:"a".repeat(40),content:"first\n<script>alert(1)</script>"});
});
describe("owned analyzed file access",()=>{
  it.each([source,findings])("denies unsigned and anonymous sessions before file or network access",async handler=>{
    for(const user of [null,{id:"owner",is_anonymous:true}]){auth.mockResolvedValue({data:{user},error:null});expect((await handler(request(),params())).status).toBe(401);}
    expect(from).not.toHaveBeenCalled();expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it.each([source,findings])("validates IDs before database access",async handler=>{
    expect((await handler(request(),params("../../.env"))).status).toBe(404);expect(from).not.toHaveBeenCalled();
  });
  it.each(["repository_files","snapshots","projects"])("denies inaccessible %s records before fetching source",async table=>{
    records[table]=null;
    expect((await source(request(),params())).status).toBe(404);
    expect((await findings(request(),params())).status).toBe(404);
    expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it("derives every GitHub field from stored records, enforces ownership, and returns full verified text privately",async()=>{
    const response=await source(request("?path=../../.env&commit=evil&repo=other"),params());
    expect(response.status).toBe(200);
    expect(queries.find(query=>query.table==="snapshots")?.filters).toContainEqual(["id",snapshot]);
    expect(queries.find(query=>query.table==="projects")?.filters).toEqual([["id","project"],["user_id","owner"]]);
    expect(loadPinnedSource).toHaveBeenCalledWith({owner:"octocat",repo:"Hello-World",githubRepoId:123,commitSha:"a".repeat(40),path:"src/a.ts",contentHash:"b".repeat(64),sizeBytes:13,lineCount:2});
    expect((await response.json()).source).toMatchObject({fileId:id,snapshotId:snapshot,path:"src/a.ts",content:expect.stringContaining("<script>")});
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
  });
  it("blocks incomplete snapshots and hides all unexpected diagnostics",async()=>{
    records.snapshots={id:snapshot,project_id:"project",status:"running"};
    expect((await source(request(),params())).status).toBe(409);expect(loadPinnedSource).not.toHaveBeenCalled();
    records.snapshots={id:snapshot,project_id:"project",status:"succeeded"};failure="projects";
    expect(await (await findings(request(),params())).text()).not.toContain("PRIVATE_DATABASE_DETAIL");
  });
  it("never returns mismatched source and reports provider limits safely",async()=>{
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new SourceError("SOURCE_MISMATCH",409));
    const mismatch=await source(request(),params());expect(mismatch.status).toBe(409);expect((await mismatch.json()).source).toBeUndefined();
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new GitHubError("GITHUB_RATE_LIMIT",429,60));
    const limited=await source(request(),params());expect(limited.status).toBe(429);expect(limited.headers.get("Retry-After")).toBe("60");
    vi.mocked(loadPinnedSource).mockRejectedValueOnce(new Error("PRIVATE_PROVIDER_DETAIL"));
    expect(await (await source(request(),params())).text()).not.toContain("PRIVATE_PROVIDER_DETAIL");
  });
  it("pages all findings for exactly this file and snapshot without contacting GitHub",async()=>{
    const first=await (await findings(request(),params())).json();
    expect(first).toMatchObject({fileId:id,snapshotId:snapshot,total:51,offset:0,hasMore:true});expect(first.findings).toHaveLength(50);
    const last=await (await findings(request("?offset=50"),params())).json();
    expect(last).toMatchObject({total:51,offset:50,hasMore:false});expect(last.findings).toHaveLength(1);
    expect(queries.filter(query=>query.table==="findings").map(query=>query.filters)).toEqual([[["file_id",id],["snapshot_id",snapshot]],[["file_id",id],["snapshot_id",snapshot]]]);
    expect(loadPinnedSource).not.toHaveBeenCalled();
  });
  it.each(["-1","1","5000","1.5","invalid"])("rejects unsupported findings offset %s",async value=>{
    expect((await findings(request(`?offset=${value}`),params())).status).toBe(400);expect(from).not.toHaveBeenCalled();
  });
});
