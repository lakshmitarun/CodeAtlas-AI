import {describe,it,expect} from "vitest";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema} from "../worker/contracts";
import {analyzeIsolated} from "../worker/sandbox";

const setup='import mongoose from "mongoose";\nconst User=mongoose.model("User");\n';
const scan=(body:string)=>resultSchema.parse(analyze([{path:"app/api/users/route.ts",content:setup+body}])).coverage.flows!;
const connected=(flows:ReturnType<typeof scan>)=>flows.links.filter(link=>link.basis!=="import-reachability").map(link=>({link,operation:flows.operations.find(operation=>operation.id===link.operation_id)!}));
const wrapper='export default fn => {\n return (req,res,next) => {\n  fn(req,res,next).catch(next);\n };\n};';
const fixture=[
  {path:"utils/catchAsync.ts",content:wrapper},
  {path:"models.ts",content:setup+'export {User};'},
  {path:"services/persist.ts",content:'export function persist(user){\n return user.save();\n}'},
  {path:"controllers/users.ts",content:'import {User} from "../models";\nimport catchAsync from "../utils/catchAsync";\nimport {persist} from "../services/persist";\nexport const update=catchAsync(async (req,res)=>{\n const users=await User.find({});\n return users.forEach(user=>{\n  return persist(user);\n });\n});'},
  {path:"routes.ts",content:'import express from "express";\nimport {update} from "./controllers/users";\nconst app=express();\napp.put("/users",update);'},
];

describe("array callback and source-defined handler wrappers",()=>{
  it("connects the registered wrapper, original handler, array callback and helper with exact ranges",()=>{
    const flows=resultSchema.parse(analyze(fixture)).coverage.flows!;
    const save=connected(flows).find(item=>item.operation.operation==="save")!;
    expect(flows.routes[0]).toMatchObject({route:"/users",line:4,handlers:[{path:"utils/catchAsync.ts",line:2,end_line:4}]});
    expect(save.operation).toMatchObject({target:"User",path:"services/persist.ts",line:2});
    expect(save.link.trace).toMatchObject([
      {kind:"handler",name:"Returned handler",path:"utils/catchAsync.ts",line:2,end_line:4},
      {kind:"call",path:"utils/catchAsync.ts",line:3,end_line:3},
      {kind:"function",path:"controllers/users.ts",line:4,end_line:9},
      {kind:"call",name:"Array forEach callback",path:"controllers/users.ts",line:6,end_line:6},
      {kind:"function",path:"controllers/users.ts",line:6,end_line:8},
      {kind:"call",name:"persist",path:"controllers/users.ts",line:7},
      {kind:"function",name:"persist",path:"services/persist.ts",line:1,end_line:3},
      {kind:"database",name:"User.save",path:"services/persist.ts",line:2},
    ]);
  });
  it.each(["map","forEach","filter"])("follows %s on a fulfilled Mongoose document array",method=>{
    const flows=scan(`export function PUT(){return User.find({}).then(users=>users.${method}(user=>user.save()));}`);
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["find","save"]);
  });
  it("follows await/exec document arrays and preserves documents through filter",()=>{
    const flows=scan('export async function PUT(){const users=await User.find({}).select("name").exec();return users.filter(user=>user.active).map(user=>user.save());}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["find","save"]);
  });
  it("follows literal arrays with mixed unknown values without assuming document elements",()=>{
    const flows=scan('export function DELETE(){return [input,other].map(id=>User.deleteOne({_id:id}));}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["deleteOne"]);
  });
  it("recognizes homogeneous literal document arrays",()=>{
    const flows=scan('export function PUT(){return [new User(),new User()].forEach(user=>user.save());}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["save"]);
  });
  it("keeps array identities through a source-defined read-only array helper",()=>{
    const flows=scan('function persist(users){return users.forEach(user=>user.save());}export async function PUT(){const users=await User.find({});return persist(users);}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["find","save"]);
  });
  it.each([
    'const users=await User.find({});users.map=unknown;users.map(user=>user.save());',
    'const users=await User.find({});const alias=users;alias[key]=unknown;users.map(user=>user.save());',
    'let users=await User.find({});users=unknown;users.forEach(user=>user.save());',
    'const users=await User.find({});users.push(unknown);users.forEach(user=>user.save());',
    'const users=await User.find({});mutate(users);users.forEach(user=>user.save());',
    'const users=await User.find({});function mutate(list){list.push(unknown);}mutate(users);users.forEach(user=>user.save());',
    'const users=await User.find({}).lean();users.forEach(user=>user.save());',
    'const users=await User.find({},null,{lean:true});users.forEach(user=>user.save());',
    'const users=await User.find({});users.map(user=>({id:user.id})).forEach(user=>user.save());',
    '[new User(),unknown].forEach(user=>user.save());',
    'const users=User.find({});users.forEach(user=>user.save());',
    'const users=await User.find({}).exec().sort();users.forEach(user=>user.save());',
    'const users=unknown;users.forEach(user=>user.save());',
  ])("does not manufacture document writes from unknown or changed array provenance",body=>{
    const flows=scan(`export async function PUT(){${body}}`);
    expect(flows.operations.filter(operation=>operation.operation==="save")).toEqual([]);
  });
  it("does not connect an empty array callback or a map lookalike",()=>{
    for(const body of ['[].map(()=>User.deleteMany({}));','const list={map(callback){}};list.map(()=>User.deleteMany({}));']) {
      const flows=scan(`export function DELETE(){${body}}`);
      expect(flows.operations.some(operation=>operation.operation==="deleteMany")).toBe(true);
      expect(connected(flows)).toEqual([]);
    }
  });
  it("does not turn a startup iteration into a route connection",()=>{
    const flows=scan('User.find({}).then(users=>users.forEach(user=>user.save()));export function GET(){return "ok";}');
    expect(flows.operations.map(operation=>operation.operation)).toEqual(["find","save"]);
    expect(connected(flows)).toEqual([]);
  });
  it.each([
    'const wrap=fn=>()=>"ignored";',
    'const wrap=fn=>({handler:fn});',
    'const wrap=async fn=>fn;',
    'const wrap=function*(fn){return fn;};',
    'const wrap=fn=>{if(condition)return fn;};',
    'const wrap=unknown;',
    'import wrap from "express-async-handler";',
  ])("does not guess that a named wrapper invokes its callback",definition=>{
    const flows=resultSchema.parse(analyze([{path:"route.ts",content:setup+`import express from "express";${definition}const app=express();app.get("/users",wrap(()=>User.findOne({})));`}])).coverage.flows!;
    expect(connected(flows)).toEqual([]);
  });
  it("keeps shared wrapper/factory model bindings separate across routes",()=>{
    const flows=resultSchema.parse(analyze([
      {path:"wrap.ts",content:wrapper},
      {path:"factory.ts",content:'import wrap from "./wrap";export const update=Model=>wrap(async()=>{const users=await Model.find({});return users.forEach(user=>user.save());});'},
      {path:"routes.ts",content:setup+'import express from "express";import {update} from "./factory";const app=express();const Other=mongoose.model("Other");app.put("/one",update(User));app.put("/two",update(Other));app.put("/unknown",update(unknown));'},
    ])).coverage.flows!;
    for(const route of flows.routes){
      const targets=connected(flows).filter(item=>item.link.route_id===route.id).map(item=>item.operation.target);
      expect(targets).toEqual(route.route==="/unknown"?[]:route.route==="/one"?["User","User"]:["Other","Other"]);
    }
  });
  it("preserves the source-defined wrapper across nested wrappers",()=>{
    const flows=resultSchema.parse(analyze([{path:"route.ts",content:setup+'import express from "express";const wrap=fn=>(req,res)=>fn(req,res);const app=express();app.get("/users",wrap(wrap(()=>User.findOne({}))));'}])).coverage.flows!;
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["findOne"]);
  });
  it("stops cyclic array/factory resolution without executing or overflowing",()=>{
    const flows=scan('function loop(value){return loop(value);}const users=loop(unknown);export function PUT(){return users.map(user=>user.save());}');
    expect(connected(flows)).toEqual([]);
  });
  it("retains a wrapped array/helper trace in the restricted parser process",async()=>{
    const result=await analyzeIsolated(fixture,0,"process",AbortSignal.timeout(15000));
    expect(connected(result.coverage.flows!).some(item=>item.operation.operation==="save")).toBe(true);
  });
});
