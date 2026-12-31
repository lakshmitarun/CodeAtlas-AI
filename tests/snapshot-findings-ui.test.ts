import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect} from "vitest";
import {findingQuerySchema,findingQueryParams,findingsHref,parseFindingQuery,snapshotFindingsPageSchema,type SnapshotFindingsPage} from "../lib/snapshot-findings";
import {FindingsPagination,FindingsPageContents} from "../app/projects/[id]/findings-explorer";

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const defaults=findingQuerySchema.parse({});
const sourceUrl=(path:string,line?:number)=>`https://example.com/source/${path}#L${line}`;
const empty=(unfilteredTotal=0):SnapshotFindingsPage=>({snapshotId:id(1),commitSha:"a".repeat(40),findings:[],total:0,unfilteredTotal,offset:0,pageSize:50,hasMore:false,filters:{search:"",severity:"all",confidence:"all",sort:"severity"}});
describe("complete findings browsing",()=>{
  it("preserves the snapshot and all filters in shareable page links",()=>{
    const query={search:"src/a.ts %_",severity:"high" as const,confidence:"medium" as const,sort:"rule" as const,page:2};
    const html=renderToStaticMarkup(createElement(FindingsPagination,{projectId:id(2),snapshotId:id(1),query,total:137}));
    expect(html).toContain("Page 2 of 3");expect(html).toContain("snapshot=");expect(html).toContain("severity=high");expect(html).toContain("confidence=medium");expect(html).toContain("sort=rule");expect(html).toContain("page=3");expect(html).toContain("src%2Fa.ts+%25_");
    expect(html).toContain('class="button secondary small-button"');
    const href=findingsHref(id(2),id(1),query);expect(parseFindingQuery(new URL(href,"http://localhost").searchParams)).toMatchObject({success:true,data:query});
  });
  it("distinguishes no findings, no filter matches and an out-of-range page",()=>{
    const render=(data:SnapshotFindingsPage,query=defaults)=>renderToStaticMarkup(createElement(FindingsPageContents,{data,projectId:id(2),query,sourceUrl}));
    expect(render(empty())).toContain("No findings from these checks");
    const noMatches=render(empty(137));expect(noMatches).toContain("No matching findings");expect(noMatches).toContain("137 total in this snapshot");expect(noMatches).toContain("Reset filters");
    const beyond=render({...empty(137),total:137,offset:4950},{...defaults,page:100});expect(beyond).toContain("This page is beyond the results");expect(beyond).toContain("Go to first page");
  });
  it("links returned findings directly to exact pinned source without needing a graph",()=>{
    const data={...empty(1),total:1,findings:[{id:id(3),fileId:id(4),path:"src/a.ts",ruleId:"security/raw-html",severity:"medium" as const,confidence:"high" as const,category:"security",lineStart:120,lineEnd:125,message:"<img onerror=bad()>",remediation:"Review"}]};
    const html=renderToStaticMarkup(createElement(FindingsPageContents,{data,projectId:id(2),query:defaults,sourceUrl}));
    expect(html).toContain("Showing 1–1 of 1 matching findings");expect(html).toContain(`snapshot=${id(1)}`);expect(html).toContain(`file=${id(4)}`);expect(html).toContain("line=120");expect(html).toContain("end=125");expect(html).not.toContain("<img onerror");
  });
  it("rejects malformed pages rather than silently accepting partial findings",()=>{
    expect(snapshotFindingsPageSchema.safeParse({...empty(137),total:137}).success).toBe(false);
    expect(snapshotFindingsPageSchema.safeParse({...empty(0),total:1}).success).toBe(false);
    expect(parseFindingQuery(new URLSearchParams("page=101")).success).toBe(false);
    expect(findingQueryParams(defaults).toString()).toBe("");
  });
});
