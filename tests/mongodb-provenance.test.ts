import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";
import { explainDatabaseOperation } from "../lib/explanations";

const dbSource='import {MongoClient} from "mongodb"; const cache=(globalThis as any).pool ??= {}; export async function client(){if(!cache.connection){const client=new MongoClient(secretUri);cache.connection=client.connect().catch(error=>{cache.connection=undefined;throw error;});}return cache.connection;} export async function database(){return (await client()).db(dynamicDbName);} export async function store(){const db=await database();return {db,messages:db.collection("messages")};}';
const scan=(files:{path:string;content:string}[])=>resultSchema.parse(analyze(files));
const fixture=[{path:"db.ts",content:dbSource},
  {path:"helper.ts",content:'export function limit(db:unknown){\n return db.collection("rate_limits").findOneAndUpdate({},{});\n}'},
  {path:"app/api/contact/route.ts",content:'import {store} from "../../../db";\nimport {limit} from "../../../helper";\nexport async function POST(){\n let data;\n data=await store();\n await data.messages.insertOne({privateInput:input});\n return limit(data.db);\n}'}];

describe("native MongoDB source provenance",()=>{
  it("follows cached promises, returned collection records and helper arguments with exact lines",()=>{
    const result=scan(fixture),flows=result.coverage.flows!;
    expect(flows.operations).toMatchObject([
      {provider:"mongodb",target:"messages",operation:"insertOne",path:"app/api/contact/route.ts",line:6},
      {provider:"mongodb",target:"rate_limits",operation:"findOneAndUpdate",path:"helper.ts",line:2},
    ]);
    const operation=flows.operations.find(item=>item.target==="rate_limits")!;
    expect(flows.links.find(link=>link.operation_id===operation.id)).toMatchObject({basis:"handler-call",trace:[
      {kind:"handler",name:"POST",path:"app/api/contact/route.ts",line:3},
      {kind:"call",name:"limit",path:"app/api/contact/route.ts",line:7},
      {kind:"function",name:"limit",path:"helper.ts",line:1},
      {kind:"database",name:"rate_limits.findOneAndUpdate",path:"helper.ts",line:2},
    ]});
    expect(JSON.stringify(flows)).not.toContain("secretUri");expect(JSON.stringify(flows)).not.toContain("privateInput");
  });
  it("keeps shared helper argument bindings separate between API routes",()=>{
    const flows=scan([{path:"app/api/one/route.ts",content:'import {MongoClient} from "mongodb";import {write} from "../../../helper";const db=new MongoClient(uri).db();export function POST(){return write(db.collection("one"));}'},
      {path:"app/api/two/route.ts",content:'import {MongoClient} from "mongodb";import {write} from "../../../helper";const db=new MongoClient(uri).db();export function POST(){return write(db.collection("two"));}'},
      {path:"helper.ts",content:'export function write(collection:unknown){return collection.insertOne({});}'}]).coverage.flows!;
    for(const route of flows.routes){
      const targets=flows.links.filter(link=>link.route_id===route.id&&link.basis!=="import-reachability").map(link=>flows.operations.find(operation=>operation.id===link.operation_id)!.target);
      expect(targets).toEqual([route.route.endsWith("one")?"one":"two"]);
    }
  });
  it("can follow two known argument contexts inside one route without conflating operations",()=>{
    const flows=scan([{path:"app/api/contact/route.ts",content:'import {MongoClient} from "mongodb";const db=new MongoClient(uri).db();function write(collection){collection.insertOne({});} export function POST(){write(db.collection("one"));write(db.collection("two"));}'}]).coverage.flows!;
    expect(flows.operations.map(item=>item.target)).toEqual(["one","two"]);
    expect(flows.links.filter(link=>link.basis!=="import-reachability")).toHaveLength(2);
  });
  it.each([
    'import type {Db} from "mongodb"; export function fake(db:Db){db.collection("fake").find();}',
    'const MongoClient=other; const db=new MongoClient(uri).db(); db.collection("fake").find();',
    'import {MongoClient} from "mongodb"; const c=new MongoClient(uri).connect().catch(()=>other); async function db(){return (await c).db();} (await db()).collection("fake").find();',
    'import {MongoClient} from "mongodb"; const c=new MongoClient(uri).connect().catch(error=>{if(condition)return other;throw error;});(await c).db().collection("fake").find();',
    'import {MongoClient} from "mongodb"; const s={db:new MongoClient(uri).db()}; s.db=unknown; s.db.collection("fake").find();',
    'import {MongoClient} from "mongodb"; const s={db:new MongoClient(uri).db()}; s[key]=unknown; s.db.collection("fake").find();',
    'import {MongoClient} from "mongodb"; const s={db:new MongoClient(uri).db()}; delete s.db; s.db.collection("fake").find();',
    'import {MongoClient} from "mongodb"; export function GET(){let db;db=new MongoClient(uri).db();db=other;return db.collection("fake").find();}',
    'import {MongoClient} from "mongodb";function write(db){db=other;return db.collection("fake").find();}export function POST(){return write(new MongoClient(uri).db());}',
    'import {MongoClient} from "mongodb"; const c=new MongoClient(uri).connect(); c.db().collection("fake").find();',
  ])("does not infer an operation from unsupported or conflicting provenance: %s",content=>{
    expect(scan([{path:"app/api/contact/route.ts",content}]).coverage.flows!.operations).toEqual([]);
  });
  it("does not reuse known helper bindings for an unrelated unknown call",()=>{
    const flows=scan([{path:"app/api/contact/route.ts",content:'import {MongoClient} from "mongodb";function write(db){return db.collection("known").find();}export function GET(){return write(new MongoClient(uri).db());}export function POST(){return write(unknown);}'}]).coverage.flows!;
    const post=flows.routes.find(route=>route.method==="POST")!;
    expect(flows.links.filter(link=>link.route_id===post.id&&link.basis!=="import-reachability")).toEqual([]);
  });
  it("recognizes index work separately from document creation and deletion",()=>{
    expect(explainDatabaseOperation("mongodb","messages","createIndex")).toContain("Creates an index");
    expect(explainDatabaseOperation("mongodb","messages","indexes")).toContain("Reads index definitions");
    expect(explainDatabaseOperation("mongodb","messages","dropIndex")).toContain("rather than deleting");
    const flows=scan([{path:"script.ts",content:'import {MongoClient} from "mongodb";const db=new MongoClient(uri).db();db.command({ping:1});db.collection("messages").createIndex({createdAt:1});'}]).coverage.flows!;
    expect(flows.operations).toMatchObject([{target:"messages",operation:"createIndex"}]);
    expect(flows.unresolved_database_details).toEqual([{path:"script.ts",line:1,end_line:1,provider:"mongodb",reason:"unsupported-method"}]);
  });
  it("preserves cached and argument provenance inside the restricted parser process",async()=>{
    const result=await analyzeIsolated(fixture,0,"process",new AbortController().signal);
    expect(result.coverage.flows!.links.filter(link=>link.basis!=="import-reachability")).toHaveLength(2);
  });
});
