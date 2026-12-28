import {randomUUID} from "node:crypto";
import {expect,it,vi} from "vitest";
vi.mock("server-only",()=>({}));
import {resolvePublicRepository} from "../lib/github/client";
import {downloadSnapshot} from "../worker/github";
import {parseAnalysisLimits} from "../lib/config";
import {analyzeIsolated} from "../worker/sandbox";

it.skipIf(process.env.PORTFOLIO_MONGODB_LIVE_TEST!=="1")("connects the pinned portfolio contact handler to MongoDB with exact source evidence",async()=>{
  const repository=await resolvePublicRepository({owner:"lakshmitarun",repo:"tarun-3d-portfolio"});
  const signal=AbortSignal.timeout(60000);
  const source=await downloadSnapshot({...repository,commitSha:"c755db55899d7beb079af7fe44b727f5766266bf",jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v11",deadlineAt:new Date(Date.now()+60000).toISOString()},parseAnalysisLimits({}),signal);
  const result=await analyzeIsolated(source.files,source.excludedEntries,"process",signal),flows=result.coverage.flows!;
  expect(result.files).toHaveLength(39);expect(flows.routes).toHaveLength(1);expect(flows.operations).toHaveLength(11);
  const route=flows.routes[0];expect(route).toMatchObject({method:"POST",route:"/api/contact",handlers:[{name:"POST",path:"app/api/contact/route.ts",line:57,end_line:210}]});
  const connected=flows.links.filter(link=>link.basis!=="import-reachability");expect(connected).toHaveLength(6);
  for(const [path,line,method,target] of [
    ["app/api/contact/route.ts",119,"insertOne","contact_messages"],
    ["app/api/contact/route.ts",177,"updateOne","contact_messages"],
    ["lib/contact-store.ts",70,"findOneAndUpdate","rate_limits"],
    ["lib/contact-store.ts",81,"findOneAndUpdate","rate_limits"],
    ["lib/mongodb.ts",69,"createIndex","rate_limits"],
    ["lib/mongodb.ts",75,"createIndex","contact_messages"],
  ] as const){
    const operation=flows.operations.find(operation=>operation.path===path&&operation.line===line)!;
    expect(operation).toMatchObject({provider:"mongodb",operation:method,target});
    const link=connected.find(link=>link.operation_id===operation.id)!;expect(link.route_id).toBe(route.id);
    expect(link.trace?.at(-1)).toMatchObject({kind:"database",path,line,name:`${target}.${method}`});
    expect(source.files.find(file=>file.path===path)!.content.split(/\r\n|\r|\n/)[line-1]).toContain(`.${method}(`);
  }
  const limit=flows.operations.find(operation=>operation.path==="lib/contact-store.ts"&&operation.line===70)!;
  expect(connected.find(link=>link.operation_id===limit.id)?.trace).toMatchObject([{kind:"handler",name:"POST",line:57},{kind:"call",name:"consumeContactLimit",line:111},{kind:"function",name:"consumeContactLimit",line:54},{kind:"database",line:70}]);
  for(const operation of flows.operations.filter(operation=>operation.path.startsWith("scripts/")||operation.path.startsWith("tests/")))expect(connected.some(link=>link.operation_id===operation.id)).toBe(false);
  expect(result.findings.filter(finding=>finding.rule_id==="security/raw-html")).toEqual([]);
},65000);
