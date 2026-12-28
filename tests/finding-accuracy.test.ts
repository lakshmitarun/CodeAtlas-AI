import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { analyzeIsolated } from "../worker/sandbox";
import { resultSchema } from "../worker/contracts";

const page = (expression: string) => `export const Page=()=> <div dangerouslySetInnerHTML={${expression}}/>;`;
const raw = (expression: string) => page(`{__html:${expression}}`);
const scan = (content: string, extra: {path:string;content:string}[] = []) => resultSchema.parse(analyze([{ path: "app/page.tsx", content }, ...extra]));
const htmlWarnings = (result: ReturnType<typeof scan>) => result.findings.filter(finding => ["security/raw-html", "security/dom-html"].includes(finding.rule_id));
const purified = 'import DOMPurify from "dompurify";\n' + raw("DOMPurify.sanitize(input)");

describe("safe HTML recognition and retained review candidates", () => {
  it.each([
    raw('""'), raw('"<p><strong>Hello</strong></p>"'), raw('`<p>Hello</p>`'),
    'const text="<p>Fixed text</p>";const markup={__html:text};'+page("markup"),
    'const start="<p>",end="</p>";'+raw('start+"Fixed text"+end'),
  ])("records inert constant markup without warning: %s", content => {
    const result=scan(content);expect(htmlWarnings(result)).toEqual([]);
    expect(result.coverage.recognized_html).toMatchObject([{path:"app/page.tsx",kind:"static-html"}]);
  });
  it.each([
    purified,
    'import DOMPurify from "isomorphic-dompurify";'+raw("DOMPurify.sanitize(input)"),
    'const P=require("dompurify");'+raw("P.sanitize(input)"),
    'import P from "dompurify";const alias=P;const cleaned=alias.sanitize(input);'+raw("cleaned"),
    'import P from "dompurify";'+raw('P["sanitize"](input,{USE_PROFILES:{html:true}})'),
  ])("recognizes supported sanitizer bindings/options: %s", content => {
    const result=scan(content);expect(htmlWarnings(result)).toEqual([]);
    expect(result.coverage.recognized_html).toMatchObject([{kind:"dompurify"}]);
  });
  it.each([
    raw("input"), raw('"<img src=x onerror=run()>"'), raw('"<script>run()</script>"'),
    'const value="<p>hello</p>";'+raw("{...props,__html:value}.html"),
    'import P from "dompurify";'+raw("P.sanitize(input)+untrusted"),
    'import P from "dompurify";'+raw("P.sanitize(input).replace(find,replacement)"),
    'import P from "dompurify";'+raw("P.sanitize(input,options)"),
    'import P from "dompurify";'+raw("P.sanitize(input,{ADD_ATTR:allowed})"),
    'import P from "dompurify";'+raw("P.sanitize(...args)"),
    'const DOMPurify={sanitize:custom};'+raw("DOMPurify.sanitize(input)"),
    'import P from "./sanitizer";'+raw("P.sanitize(input)"),
    'import P from "dompurify";export const Page=(P)=> <div dangerouslySetInnerHTML={{__html:P.sanitize(input)}}/>;',
    'import P from "dompurify";'+raw("P.sanitize(input)").replace("<div", "<script").replace("/>", "type=\"application/ld+json\"/>"),
    'import P from "dompurify";'+raw("P.sanitize(input)").replace("<div", "<CustomComponent"),
    'const html="<p>ok</p>";'+raw("html").replace("{__html:html}","{__html:html,...overrides}"),
  ])("keeps uncertain/active HTML flagged: %s", content => {
    expect(htmlWarnings(scan(content))).toHaveLength(1);
  });
  it.each([
    'P.setConfig(config);', 'P.addHook("afterSanitizeAttributes",hook);', 'P.sanitize=custom;',
    'change(P);', 'change({purifier:P});', 'const holder={purifier:P};',
    'const alias=P;alias.sanitize=custom;', 'globalThis.purifier=P;', 'export const purifier=P;',
  ])("does not trust a modified or escaped sanitizer: %s", change => {
    const result=scan('import P from "dompurify";'+change+raw("P.sanitize(input)"));
    expect(htmlWarnings(result)).toHaveLength(1);expect(result.coverage.recognized_html).toEqual([]);
  });
  it("separates unimported test configuration from reachable sanitizer changes", () => {
    const patch={path:"configure.ts",content:'import P from "dompurify";P.addHook("afterSanitizeAttributes",custom);'};
    expect(htmlWarnings(scan(purified,[patch]))).toEqual([]);
    expect(htmlWarnings(scan('import "../configure";'+purified,[patch]))).toHaveLength(1);
    const cjs={path:"test-config.js",content:'const P=require("dompurify");P.setConfig(options);module.exports={};'};
    expect(htmlWarnings(scan(purified,[cjs]))).toEqual([]);
  });
  it("does not confuse a configured local import alias with the external sanitizer", () => {
    const result=scan(purified,[{path:"tsconfig.json",content:'{"compilerOptions":{"baseUrl":".","paths":{"dompurify":["./fake.ts"]}}}'},{path:"fake.ts",content:'export default {sanitize:custom};'}]);
    expect(htmlWarnings(result)).toHaveLength(1);
  });
  it("records exact lines without copying content and rejects invalid recognition evidence", () => {
    const result=scan('import P from "dompurify";\nexport const Page=()=> <div\n dangerouslySetInnerHTML={{__html:P.sanitize("PRIVATE_MARKER")}}/>;');
    expect(result.coverage.recognized_html).toMatchObject([{path:"app/page.tsx",line_start:3,line_end:3,kind:"dompurify"}]);
    expect(JSON.stringify(result.coverage.recognized_html)).not.toContain("PRIVATE_MARKER");
    result.coverage.recognized_html![0].line_end=999;
    expect(resultSchema.safeParse(result).success).toBe(false);
  });
  it("retains review candidates when parsing is uncertain", () => {
    expect(htmlWarnings(scan(purified+'\nconst broken=;'))).toHaveLength(1);
  });
});

describe("DOM and global API accuracy", () => {
  it.each([
    'document.body.innerHTML="";',
    'document.body.innerHTML="<p>Fixed text</p>";',
    'const node=document.createElement("div");node.innerHTML="<b>hello</b>";',
    'import P from "dompurify";document.querySelector("main").innerHTML=P.sanitize(input);',
    'import P from "dompurify";document.body.insertAdjacentHTML("beforeend",P.sanitize(input));',
  ])("recognizes HTML handling in a supported DOM context: %s", content => {
    const result=scan(content);expect(htmlWarnings(result)).toEqual([]);expect(result.coverage.recognized_html).toHaveLength(1);
  });
  it.each([
    'document.body.innerHTML+=input;',
    'document.body.innerHTML+="<p>Fixed text</p>";',
    'import P from "dompurify";document.createElement("script").innerHTML=P.sanitize(input);',
    'import P from "dompurify";document.getElementById("unknown-context").innerHTML=P.sanitize(input);',
    'document.body.innerHTML="<a href=javascript:run()>go</a>";',
  ])("does not manufacture a safe DOM context or safe append: %s", content => {
    expect(htmlWarnings(scan(content))).toHaveLength(1);
  });
  it.each(['eval();','eval(42);','eval(null);','eval(true);','eval(undefined);','eval("");','new Function();','new Function;','Function(" ");'])('does not warn about a definitely non-code/empty operand: %s', content => {
    expect(scan(content).findings).toEqual([]);
  });
  it.each(['eval(input);','eval("run()");','new Function(body);','setTimeout("run()",1);'])('still detects code compilation/evaluation patterns: %s', content => {
    expect(scan(content).findings).toHaveLength(1);
  });
  it("does not let unrelated test modules hide a real global API finding", () => {
    const mock={path:"test-mock.ts",content:'export {};globalThis.eval=custom;'};
    expect(scan('export {};eval(input);',[mock]).findings.map(finding=>finding.rule_id)).toEqual(["security/dynamic-eval"]);
    expect(scan('import "../test-mock";eval(input);',[mock]).findings).toEqual([]);
  });
  it("runs recognition and retained unsafe warnings in the restricted parser", async () => {
    const result=await analyzeIsolated([{path:"safe.tsx",content:purified},{path:"unsafe.tsx",content:raw("input")}],0,"process",AbortSignal.timeout(15000));
    expect(result.coverage.recognized_html).toMatchObject([{path:"safe.tsx",kind:"dompurify"}]);
    expect(result.findings).toMatchObject([{path:"unsafe.tsx",rule_id:"security/raw-html"}]);
  });
});
