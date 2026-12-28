import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FindingCard } from "../app/projects/[id]/finding-card";
import { RecognizedHtml } from "../app/projects/[id]/recognized-html";
const finding={id:"finding",ruleId:"security/dom-html",severity:"medium",confidence:"high",path:"src/page.ts",lineStart:3,lineEnd:5,message:"<img src=x onerror=alert(1)>",remediation:"Review the input."};
const sourceUrl=(path:string,line?:number,end?:number)=>`https://github.com/example/repo/blob/${"a".repeat(40)}/${path}#L${line}-L${end}`;
describe("finding investigation and verification",()=>{
  it("shows conditional impact, source range, fix steps, verification and contextual examples",()=>{
    const html=renderToStaticMarkup(createElement(FindingCard,{finding,sourceUrl}));
    for(const text of ["Potential issue · needs review","Source observation","Before you change the code","Why it matters","How to investigate and fix","How to verify a fix","When this may be intentional","Illustrative fix examples","not verified replacements","element.textContent = value;","#L3-L5"])expect(html).toContain(text);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("Code at the reported location"); // source fetch stays lazy
  });
  it("labels parser evidence separately and supports unknown older rules",()=>{
    const syntax=renderToStaticMarkup(createElement(FindingCard,{finding:{...finding,ruleId:"syntax/TS1005"},sourceUrl}));
    expect(syntax).toContain("Parser-reported syntax issue");
    expect(syntax).toContain("repository&#x27;s own");
    const unknown=renderToStaticMarkup(createElement(FindingCard,{finding:{...finding,ruleId:"future/rule"},sourceUrl}));
    expect(unknown).toContain("no specific guide");
    expect(unknown).toContain("How to verify a fix");
  });
  it("keeps recognized HTML separate from findings and links its exact evidence",()=>{
    const html=renderToStaticMarkup(createElement(RecognizedHtml,{items:[{path:"app/page.tsx",line_start:4,line_end:6,kind:"dompurify"},{path:"browser.ts",line_start:8,line_end:8,kind:"static-html"}],sourceUrl,fileUrl:()=>"/projects/example?view=files&snapshot=pinned&line=4&end=6"}));
    expect(html).toContain("HTML handling recognized");expect(html).toContain("DOMPurify call recognized");expect(html).toContain("Inert constant markup");expect(html).toContain("excluded from these HTML warnings");
    expect(html).toContain("snapshot=pinned&amp;line=4&amp;end=6");expect(html).not.toContain("severity-badge");
    expect(renderToStaticMarkup(createElement(RecognizedHtml,{items:[],sourceUrl}))).toBe("");
  });
});
