import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
vi.mock("../lib/supabase/server",()=>({createSupabaseServerClient:vi.fn()}));
import {createSupabaseServerClient} from "../lib/supabase/server";
import {DELETE as removeProject} from "../app/api/projects/[id]/route";
import {GET as history,DELETE as cleanup} from "../app/api/projects/[id]/snapshots/route";

const id="00000000-0000-4000-8000-000000000001",snapshot="00000000-0000-4000-8000-000000000002";
const getUser=vi.fn(),rpc=vi.fn();
const context={params:Promise.resolve({id})};
const page={projectId:id,total:1,offset:0,hasMore:false,latestCompletedId:snapshot,snapshots:[{id:snapshot,commitSha:"a".repeat(40),analyzerVersion:"js-ts-v11",status:"succeeded",createdAt:"2026-01-01T00:00:00Z",files:39,activeJobId:null,isLatestCompleted:true,canDelete:false}]};
function request(kind:"project"|"snapshots",body:unknown={confirmation:"octocat/Hello-World",...(kind==="snapshots"?{snapshotIds:[snapshot]}:{})},headers:Record<string,string>={}){
  return new NextRequest(`http://localhost/api/projects/${id}${kind==="snapshots"?"/snapshots":""}`,{method:"DELETE",headers:{"content-type":"application/json",origin:"http://localhost",...headers},body:JSON.stringify(body)});
}
beforeEach(()=>{
  vi.clearAllMocks();getUser.mockResolvedValue({data:{user:{id,is_anonymous:false}},error:null});
  vi.mocked(createSupabaseServerClient).mockResolvedValue({auth:{getUser},rpc} as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  rpc.mockImplementation(async(name:string)=>({error:null,data:name==="project_snapshot_history"?page:name==="delete_project_snapshots"?{projectId:id,deletedCount:1,remainingCount:2}:{projectId:id,deleted:true,deletedSnapshots:3}}));
});
describe("repository management HTTP authorization and validation",()=>{
  it("requires a verified non-anonymous user for reads and mutations",async()=>{
    for(const user of [null,{id,is_anonymous:true}]){
      getUser.mockResolvedValue({data:{user},error:null});
      expect((await history(new NextRequest(`http://localhost/api/projects/${id}/snapshots`),context)).status).toBe(401);
      expect((await cleanup(request("snapshots"),context)).status).toBe(401);expect((await removeProject(request("project"),context)).status).toBe(401);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects cross-origin and cross-site requests before authentication or RPCs",async()=>{
    const blockedHeaders:Record<string,string>[]=[{origin:"https://attacker.example"},{"sec-fetch-site":"cross-site"}];
    for(const headers of blockedHeaders){
      expect((await removeProject(request("project",undefined,headers),context)).status).toBe(403);
      expect((await cleanup(request("snapshots",undefined,headers),context)).status).toBe(403);
    }
    expect(createSupabaseServerClient).not.toHaveBeenCalled();expect(rpc).not.toHaveBeenCalled();
  });
  it("passes only validated explicit confirmations and selections to owner-scoped RPCs",async()=>{
    expect((await removeProject(request("project"),context)).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("delete_repository_project",{p_project:id,p_confirmation:"octocat/Hello-World"});
    const response=await cleanup(request("snapshots"),context);
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc).toHaveBeenLastCalledWith("delete_project_snapshots",{p_project:id,p_snapshots:[snapshot],p_confirmation:"octocat/Hello-World"});
  });
  it("bounds bodies and rejects missing confirmation, duplicate IDs and broad or foreign-shaped input",async()=>{
    for(const body of [{},{confirmation:"yes",all:true},{confirmation:"octocat/Hello-World",snapshotIds:[]},{confirmation:"octocat/Hello-World",snapshotIds:[snapshot,snapshot]},{confirmation:"octocat/Hello-World",snapshotIds:["bad"]}])expect((await cleanup(request("snapshots",body),context)).status).toBe(400);
    expect((await removeProject(request("project",{confirmation:"yes",userId:id}),context)).status).toBe(400);
    expect((await removeProject(request("project",{confirmation:"x".repeat(5000)}),context)).status).toBe(413);
    expect((await removeProject(request("project"),{params:Promise.resolve({id:"bad"})})).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns a complete private history page without worker internals",async()=>{
    const response=await history(new NextRequest(`http://localhost/api/projects/${id}/snapshots?offset=0`),context);
    expect(response.status).toBe(200);expect((await response.json()).history).toEqual(page);
    expect(rpc).toHaveBeenCalledWith("project_snapshot_history",{p_project:id,p_offset:0});
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it.each(["-1","1","50x","10050","Infinity"])("rejects invalid page offset %s",async offset=>{
    expect((await history(new NextRequest(`http://localhost/api/projects/${id}/snapshots?offset=${offset}`),context)).status).toBe(400);expect(rpc).not.toHaveBeenCalled();
  });
  it("fails closed on incomplete, mismatched or unsafe database responses",async()=>{
    rpc.mockResolvedValue({data:{...page,snapshots:[]},error:null});expect((await history(new NextRequest(`http://localhost/api/projects/${id}/snapshots`),context)).status).toBe(503);
    rpc.mockResolvedValue({data:{...page,projectId:snapshot},error:null});expect((await history(new NextRequest(`http://localhost/api/projects/${id}/snapshots`),context)).status).toBe(503);
    rpc.mockResolvedValue({data:{projectId:id,deletedCount:2,remainingCount:1},error:null});expect((await cleanup(request("snapshots"),context)).status).toBe(503);
    rpc.mockResolvedValue({data:{projectId:snapshot,deleted:true,deletedSnapshots:1},error:null});expect((await removeProject(request("project"),context)).status).toBe(503);
  });
  it.each([["NOT_FOUND",404],["CONFIRMATION_REQUIRED",400],["SNAPSHOT_BUSY",409],["LATEST_SNAPSHOT_PROTECTED",409]] as const)("maps %s without leaking database diagnostics",async(code,status)=>{
    rpc.mockResolvedValue({data:null,error:{message:code}});const response=await cleanup(request("snapshots"),context);expect(response.status).toBe(status);expect((await response.json()).error.code).toBe(code);
  });
  it("reports a missing migration and hides unexpected failures",async()=>{
    rpc.mockResolvedValue({data:null,error:{code:"PGRST202",message:"private schema details"}});const missing=await removeProject(request("project"),context);expect(missing.status).toBe(503);expect((await missing.json()).error.code).toBe("MANAGEMENT_SETUP_REQUIRED");
    rpc.mockRejectedValue(new Error("private connection secret"));const response=await cleanup(request("snapshots"),context);expect(response.status).toBe(503);expect(await response.text()).not.toContain("private");
  });
});
