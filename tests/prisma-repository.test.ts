import {readFile} from "node:fs/promises";
import {it,expect} from "vitest";
import {analyzeIsolated} from "../worker/sandbox";
import type {SourceFile} from "../worker/contracts";

// First run scripts/validate-prisma-flows.mts to cache the bounded, pinned public
// source. Repository modules and configuration are never loaded or executed.
it.skipIf(process.env.PRISMA_FLOWS_REPOSITORY_TEST!=="1")("traces the pinned RealWorld Prisma repository through exact handler/helper lines",async()=>{
  const files:SourceFile[]=JSON.parse(await readFile(new URL("../coverage/prisma-flows/source.json",import.meta.url),"utf8"));
  const result=await analyzeIsolated(files,0,"process",AbortSignal.timeout(60000)),flows=result.coverage.flows!;
  const links=flows.links.filter(link=>link.basis!=="import-reachability");
  expect(result.files).toHaveLength(46);expect(flows.routes).toHaveLength(20);expect(flows.operations).toHaveLength(30);expect(links).toHaveLength(30);
  expect(flows.operations.every(operation=>operation.provider==="prisma")).toBe(true);
  expect(flows.routes.every(route=>route.mounted)).toBe(true);
  expect(flows.operations.every(operation=>operation.database?.engine==="postgresql")).toBe(true);
  expect(flows.routes.filter(route=>!links.some(link=>link.route_id===route.id)).map(route=>`${route.method} ${route.route}`)).toEqual(["GET /"]);
  const route=flows.routes.find(route=>route.method==="POST"&&route.route==="/api/users")!;
  expect(route.mount_evidence).toEqual([{path:'src/main.ts',line:16,end_line:16},{path:'src/app/routes/routes.ts',line:13,end_line:13},{path:'src/app/routes/routes.ts',line:11,end_line:11}]);
  const operation=flows.operations.find(operation=>operation.path==="src/app/routes/auth/auth.service.ts"&&operation.line===10)!;
  expect(operation).toMatchObject({provider:"prisma",target:"user",operation:"findUnique",end_line:17});
  expect(operation.database).toEqual({engine:'postgresql',basis:'prisma-schema',evidence:[{path:'package.json',line:13,end_line:13},{path:'src/prisma/schema.prisma',line:2,end_line:2}]});
  expect(links.find(link=>link.route_id===route.id&&link.operation_id===operation.id)?.trace).toMatchObject([
    {kind:"handler",path:"src/app/routes/auth/auth.controller.ts",line:14,end_line:21},
    {kind:"call",name:"createUser",path:"src/app/routes/auth/auth.controller.ts",line:16,end_line:16},
    {kind:"function",name:"createUser",path:"src/app/routes/auth/auth.service.ts",line:38,end_line:82},
    {kind:"call",name:"checkUserUniqueness",path:"src/app/routes/auth/auth.service.ts",line:56,end_line:56},
    {kind:"function",name:"checkUserUniqueness",path:"src/app/routes/auth/auth.service.ts",line:9,end_line:36},
    {kind:"database",name:"user.findUnique",path:"src/app/routes/auth/auth.service.ts",line:10,end_line:17},
  ]);
  for(const link of links)for(const step of link.trace??[]) {
    const lines=files.find(file=>file.path===step.path)!.content.split(/\r\n|\r|\n/);
    expect(step.line).toBeGreaterThan(0);expect(step.end_line!).toBeGreaterThanOrEqual(step.line);expect(step.end_line!).toBeLessThanOrEqual(lines.length);
    if(step.kind==="database")expect(lines.slice(step.line-1,step.end_line).join("\n")).toContain(step.name.split(".").at(-1));
  }
},65000);
