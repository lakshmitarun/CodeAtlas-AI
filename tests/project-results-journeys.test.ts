import {createElement,type ReactElement,type ReactNode} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
vi.mock("../lib/auth",()=>({requireUser:vi.fn()}));
vi.mock("next/navigation",()=>({notFound:()=>{throw new Error("not-found");}}));
vi.mock("../app/components/workspace-shell",()=>({WorkspaceShell:({children}:{children:ReactNode})=>children}));
vi.mock("../app/projects/[id]/project-workbench",()=>({ProjectWorkbench:({snapshot}:{snapshot:{id:string}})=>createElement("div",null,`Results for ${snapshot.id}`)}));
vi.mock("../app/projects/[id]/project-history",()=>({ProjectHistory:()=>null}));
vi.mock("../app/projects/[id]/reanalyze-button",()=>({ReanalyzeButton:({label}:{label:string})=>createElement("button",null,label)}));
import {requireUser} from "../lib/auth";
import Page from "../app/projects/[id]/page";
const projectId="00000000-0000-4000-8000-000000000001",oldId="00000000-0000-4000-8000-000000000002",newId="00000000-0000-4000-8000-000000000003";
const snapshot=(id:string,status:string)=>({id,status,commit_sha:"a".repeat(40),coverage:{eligible_files:3},created_at:"2026-01-01",analyzer_version:14});
const queries:{table:string;eq:ReturnType<typeof vi.fn>}[]=[];
let snapshots:unknown[],snapshotError:unknown=null;
beforeEach(()=>{
  queries.length=0;snapshots=[];snapshotError=null;
  const from=vi.fn((table:string)=>{
    const value=table==="projects"?{data:{id:projectId,owner:"test",repo:"test"},error:null}:table==="findings"?{count:0,error:null}:{data:snapshots.shift()??null,error:snapshotError};
    const query={select:vi.fn(),eq:vi.fn(),order:vi.fn(),limit:vi.fn(),maybeSingle:vi.fn().mockResolvedValue(value),then:(resolve:(value:unknown)=>void)=>Promise.resolve(value).then(resolve)};
    for(const method of [query.select,query.eq,query.order,query.limit])method.mockReturnValue(query);
    queries.push({table,eq:query.eq});return query;
  });
  vi.mocked(requireUser).mockResolvedValue({supabase:{from},user:{id:projectId,email:"test@example.invalid"}} as unknown as Awaited<ReturnType<typeof requireUser>>);
});
async function render(search:Record<string,string>={}){
  const params=Promise.resolve({id:projectId}),searchParams=Promise.resolve(search);
  const page=Page({params,searchParams});
  const child=page.props.children as ReactElement<{params:typeof params;searchParams:typeof searchParams},(props:{params:typeof params;searchParams:typeof searchParams})=>Promise<ReactNode>>;
  return renderToStaticMarkup(await child.type(child.props));
}
describe("completed results remain usable",()=>{
  it.each(["running","queued","failed","cancelled"])("opens the last completed scan when the latest is %s",async(status)=>{
    snapshots=[snapshot(newId,status),snapshot(oldId,"succeeded")];
    const html=await render();expect(html).toContain(`Results for ${oldId}`);expect(html).toContain(`A newer analysis is ${status}`);
    expect(queries[2].eq).toHaveBeenCalledWith("project_id",projectId);expect(queries[2].eq).toHaveBeenCalledWith("status","succeeded");
    expect(queries[3].eq).toHaveBeenCalledWith("snapshot_id",oldId);
  });
  it("never substitutes a different scan for an explicitly pinned snapshot",async()=>{
    snapshots=[snapshot(newId,"cancelled"),snapshot(oldId,"succeeded")];
    const html=await render({snapshot:newId});expect(html).toContain("This analysis was cancelled.");expect(html).toContain("Retry analysis");expect(html).not.toContain("Results for");
    expect(queries.filter(query=>query.table==="snapshots")).toHaveLength(1);expect(queries[1].eq).toHaveBeenCalledWith("id",newId);
  });
  it("keeps active scans distinct from retryable unsuccessful scans",async()=>{
    snapshots=[snapshot(newId,"running")];const html=await render();expect(html).toContain("Your map is on its way.");expect(html).not.toContain("Retry analysis");
  });
  it("fails safely if the snapshot query fails",async()=>{
    snapshotError={message:"private diagnostic"};const html=await render();expect(html).toContain("The analysis could not be loaded");expect(html).not.toContain("private diagnostic");
  });
});
