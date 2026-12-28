import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it,vi} from "vitest";
const query=vi.hoisted(()=>({value:"view=files"}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(query.value)}));
import {codePage,fileConnections,fileHref,textMatches,fileFindingsSchema} from "../lib/file-explorer";
import {FileCodeLines} from "../app/projects/[id]/file-code-viewer";
import {FileExplorer} from "../app/projects/[id]/file-explorer";
import type {GraphData} from "../lib/graph";
const graph:GraphData={snapshotId:"00000000-0000-4000-8000-000000000010",commitSha:"a".repeat(40),analyzerVersion:"js-ts-v7",files:[{id:"00000000-0000-4000-8000-000000000001",path:"app/a.ts",language:"typescript",lineCount:450,sizeBytes:4500},{id:"00000000-0000-4000-8000-000000000002",path:"app/b.ts",language:"typescript",lineCount:1,sizeBytes:10}],edges:[{id:"edge",source:"00000000-0000-4000-8000-000000000001",target:"00000000-0000-4000-8000-000000000002",kind:"import",confidence:"high",evidencePath:"app/a.ts",evidenceLine:7}]};
describe("full-file reading and navigation",()=>{
  it("allows every line to be read in bounded pages including CRLF and the last line",()=>{
    const content=Array.from({length:450},(_,index)=>`line ${index+1}`).join("\r\n");
    const pages=[codePage(content,1),codePage(content,201),codePage(content,450)];
    expect(pages.map(page=>[page.start,page.end])).toEqual([[1,200],[201,400],[401,450]]);
    expect(pages.flatMap(page=>page.lines).map(line=>line.text)).toHaveLength(450);
    expect(pages[2].lines.at(-1)).toMatchObject({number:450,text:"line 450",highlighted:true});
    expect(codePage("",1).lines[0].text).toBe("");
    for(const line of [0,451,1.5,NaN])expect(()=>codePage(content,line)).toThrow("INVALID_LINE");
    expect(codePage(content,190,220).clipped).toBe(true);
  });
  it("distinguishes imports from imported-by relationships and preserves import evidence",()=>{
    expect(fileConnections(graph,graph.files[0]).imports[0]).toMatchObject({file:{path:"app/b.ts"},edge:{evidenceLine:7}});
    expect(fileConnections(graph,graph.files[0]).importedBy).toEqual([]);
    expect(fileConnections(graph,graph.files[1]).importedBy[0].file.path).toBe("app/a.ts");
  });
  it("pins deep links to snapshot, file and exact range and searches the complete file literally",()=>{
    const url=new URL(fileHref("project",graph.snapshotId,graph.files[0].id,210,215),"http://localhost");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({view:"files",snapshot:graph.snapshotId,file:graph.files[0].id,line:"210",end:"215"});
    expect(textMatches("one\nneedle\r\nNEEDLE\rlast","Needle")).toEqual([2,3]);expect(textMatches(".*\nabc",".*")).toEqual([1]);
    expect(textMatches("abc","")).toEqual([]);
  });
  it("renders source as escaped text and draws at most 200 lines",()=>{
    const page=codePage('<script>alert("unsafe")</script>\n'+"line\n".repeat(450),1,2);
    const html=renderToStaticMarkup(createElement(FileCodeLines,{lines:page.lines,focusLine:1}));
    expect(html).not.toContain("<script>");expect(html).toContain("&lt;script&gt;");
    expect(html.match(/class="source-code-line /g)).toHaveLength(200);expect(html.match(/is-reported/g)).toHaveLength(2);
  });
  it("exposes file choices and an explicit empty selection, then source and related sections",()=>{
    query.value="view=files";
    let html=renderToStaticMarkup(createElement(FileExplorer,{graph,projectId:"project",sourceUrl:()=>"https://github.com/example"}));
    expect(html).toContain("Choose a file to read its code");expect(html).toContain("app/a.ts");
    query.value=`view=files&file=${graph.files[0].id}&line=210`;
    html=renderToStaticMarkup(createElement(FileExplorer,{graph,projectId:"project",sourceUrl:()=>"https://github.com/example"}));
    expect(html).toContain("Loading and verifying");expect(html).toContain("Findings in this file");expect(html).toContain("Imported by (0)");expect(html).toContain("Imports (1)");
    expect(html).toContain("View import at line 7");
  });
  it("rejects incomplete findings pages rather than silently implying no more issues",()=>{
    expect(fileFindingsSchema.safeParse({fileId:graph.files[0].id,snapshotId:graph.snapshotId,commitSha:graph.commitSha,findings:[],total:5,offset:0,hasMore:false}).success).toBe(false);
  });
  it("lets users browse selected files without mounting the code reader or findings requests",()=>{
    query.value=`view=files&file=${graph.files[0].id}&line=210&code=hide`;
    const html=renderToStaticMarkup(createElement(FileExplorer,{graph,projectId:"project",sourceUrl:()=>"https://github.com/example"}));
    expect(html).toContain("Show code");expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("app/a.ts");expect(html).toContain("app/b.ts");
    expect(html).not.toContain("Loading and verifying");expect(html).not.toContain("Findings in this file");
    expect(html).not.toContain('id="file-explorer-reader"');
    query.value=`view=files&file=${graph.files[0].id}&line=210`;
    const opened=renderToStaticMarkup(createElement(FileExplorer,{graph,projectId:"project",sourceUrl:()=>"https://github.com/example"}));
    expect(opened).toContain("Hide code");expect(opened).toContain('aria-expanded="true"');
    expect(opened).toContain("Loading and verifying");
  });
});
