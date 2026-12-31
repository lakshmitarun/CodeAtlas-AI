import {describe,it,expect} from "vitest";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema} from "../worker/contracts";
import {analyzeIsolated} from "../worker/sandbox";
import {connectionJourney} from "../lib/flow-journey";

const setup='import {PrismaClient} from "@prisma/client";\nconst prisma=new PrismaClient();\n';
const scan=(body:string)=>resultSchema.parse(analyze([{path:"app/api/users/route.ts",content:setup+body}])).coverage.flows!;
const connected=(flows:ReturnType<typeof scan>)=>flows.links.filter(link=>link.basis!=="import-reachability").map(link=>({link,operation:flows.operations.find(operation=>operation.id===link.operation_id)!}));
const fixture=[
  {path:"db.ts",content:'import {PrismaClient} from "@prisma/client";\ndeclare const global: {prisma?: PrismaClient};\nconst prisma=global.prisma || new PrismaClient();\nif(process.env.NODE_ENV!=="production")global.prisma=prisma;\nexport default prisma;'},
  {path:"helpers/users.ts",content:'import prisma from "../db";\nexport function lookup(){\n return prisma.user.findMany({});\n}'},
  {path:"handlers/users.ts",content:'import {lookup} from "../helpers/users";\nexport function list(req,res){\n return lookup();\n}'},
  {path:"routes.ts",content:'import express from "express";\nimport {list} from "./handlers/users";\nconst app=express();\napp.get("/users",list);'},
];

describe("source-proven Prisma clients and flow traces",()=>{
  it("connects a cached client through a route, handler and imported helper with exact lines",()=>{
    const flows=resultSchema.parse(analyze(fixture)).coverage.flows!;
    expect(flows.routes).toMatchObject([{route:"/users",path:"routes.ts",line:4}]);
    const [item]=connected(flows);expect(connected(flows)).toHaveLength(1);
    expect(item.operation).toMatchObject({provider:"prisma",target:"user",operation:"findMany",path:"helpers/users.ts",line:3,end_line:3});
    expect(item.link).toMatchObject({basis:"handler-call",trace:[
      {kind:"handler",name:"list",path:"handlers/users.ts",line:2,end_line:4},
      {kind:"call",name:"lookup",path:"handlers/users.ts",line:3,end_line:3},
      {kind:"function",name:"lookup",path:"helpers/users.ts",line:2,end_line:4},
      {kind:"database",name:"user.findMany",path:"helpers/users.ts",line:3,end_line:3},
    ]});
    const journey=connectionJourney(flows.routes[0],item.operation,item.link);
    expect(journey.map(step=>step.kind)).toEqual(["route","handler","helper","database"]);
    expect(journey[2].sources).toMatchObject([{path:"handlers/users.ts",line:3},{path:"helpers/users.ts",line:2}]);
    expect(journey[3].explanation).toContain("Reads records");
    expect(journey[3].explanation).toContain("database engine not identified");
  });
  it.each(["||","??"])("recognizes a typed globalThis alias using %s without trusting the type",operator=>{
    const flows=scan(`const cache=globalThis as unknown as {client:PrismaClient};\nconst db=cache.client ${operator} new PrismaClient();\ncache.client=db;\nexport function GET(){return db.user.findMany();}`);
    expect(connected(flows).map(item=>item.operation.target)).toEqual(["user"]);
  });
  it("allows literal cache keys and a separate known constructor assignment",()=>{
    const flows=scan('const db=globalThis["client"] ?? prisma;globalThis["client"]=prisma;export function GET(){return db.user.findMany();}');
    expect(connected(flows)).toHaveLength(1);
  });
  it.each([
    'const cache={};const db=cache.prisma || new PrismaClient();cache.prisma=db;',
    'const global={};const db=global.prisma || new PrismaClient();global.prisma=db;',
    'const db=globalThis.prisma || new PrismaClient();',
    'const db=globalThis.prisma || new PrismaClient();globalThis.prisma=db;globalThis.prisma=unknown;',
    'const db=globalThis.prisma || new PrismaClient();globalThis.prisma=db;globalThis[key]=unknown;',
    'const cache=globalThis;const db=cache.prisma || new PrismaClient();cache.prisma=db;const alias=globalThis;alias.prisma=unknown;',
    'const db=globalThis.prisma || new PrismaClient();globalThis.prisma=db;delete globalThis.prisma;',
    'const cache=globalThis;const db=cache.prisma || new PrismaClient();cache.prisma=db;cache=unknown;',
    'const db=unknown || new PrismaClient();',
    'declare const db:PrismaClient;',
    'const db=PrismaClient();',
  ])("rejects unproven or mutated cache clients: %s",body=>{
    const flows=scan(body+'export function GET(){return db.user.findMany();}');
    expect(flows.operations).toHaveLength(0);
  });
  it("does not accept a function parameter that shadows the global cache",()=>{
    expect(connected(scan('export function GET(globalThis){const db=globalThis.prisma || new PrismaClient();globalThis.prisma=db;return db.user.findMany();}'))).toHaveLength(0);
  });
  it("follows literal model keys, destructured model aliases and helper arguments",()=>{
    const flows=scan('const {user:users}=prisma;function read(model){return model.findMany();}export function GET(){read(users);return prisma["post"].count();}');
    expect(connected(flows).map(item=>[item.operation.target,item.operation.operation]).sort()).toEqual([["post","count"],["user","findMany"]]);
  });
  it.each(['const [user]=prisma;','const {user=unknown}=prisma;','const {[key]:user}=prisma;','const {...user}=prisma;'])("does not treat unsupported destructuring as a model: %s",body=>{
    expect(scan(body+'export function GET(){return user.findMany();}').operations).toHaveLength(0);
  });
  it.each(["createManyAndReturn","updateManyAndReturn"])("recognizes %s at the exact method line",method=>{
    const flows=scan(`export function POST(){\n return prisma.user.\n ${method}({data:[]});\n}`);
    expect(connected(flows)[0].operation).toMatchObject({operation:method,path:"app/api/users/route.ts",line:5,end_line:5});
  });
  it("records a transaction callback and an argument-bound helper in source order",()=>{
    const flows=scan('function persist(client){\n return client.user.create({data:{}});\n}\nexport function POST(){\n return prisma.$transaction(async tx=>{\n  return persist(tx);\n });\n}');
    const [item]=connected(flows);expect(connected(flows)).toHaveLength(1);
    expect(item.operation).toMatchObject({provider:"prisma",target:"user",operation:"create",line:4});
    expect(item.link.trace).toMatchObject([
      {kind:"handler",name:"POST",line:6,end_line:10},
      {kind:"call",name:"Prisma transaction callback",line:7,end_line:7},
      {kind:"function",name:"Prisma transaction callback",line:7,end_line:9},
      {kind:"call",name:"persist",line:8,end_line:8},
      {kind:"function",name:"persist",line:3,end_line:5},
      {kind:"database",name:"user.create",line:4,end_line:4},
    ]);
  });
  it("binds named transaction callbacks per invocation without contaminating unknown calls",()=>{
    const flows=scan('function work(tx){return tx.user.update({});}export function POST(){return prisma.$transaction(work);}export function GET(){return unknown.$transaction(work);}');
    expect(connected(flows)).toHaveLength(1);
    expect(flows.routes.find(route=>route.id===connected(flows)[0].link.route_id)?.method).toBe("POST");
  });
  it("recognizes inline transaction operations even without a route",()=>{
    const flows=scan('prisma.$transaction(tx=>tx.user.deleteMany({}));');
    expect(flows.operations).toMatchObject([{provider:"prisma",target:"user",operation:"deleteMany"}]);
    expect(flows.links).toHaveLength(0);
  });
  it("retains operations passed to a sequential transaction array",()=>{
    expect(connected(scan('export function POST(){return prisma.$transaction([prisma.user.create({}),prisma.post.deleteMany({})]);}'))).toHaveLength(2);
  });
  it.each([
    'return unknown.$transaction(tx=>tx.user.findMany());',
    'return prisma.$transaction((tx=unknown)=>tx.user.findMany());',
    'return prisma.$transaction((...tx)=>tx.user.findMany());',
    'return prisma.$transaction(tx=>{tx=unknown;return tx.user.findMany();});',
    'return prisma.$transaction(tx=>tx.$transaction(inner=>inner.user.findMany()));',
    'const tx=unknown;return tx.user.findMany();',
  ])("rejects unknown, reassigned and invalid transaction clients: %s",body=>{
    expect(connected(scan('export function GET(){'+body+'}'))).toHaveLength(0);
  });
  it("does not visit unused nested functions inside transactions",()=>{
    const flows=scan('export function POST(){return prisma.$transaction(tx=>{function unused(){return tx.user.deleteMany();}return tx.user.count();});}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["count"]);
  });
  it("keeps raw SQL as an explicit coverage gap without leaking query text",()=>{
    const flows=scan('prisma.$transaction(tx=>tx.$queryRaw`select private_data`);');
    expect(flows.unresolved_database_details).toMatchObject([{provider:"prisma",reason:"raw-query",line:3}]);
    expect(JSON.stringify(flows)).not.toContain("private_data");expect(flows.operations).toHaveLength(0);
  });
  it("works through the isolated process parser boundary",async()=>{
    const result=await analyzeIsolated(fixture,0,"process",AbortSignal.timeout(15000));
    expect(connected(result.coverage.flows!)).toHaveLength(1);
  });
});
