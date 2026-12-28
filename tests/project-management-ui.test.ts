import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect,vi} from "vitest";
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()})}));
import {DeletionDialog,ProjectHistory} from "../app/projects/[id]/project-history";
import {RepositoryList} from "../app/dashboard/repository-list";
import {snapshotHistorySchema,snapshotCleanupSchema,type SnapshotHistoryRow} from "../lib/project-management";

const project={id:"00000000-0000-4000-8000-000000000001",owner:"octocat",repo:"Hello-World"};
const row:SnapshotHistoryRow={id:"00000000-0000-4000-8000-000000000002",commitSha:"a".repeat(40),analyzerVersion:"js-ts-v1",createdAt:"2026-01-01T00:00:00Z",status:"succeeded",files:39,activeJobId:null,isLatestCompleted:false,canDelete:true};
const dialog=(targets:SnapshotHistoryRow[]|null)=>renderToStaticMarkup(createElement(DeletionDialog,{repository:"octocat/Hello-World",targets,total:3,busy:false,error:"",onConfirm:()=>{},onCancel:()=>{}}));
describe("explicit cleanup confirmation",()=>{
  it("describes permanent repository deletion and keeps the submit disabled until the name is entered",()=>{
    const html=dialog(null);
    for(const text of ["Delete repository?","all 3 saved snapshots","Your GitHub repository will not be changed","This cannot be undone","octocat/Hello-World","Keep repository","Delete repository permanently","disabled=\"\""])expect(html).toContain(text);
    expect(html).toContain("aria-labelledby");expect(html).toContain("aria-describedby");expect(html).toContain('autoComplete="off"');
  });
  it("shows the exact selected scans and preserves the latest result in cleanup copy",()=>{
    const html=dialog([row]);expect(html).toContain("Delete 1 snapshot?");expect(html).toContain("js-ts-v1");expect(html).toContain("aaaaaaa");expect(html).toContain("newest completed result is kept");expect(html).toContain("frees one slot");expect(html).toContain("Keep snapshots");
  });
  it("exposes management for failed and unanalysed projects, with deletion unavailable until history loads",()=>{
    const html=renderToStaticMarkup(createElement(ProjectHistory,{project}));
    expect(html).toContain("Manage snapshots");expect(html).toContain("Loading snapshot history");expect(html).toContain("Delete repository");expect(html).toContain("does not reset hourly");
    const cards=renderToStaticMarkup(createElement(RepositoryList,{projects:[{...project,status:"failed",commit:null,files:0,frameworks:[],createdAt:row.createdAt}]}));
    expect(cards).toContain("view=history");expect(cards).toContain("Manage snapshots and deletion");
  });
  it("rejects unsafe eligibility flags, duplicated selection and incomplete pages",()=>{
    expect(snapshotCleanupSchema.safeParse({confirmation:"octocat/Hello-World",snapshotIds:[row.id,row.id]}).success).toBe(false);
    const base={projectId:project.id,total:1,offset:0,hasMore:false,latestCompletedId:row.id,snapshots:[{...row,isLatestCompleted:true}]};
    expect(snapshotHistorySchema.safeParse(base).success).toBe(false);
    expect(snapshotHistorySchema.safeParse({...base,snapshots:[{...row,isLatestCompleted:true,canDelete:false}]}).success).toBe(true);
  });
});
