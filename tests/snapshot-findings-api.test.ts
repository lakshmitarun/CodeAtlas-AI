import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
vi.mock("server-only",()=>({}));
vi.mock("../lib/supabase/server",()=>({createSupabaseServerClient:vi.fn()}));
import {createSupabaseServerClient} from "../lib/supabase/server";
import {GET} from "../app/api/snapshots/[id]/findings/route";

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const getUser=vi.fn(),rpc=vi.fn(),context={params:Promise.resolve({id:id(1)})};
const row=(n:number)=>({id:id(100+n),fileId:id(2),path:"src/a.ts",ruleId:"security/example",severity:"high",confidence:"high",category:"security",lineStart:n,lineEnd:n,message:"Potential pattern",remediation:"Review"});
const result=()=>({snapshotId:id(1),commitSha:"a".repeat(40),findings:Array.from({length:50},(_,index)=>row(index+1)),total:137,unfilteredTotal:137,offset:0,pageSize:50,hasMore:true,filters:{search:"",severity:"all",confidence:"all",sort:"severity"}});
const request=(query="")=>new NextRequest(`http://localhost/api/snapshots/${id(1)}/findings${query?`?${query}`:""}`);
beforeEach(()=>{
  vi.clearAllMocks();getUser.mockResolvedValue({data:{user:{id:id(3),is_anonymous:false}},error:null});
  vi.mocked(createSupabaseServerClient).mockResolvedValue({auth:{getUser},rpc} as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
  rpc.mockResolvedValue({data:result(),error:null});
});
describe("snapshot-wide findings API",()=>{
  it("requires authenticated non-anonymous access before reading results",async()=>{
    for(const user of [null,{id:id(3),is_anonymous:true}]){getUser.mockResolvedValue({data:{user},error:null});expect((await GET(request(),context)).status).toBe(401);}
    expect(rpc).not.toHaveBeenCalled();
  });
  it("passes validated filters as RPC parameters and returns private 50-row pages",async()=>{
    const response=await GET(request(),context);expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("snapshot_findings_page",{p_snapshot:id(1),p_search:"",p_severity:"all",p_confidence:"all",p_sort:"severity",p_offset:0});
    expect((await response.json()).page.findings).toHaveLength(50);
    rpc.mockResolvedValue({data:{...result(),offset:50,filters:{search:"src/a",severity:"high",confidence:"high",sort:"file"}},error:null});
    expect((await GET(request("q=src%2Fa&severity=high&confidence=high&sort=file&page=2"),context)).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("snapshot_findings_page",{p_snapshot:id(1),p_search:"src/a",p_severity:"high",p_confidence:"high",p_sort:"file",p_offset:50});
  });
  it.each(["page=0","page=101","page=-1","page=2.5","page=Infinity","page=1&page=2","severity=urgent","confidence=critical","sort=id.desc","q=a&q=b",`q=${"a".repeat(201)}`,"q=line%0Abreak"])("rejects invalid filter query %s",async query=>{
    expect((await GET(request(query),context)).status).toBe(400);expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects malformed identifiers and treats punctuation as parameter data",async()=>{
    expect((await GET(request(),{params:Promise.resolve({id:"bad"})})).status).toBe(404);expect(rpc).not.toHaveBeenCalled();
    const search="x%,_ [a]' OR true --";rpc.mockResolvedValue({data:{...result(),findings:[],total:0,hasMore:false,filters:{...result().filters,search}},error:null});
    const response=await GET(request(new URLSearchParams({q:search}).toString()),context);expect(response.status).toBe(200);expect(rpc.mock.calls[0][1].p_search).toBe(search);
  });
  it("fails closed on incomplete pages, foreign identities, wrong filters and duplicate findings",async()=>{
    for(const value of [{...result(),findings:[row(1)]},{...result(),snapshotId:id(9)},{...result(),offset:50},{...result(),filters:{...result().filters,severity:"high"}},{...result(),findings:Array.from({length:50},()=>row(1))}]){
      rpc.mockResolvedValue({data:value,error:null});expect((await GET(request(),context)).status).toBe(503);
    }
  });
  it.each([["NOT_FOUND",404],["ANALYSIS_NOT_COMPLETE",409],["UNAUTHENTICATED",401],["INVALID_FILTERS",400]] as const)("maps owner-scoped RPC error %s",async(code,status)=>{
    rpc.mockResolvedValue({data:null,error:{message:code}});const response=await GET(request(),context);expect(response.status).toBe(status);expect((await response.json()).error.code).toBe(code);
  });
  it("reports missing migration and hides private errors",async()=>{
    rpc.mockResolvedValue({data:null,error:{code:"PGRST202",message:"private schema"}});expect((await (await GET(request(),context)).json()).error.code).toBe("FINDINGS_SETUP_REQUIRED");
    rpc.mockRejectedValue(new Error("private token or database error"));const response=await GET(request(),context);expect(response.status).toBe(503);expect(await response.text()).not.toContain("private");
  });
});
