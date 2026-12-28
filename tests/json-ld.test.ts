import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";

const escaped = String.raw`JSON.stringify(data).replace(/</g, "\\u003c")`;
const script = (expression = escaped, attributes = 'type="application/ld+json"', tag = "script") =>
  `export default function Page(){return <${tag} ${attributes} dangerouslySetInnerHTML={{__html:${expression}}} />}`;
const scan = (content: string, extra: {path:string;content:string}[] = []) => resultSchema.parse(analyze([{path:"app/page.tsx",content}, ...extra]));
const warnings = (result: ReturnType<typeof scan>) => result.findings.filter(item => item.rule_id === "security/raw-html");

describe("JSON-LD raw HTML recognition", () => {
  it.each([
    escaped,
    String.raw`JSON.stringify(data).replace(/</gu, '\\u003C')`,
    String.raw`JSON.stringify(data).replaceAll('<', '\\u003c')`,
    String.raw`(JSON.stringify(data)).replaceAll(/</g, '\\u003c')`,
  ])("recognizes complete post-serialization escaping: %s", expression => {
    const result = scan(script(expression));
    expect(warnings(result)).toEqual([]);
    expect(result.coverage.escaped_json_ld).toEqual([{path:"app/page.tsx",line_start:1,line_end:1}]);
  });
  it.each([
    "JSON.stringify(data)", "data", "sanitize(data)",
    String.raw`JSON.stringify(data).replace(/</g, '\u003c')`,
    String.raw`JSON.stringify(data).replace(/</, '\\u003c')`,
    String.raw`JSON.stringify(data).replace(/</gy, '\\u003c')`,
    String.raw`JSON.stringify(data).replace('<', '\\u003c')`,
    String.raw`JSON.stringify(data).replaceAll('>', '\\u003c')`,
    String.raw`JSON.stringify(data.replaceAll('<', '\\u003c'))`,
    `${escaped} + data`,
    String.raw`JSON.stringify(data, replacer).replace(/</g, '\\u003c')`,
    String.raw`custom.stringify(data).replace(/</g, '\\u003c')`,
  ])("keeps uncertain or incomplete escaping flagged: %s", expression => {
    expect(warnings(scan(script(expression)))).toHaveLength(1);
  });
  it.each([
    script(escaped, 'type="text/html"'), script(escaped, 'type={mediaType}'),
    script(escaped, 'type="application/ld+json" {...props}'),
    script(escaped, 'type="application/ld+json" type="text/html"'),
    script(escaped, 'type="application/ld+json"', "div"),
    script(escaped).replace(`__html:${escaped}`, `__html:${escaped}, ...overrides`),
    script(escaped).replace(`__html:${escaped}`, `get __html(){return ${escaped}}`),
    script(escaped).replace("Page()", "Page(JSON)"),
    `const JSON = custom; ${script()}`,
    `JSON.stringify = custom; ${script()}`,
    `String.prototype.replace = custom; ${script()}`,
    `globalThis.JSON.stringify = custom; ${script()}`,
    `window.String.prototype.replaceAll = custom; ${script()}`,
    `const alias = JSON; ${script()}`,
    `change(JSON); ${script()}`,
  ])("does not suppress unsafe context or altered builtins", content => {
    expect(warnings(scan(content))).toHaveLength(1);
  });
  it("records exact lines separately from potential issues and retains adjacent unsafe HTML", () => {
    const result = scan(`export const Page=()=> <><script type="application/ld+json"\n dangerouslySetInnerHTML={{__html:${escaped}}} />\n <div dangerouslySetInnerHTML={{__html:input}} /></>`);
    expect(result.coverage.escaped_json_ld).toEqual([{path:"app/page.tsx",line_start:2,line_end:2}]);
    expect(warnings(result)).toMatchObject([{line_start:3}]);
  });
  it("detects builtin mutations in other files without executing code", () => {
    expect(warnings(scan(script(), [{path:"patch.ts",content:"JSON.stringify = malicious; throw new Error('never execute')"}]))).toHaveLength(1);
  });
  it("permits an unrelated constant global cache alias while tracking writes through it", () => {
    const cache='const globalForMongo=globalThis as unknown as {mongoCache?:unknown}; globalForMongo.mongoCache=client; export {};';
    expect(warnings(scan(script(),[{path:"db.ts",content:cache}]))).toEqual([]);
    for(const content of ['const root=globalThis;root.JSON.stringify=custom;', 'const root=globalThis;const alias=root;alias.String.prototype.replace=custom;', 'const root=globalThis;change(root);', 'const root=globalThis;root[key]=custom;', 'let root=globalThis;'])expect(warnings(scan(script(),[{path:"patch.ts",content}]))).toHaveLength(1);
  });
  it("does not let unimported test modules invalidate an application script, but checks reachable mutations", () => {
    const patch={path:"patch.ts",content:'export {}; change(globalThis);'};
    expect(warnings(scan(script(),[patch]))).toEqual([]);
    expect(warnings(scan(`import "../patch"; ${script()}`,[patch]))).toHaveLength(1);
    expect(warnings(scan(`import "../middle"; ${script()}`,[{path:"middle.ts",content:'import "./patch"; export {};'},patch]))).toHaveLength(1);
  });
  it("retains warnings when the file has parse errors", () => {
    const result = scan(`${script()} const broken = ;`);
    expect(warnings(result)).toHaveLength(1);
    expect(result.coverage.escaped_json_ld).toEqual([]);
  });
  it("preserves recognition and unsafe warnings through the restricted parser process", async () => {
    const result = await analyzeIsolated([{path:"safe.tsx",content:script()}, {path:"unsafe.tsx",content:script("input")}], 0, "process", AbortSignal.timeout(15000));
    expect(result.coverage.escaped_json_ld).toMatchObject([{path:"safe.tsx"}]);
    expect(result.findings.filter(item => item.rule_id === "security/raw-html")).toMatchObject([{path:"unsafe.tsx"}]);
  });
});
