import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";
import { findingGuide, findingAssessment } from "../lib/finding-guidance";

const scan = (content:string,path="src/check.ts") => resultSchema.parse(analyze([{path,content}]));
const rules = (content:string) => scan(content).findings.map(finding=>finding.rule_id);
describe("actionable security pattern checks",()=>{
  it.each(['eval(value);','globalThis.eval(value);','window["eval"](value);','(eval)(value);'])('recognizes global evaluation: %s',content=>{
    expect(rules(content)).toEqual(["security/dynamic-eval"]);
  });
  it.each(['new Function("value",body);','Function(body);','globalThis.Function(body);'])('recognizes global code compilation: %s',content=>{
    expect(rules(content)).toEqual(["security/function-constructor"]);
  });
  it.each([
    'function run(eval,Function){eval(input);new Function(input);}',
    'const eval=custom;eval(input);',
    'class Function{};new Function(input);',
    'const window=custom;window.eval(input);',
    'const object={eval(){}};object.eval(input);',
    'import {Function} from "./custom";Function(input);',
    'window.eval=custom;window.eval(input);',
  ])('does not label shadowed or unrelated names as global APIs',content=>{
    expect(rules(content)).toEqual([]);
  });
  it.each([
    'document.body.innerHTML = value;',
    'document.querySelector("main").outerHTML = value;',
    'const element=document.getElementById("main");const alias=element;alias["innerHTML"] += value;',
    'const element=document.createElement("div");element.insertAdjacentHTML("beforeend",value);',
  ])('recognizes insertion on a traced DOM element',content=>{
    expect(rules(content)).toEqual(["security/dom-html"]);
  });
  it.each([
    'const element={};element.innerHTML=value;',
    'function run(document){document.body.innerHTML=value;}',
    'const document=custom;document.querySelector("main").innerHTML=value;',
    'let element=document.querySelector("main");element=custom;element.innerHTML=value;',
    'const element=document.querySelector("main");element.textContent=value;',
    'const node=custom();node.insertAdjacentHTML("beforeend",value);',
  ])('does not infer DOM insertion on lookalikes or plain text',content=>{
    expect(rules(content)).toEqual([]);
  });
  it.each(['setTimeout("refresh()",100);','globalThis.setInterval(`refresh(${input})`,100);'])('recognizes string timer input',content=>{
    expect(rules(content)).toEqual(["security/string-timer"]);
  });
  it.each(['setTimeout(()=>refresh(input),100);','setTimeout(callback,100);','function run(setTimeout){setTimeout("custom",100);}','object.setInterval("custom",100);'])('leaves callbacks and shadowed timers unflagged',content=>{
    expect(rules(content)).toEqual([]);
  });
  it('records exact operation lines without copying input literals',()=>{
    const result=scan('const element=document.querySelector("main");\nelement\n .innerHTML =\n "<img onerror=PRIVATE_MARKER>";');
    expect(result.findings[0]).toMatchObject({path:"src/check.ts",line_start:3,line_end:4,confidence:"high",severity:"medium"});
    expect(JSON.stringify(result.findings)).not.toContain("PRIVATE_MARKER");
  });
  it('handles JavaScript implicit property bindings without mistaking real declarations for globals',()=>{
    expect(scan('document.body.innerHTML=value;',"browser.js").findings.map(item=>item.rule_id)).toEqual(["security/dom-html"]);
    expect(scan('const document=custom;document.body.innerHTML=value;',"browser.js").findings).toEqual([]);
    expect(scan('document=custom;document.body.innerHTML=value;',"browser.js").findings).toEqual([]);
    expect(scan('unrelated=input;document.body.innerHTML=value;eval(input);',"browser.js").findings.map(item=>item.rule_id)).toEqual(["security/dom-html","security/dynamic-eval"]);
  });
  it('records the checks that actually ran and supplies specific guidance for each',()=>{
    const result=scan('export {};');
    expect(result.coverage.checks).toHaveLength(8);
    for(const rule of result.coverage.checks!){
      const guide=findingGuide(rule==="syntax/parser"?"syntax/TS1005":rule);
      expect(guide.whyItMatters.length).toBeGreaterThan(30);
      expect(guide.confirm.length).toBeGreaterThan(30);
      expect(guide.steps.length).toBeGreaterThan(1);
      expect(guide.verify.length).toBeGreaterThan(1);
      expect(guide.reviewContext.length).toBeGreaterThan(30);
    }
    expect(findingAssessment("syntax/TS1005")).toContain("Parser-reported");
    expect(findingAssessment("security/dom-html")).toContain("needs review");
    expect(findingGuide("syntax/TS1005").verify.join(" ")).toContain("repository");
  });
  it('shows a JSON-LD example that the parser recognizes as escaped',()=>{
    const example=findingGuide("security/raw-html").examples!.find(example=>example.title.includes("JSON-LD"))!;
    const result=scan(`export const Page=()=>(${example.code});`,"app/page.tsx");
    expect(result.findings).toEqual([]);
    expect(result.coverage.escaped_json_ld).toHaveLength(1);
  });
  it('shows an HTML sanitizer example that the current check recognizes',()=>{
    const example=findingGuide("security/raw-html").examples!.find(example=>example.title==="Sanitize required HTML")!;
    const result=scan(example.code,"app/page.tsx");
    expect(result.findings).toEqual([]);expect(result.coverage.recognized_html).toMatchObject([{kind:"dompurify"}]);
  });
  it('bounds findings instead of publishing silent truncation',()=>{
    expect(()=>scan('eval(input);\n'.repeat(5001))).toThrow("RESULT_LIMIT");
  });
  it('runs the new checks in the restricted parser without executing source',async()=>{
    const result=await analyzeIsolated([{path:"browser.js",content:'throw new Error("never execute");document.body.innerHTML=input;setTimeout("refresh()",10);Function(body);'}],0,"process",AbortSignal.timeout(15000));
    expect(result.findings.map(finding=>finding.rule_id)).toEqual(["security/dom-html","security/string-timer","security/function-constructor"]);
  });
});
