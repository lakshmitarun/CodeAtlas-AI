import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { findingGuide, findingCheckLabel } from "../lib/finding-guidance";

const scan = (content:string, extra:{path:string;content:string}[] = []) => resultSchema.parse(analyze([{path:"src/app.ts",content},...extra]));
const rules = (content:string) => scan(content).findings.map(f=>f.rule_id);

describe("binding-aware Node.js security findings",()=>{
  it.each([
    'import {exec} from "node:child_process"; exec(input);',
    'import {execSync as run} from "child_process"; run(`tool ${input}`);',
    'import cp from "node:child_process"; cp.exec(input);',
    'import * as cp from "node:child_process"; cp["execSync"](input);',
    'const {exec:run}=require("node:child_process");run(input);',
    'const cp=require("child_process");const run=cp.exec;run(input);',
    'require("node:child_process").exec(input);',
    'import {spawn} from "node:child_process";spawn("tool",[input],{shell:true});',
    'import {spawnSync} from "node:child_process";spawnSync(input,{shell:"/bin/sh"});',
    'import {execFile} from "node:child_process";execFile("tool",[input],{shell:true},callback);',
    'import {execFileSync} from "node:child_process";execFileSync("tool",args,{shell:true});',
    'import {spawn} from "node:child_process";const options={shell:true};spawn(input,options);',
    'import {execFile} from "node:child_process";execFile(input,{shell:true},callback);',
  ])("finds a recognized dynamic shell call: %s",content=>{
    expect(rules(content)).toEqual(["security/shell-command"]);
  });
  it.each([
    'import {exec} from "node:child_process";exec("tool --version");',
    'import {exec} from "node:child_process";const command="tool"+" --version";exec(command);',
    'import {spawn} from "node:child_process";spawn("tool",[input]);',
    'import {execFile} from "node:child_process";execFile("tool",[input],{shell:false});',
    'import {spawn} from "node:child_process";spawn("tool",["--version"],{shell:true});',
    'import {spawn} from "node:child_process";spawn("tool",[input],{shell:enabled});',
    'import {spawn} from "node:child_process";spawn("tool",[input],{shell:true,...unknown});',
    'import {exec} from "./custom";exec(input);',
    'const exec=custom;exec(input);',
    'import cp from "node:child_process";function run(cp){cp.exec(input);}',
    'function run(require){const cp=require("node:child_process");cp.exec(input);}',
    'import {exec} from "node:child_process";exec=custom;exec(input);',
    'import cp from "node:child_process";cp.exec=custom;cp.exec(input);',
    'import cp from "node:child_process";const alias=cp;alias[method]=custom;cp.exec(input);',
    'import cp from "node:child_process";patch(cp);cp.exec(input);',
    'import cp from "node:child_process";Object.assign(cp,{exec:custom});cp.exec(input);',
    'import cp from "node:child_process";cp.exec++;cp.exec(input);',
    'import type {exec} from "node:child_process";exec(input);',
    'import {type exec} from "node:child_process";exec(input);',
  ])("does not flag supported exclusions or uncertain identities: %s",content=>{
    expect(rules(content)).toEqual([]);
  });
  it.each([
    'import https from "node:https";https.get("https://example.test",{rejectUnauthorized:false});',
    'import {request as send} from "https";send({rejectUnauthorized:false});',
    'const {Agent}=require("node:https");new Agent({rejectUnauthorized:false});',
    'import * as tls from "node:tls";tls.connect({port:443,rejectUnauthorized:false});',
    'import {connect} from "tls";connect(443,"example.test",{rejectUnauthorized:false});',
    'import https from "https";const options={rejectUnauthorized:false};https.request(options);',
    'import https from "https";const options={rejectUnauthorized:false};const alias=options;new https.Agent(alias);',
    'import https from "https";new https.Agent({...unknown,rejectUnauthorized:false});',
    'import https from "https";new https.Agent({rejectUnauthorized:false,...{keepAlive:true}});',
    'import https from "https";const verify=false;new https.Agent({rejectUnauthorized:verify});',
    'import https from "https";new https.Agent({["rejectUnauthorized"]:false});',
  ])("finds explicit verification bypasses on recognized clients: %s",content=>{
    expect(rules(content)).toEqual(["security/tls-verification"]);
  });
  it.each([
    'import https from "https";https.get("https://example.test");',
    'import https from "https";new https.Agent({rejectUnauthorized:true,ca:trustedCA});',
    'import https from "https";new https.Agent({ca:trustedCA});',
    'import https from "https";new https.Agent({rejectUnauthorized:false,...unknown});',
    'import https from "https";new https.Agent({rejectUnauthorized:false,rejectUnauthorized:true});',
    'import https from "https";new https.Agent({rejectUnauthorized:setting});',
    'import https from "https";const options={rejectUnauthorized:false};options.rejectUnauthorized=true;new https.Agent(options);',
    'import https from "https";const options={rejectUnauthorized:false};const alias=options;alias.rejectUnauthorized=true;new https.Agent(options);',
    'import https from "https";const options={rejectUnauthorized:false};configure(options);new https.Agent(options);',
    'import https from "https";const options={rejectUnauthorized:false};options.configure();new https.Agent(options);',
    'import https from "https";https.get=custom;https.get({rejectUnauthorized:false});',
    'const https=custom;https.get({rejectUnauthorized:false});',
    'fetch(url,{rejectUnauthorized:false});',
    'const options={rejectUnauthorized:false};useUnrelated(options);',
    'import {connect} from "net";connect({rejectUnauthorized:false});',
    'import tls from "node:tls";tls.createServer({rejectUnauthorized:false});',
    'import type * as https from "node:https";new https.Agent({rejectUnauthorized:false});',
  ])("leaves secure defaults, lookalikes and uncertain configuration unflagged: %s",content=>{
    expect(rules(content)).toEqual([]);
  });
  it("rejects a path alias masquerading as an external builtin",()=>{
    const result=scan('import {exec} from "child_process";exec(input);',[
      {path:"tsconfig.json",content:JSON.stringify({compilerOptions:{paths:{child_process:["./src/custom.ts"]}}})},
      {path:"src/custom.ts",content:"export const exec = custom;"},
    ]);
    expect(result.findings).toEqual([]);
  });
  it("scopes builtin mutations to reachable modules",()=>{
    const content='import cp from "node:child_process";cp.exec(input);';
    const patch={path:"src/patch.ts",content:'import cp from "node:child_process";cp.exec=custom;'};
    expect(scan(content,[patch]).findings).toHaveLength(1);
    expect(scan('import "./patch";'+content,[patch]).findings).toEqual([]);
  });
  it("retains exact source ranges, fixed diagnostics and actionable guidance",()=>{
    const result=scan('import {exec} from "node:child_process";\nexec(\n  secretCommand\n);');
    expect(result.findings[0]).toMatchObject({rule_id:"security/shell-command",path:"src/app.ts",line_start:2,line_end:4,severity:"medium",confidence:"high"});
    expect(JSON.stringify(result.findings)).not.toContain("secretCommand");
    for(const rule of ["security/shell-command","security/tls-verification"]) {
      expect(result.coverage.checks).toContain(rule);
      const guide=findingGuide(rule);
      expect(guide.confirm.length).toBeGreaterThan(30);
      expect(guide.steps.length).toBeGreaterThan(1);
      expect(guide.verify.length).toBeGreaterThan(1);
      expect(findingCheckLabel(rule)).not.toBe(rule);
    }
  });
  it("does not execute source while scanning",()=>{
    const result=scan('import {exec} from "node:child_process";throw new Error("REPOSITORY_MUST_NOT_EXECUTE");exec(input);');
    expect(result.findings).toHaveLength(1);
  });
});
