import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";

const scan = (files: {path:string;content:string}[]) => resultSchema.parse(analyze(files)).coverage.flows!;
const fixture = [
  {path:"server.ts",content:'import express from "express";\nimport {list} from "./controller";\nconst app=express();\napp.get("/users",list);'},
  {path:"controller.ts",content:'import {readUsers} from "./service";\nexport async function list(){\n return readUsers();\n}'},
  {path:"service.ts",content:'import {users} from "./db";\nexport async function readUsers(){\n return users\n  .find({})\n  .toArray();\n}\nexport function unused(){return users.deleteMany({});}'},
  {path:"db.ts",content:'import {MongoClient} from "mongodb";\nconst client=new MongoClient(process.env.DB_URL);\nexport const users=client.db("app").collection("users");'},
];

describe("database calls and exact handler traces", () => {
  it("connects native MongoDB through an imported handler and helper with exact source lines", () => {
    const flows = scan(fixture);
    expect(flows.routes[0]).toMatchObject({route:"/users",line:4,handlers:[{name:"list",path:"controller.ts",line:2,end_line:4}]});
    expect(flows.operations[0]).toMatchObject({provider:"mongodb",target:"users",operation:"find",path:"service.ts",line:4,end_line:4});
    expect(flows.links.find(link => link.operation_id === "db-0")).toMatchObject({basis:"handler-call",trace:[
      {kind:"handler",name:"list",path:"controller.ts",line:2,end_line:4},
      {kind:"call",name:"readUsers",path:"controller.ts",line:3},
      {kind:"function",name:"readUsers",path:"service.ts",line:2,end_line:6},
      {kind:"database",name:"users.find",path:"service.ts",line:4},
    ]});
    expect(flows.links.find(link => link.operation_id === "db-1")?.basis).toBe("import-reachability");
    expect(JSON.stringify(flows)).not.toContain("DB_URL");
  });
  it.each([
    'const {MongoClient}=require("mongodb"); const client=new MongoClient(uri); const db=client.db();',
    'import {MongoClient as Client} from "mongodb"; const client=await Client.connect(uri); const db=client.db("app");',
    'import * as mongo from "mongodb"; const client=new mongo.MongoClient(uri); const db=(await client.connect()).db();',
  ])("recognizes traced native clients: %s", setup => {
    const flows = scan([{path:"db.ts",content:`${setup} const orders=db.collection("orders"); orders.insertOne({}); orders.countDocuments({}); orders.findOneAndUpdate({},{});`}]);
    expect(flows.operations.map(operation => operation.operation)).toEqual(["insertOne","countDocuments","findOneAndUpdate"]);
    expect(flows.operations.every(operation => operation.provider === "mongodb" && operation.target === "orders")).toBe(true);
  });
  it("does not classify shadowed, reassigned, dynamic or lookalike collections as known MongoDB operations", () => {
    const flows = scan([{path:"db.ts",content:'import {MongoClient} from "mongodb"; const db=new MongoClient(uri).db(); function fake(db){db.collection("fake").find({});} db.collection(name).find({}); const object={collection(){return {find(){}}}}; object.collection("fake").find(); let users=db.collection("users"); users=other; users.find({});'}]);
    expect(flows.operations).toEqual([]);
    expect(flows.unresolved_database_calls).toBeGreaterThan(0);
  });
  it("counts a Supabase write with returning rows once and points to the operation method", () => {
    const flows = scan([{path:"app/api/users/route.ts",content:'import {createClient} from "@supabase/supabase-js";\nconst db=createClient(url,key);\nexport async function POST(){\n return db.from("users")\n  .insert({name:input})\n  .select("id")\n  .single();\n}'}]);
    expect(flows.operations).toMatchObject([{provider:"supabase",operation:"insert",target:"users",line:5,end_line:5,returns_rows:true}]);
    expect(flows.operations).toHaveLength(1);
    expect(flows.links[0].trace).toMatchObject([{kind:"handler",name:"POST",line:3},{kind:"database",name:"users.insert",line:5}]);
  });
  it("follows an imported Supabase SSR factory without executing configuration", () => {
    const flows = scan([
      {path:"db.ts",content:'import {createServerClient} from "@supabase/ssr"; export async function database(){const cookies=await getCookies(); return createServerClient(secretUrl,secretKey,{cookies});}'},
      {path:"app/api/users/route.ts",content:'import {database} from "../../../db"; export async function GET(){const db=await database(); return db.from("users").select("id");}'},
    ]);
    expect(flows.operations).toMatchObject([{provider:"supabase",target:"users",operation:"select"}]);
    expect(flows.links).toHaveLength(1);
    expect(JSON.stringify(flows)).not.toContain("secretKey");
  });
  it("keeps ordinary Supabase reads and rejects unknown query transforms", () => {
    const flows = scan([{path:"db.ts",content:'import {createClient} from "@supabase/supabase-js"; const db=createClient(url,key); db.from("users").select("*"); db.from("fake").custom().select();'}]);
    expect(flows.operations).toMatchObject([{target:"users",operation:"select"}]);
    expect(flows.operations).toHaveLength(1);
  });
  it("resolves object-method helpers but rejects handlers overridden by spreads or reassignment", () => {
    const flows = scan([{path:"api.ts",content:'import express from "express"; import {PrismaClient} from "@prisma/client"; const db=new PrismaClient(); const app=express(); const service={read(){return db.user.findMany();}}; app.get("/yes",()=>service.read()); const overridden={read(){return db.secret.deleteMany();},...unknown}; app.get("/no",()=>overridden.read()); let handler=()=>db.secret.deleteMany(); handler=other; app.get("/changed",handler);'}]);
    expect(flows.links.filter(link => link.basis !== "import-reachability")).toHaveLength(1);
    expect(flows.links[0].trace?.map(step => step.name)).toContain("read");
  });
  it("validates trace and handler line ranges against stored files", () => {
    for (const kind of ["handler", "trace", "operation"] as const) {
      const result = analyze(fixture);
      const flows = result.coverage.flows!;
      const item = kind === "handler" ? flows.routes[0].handlers![0] : kind === "trace" ? flows.links[0].trace![0] : flows.operations[0];
      item.end_line = 9999;
      expect(resultSchema.safeParse(result).success).toBe(false);
    }
  });
  it("preserves native MongoDB traces across the restricted parser process", async () => {
    const result = await analyzeIsolated(fixture,0,"process",AbortSignal.timeout(15000));
    expect(result.coverage.flows?.links[0].trace).toHaveLength(4);
  });
});
