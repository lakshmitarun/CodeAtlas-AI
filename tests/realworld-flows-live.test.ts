import {randomUUID} from "node:crypto";
import {expect,it,vi} from "vitest";
vi.mock("server-only",()=>({}));
import {resolvePublicRepository} from "../lib/github/client";
import {downloadSnapshot} from "../worker/github";
import {parseAnalysisLimits} from "../lib/config";
import {analyzeIsolated} from "../worker/sandbox";

// Historical public commit: newer master uses a different database stack.
// The downloaded modules/configuration/scripts are never imported or executed.
it.skipIf(process.env.REALWORLD_FLOWS_LIVE_TEST!=="1")("traces the real Express/Mongoose fulfillment save with exact source ranges",async()=>{
  const repository=await resolvePublicRepository({owner:"gothinkster",repo:"node-express-realworld-example-app"});
  const signal=AbortSignal.timeout(60000);
  const snapshot=await downloadSnapshot({...repository,commitSha:"abccafadaa7a288b6ca675b2e283d18c4358dc98",
    jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v13",deadlineAt:new Date(Date.now()+60000).toISOString()},parseAnalysisLimits({}),signal);
  const result=await analyzeIsolated(snapshot.files,snapshot.excludedEntries,"process",signal),flows=result.coverage.flows!;
  expect(result.files).toHaveLength(9);expect(flows.routes).toHaveLength(4);expect(flows.operations).toHaveLength(5);
  const links=flows.links.filter(link=>link.basis!=="import-reachability");expect(links).toHaveLength(4);
  const route=flows.routes.find(route=>route.method==="PUT"&&route.route==="/api/user")!;
  const save=flows.operations.find(operation=>operation.path==="routes/api/users.js"&&operation.line===36)!;
  expect(save).toMatchObject({operation:"save",target:"User",provider:"mongoose",end_line:36});
  expect(links.find(link=>link.route_id===route.id&&link.operation_id===save.id)).toMatchObject({basis:"handler-call",trace:[
    {kind:"handler",path:"routes/api/users.js",line:15,end_line:40},
    {kind:"call",name:"Promise fulfillment callback",path:"routes/api/users.js",line:16,end_line:16},
    {kind:"function",path:"routes/api/users.js",line:16,end_line:39},
    {kind:"database",name:"User.save",path:"routes/api/users.js",line:36,end_line:36},
  ]});
  const lines=snapshot.files.find(file=>file.path==="routes/api/users.js")!.content.split(/\r\n|\r|\n/);
  expect(lines[15]).toContain(".then(function(user)");expect(lines[35]).toContain("user.save()");
  const login=flows.routes.find(route=>route.route==="/api/users/login")!;
  expect(links.some(link=>link.route_id===login.id)).toBe(false);
  for(const operation of flows.operations.filter(operation=>operation.path==="config/passport.js"))expect(links.some(link=>link.operation_id===operation.id)).toBe(false);
},65000);
