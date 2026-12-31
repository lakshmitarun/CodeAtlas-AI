import {describe,it,expect} from "vitest";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema} from "../worker/contracts";
import {analyzeIsolated} from "../worker/sandbox";

const setup='import mongoose from "mongoose";\nconst User=mongoose.model("User");\n';
const scan=(body:string)=>resultSchema.parse(analyze([{path:"app/api/users/route.ts",content:setup+body}])).coverage.flows!;
const connected=(flows:ReturnType<typeof scan>)=>flows.links.filter(link=>link.basis!=="import-reachability").map(link=>({link,operation:flows.operations.find(operation=>operation.id===link.operation_id)!}));

describe("source-proven Mongoose query continuations",()=>{
  it("traces the real-world query-then-save shape with exact callback and operation ranges",()=>{
    const flows=scan('export function PUT(){\n return User.findById(id)\n  .then(function(user){\n   if(!user)return;\n   return user.save();\n  });\n}');
    const save=connected(flows).find(item=>item.operation.operation==="save")!;
    expect(save.operation).toMatchObject({target:"User",provider:"mongoose",line:7,end_line:7});
    expect(save.link).toMatchObject({basis:"handler-call",trace:[
      {kind:"handler",name:"PUT",line:3,end_line:9},
      {kind:"call",name:"Promise fulfillment callback",line:5,end_line:5},
      {kind:"function",name:"Promise fulfillment callback",line:5,end_line:8},
      {kind:"database",name:"User.save",line:7,end_line:7},
    ]});
  });
  it.each(['User.findOne({})','User.findById(id).exec()','User.findOne({}).select("name").exec()','User.create({name:input})'])("recognizes a supported single-document fulfillment: %s",query=>{
    const flows=scan(`export function PUT(){return ${query}.then(user=>user.save());}`);
    expect(connected(flows).some(item=>item.operation.operation==="save")).toBe(true);
  });
  it("follows a named fulfillment callback and an imported helper without substituting unknown arguments",()=>{
    const flows=resultSchema.parse(analyze([
      {path:"app/api/users/route.ts",content:setup+'import {persist} from "../../../helper";\nexport function PUT(){\n return User.findOne({}).then(persist);\n}'},
      {path:"helper.ts",content:'import {write} from "./write";\nexport function persist(user){\n return write(user);\n}'},
      {path:"write.ts",content:'export function write(user){\n return user.save();\n}'},
    ])).coverage.flows!;
    const save=connected(flows).find(item=>item.operation.operation==="save")!;
    expect(save.operation).toMatchObject({path:"write.ts",line:2,target:"User"});
    expect(save.link.trace).toMatchObject([
      {kind:"handler",name:"PUT",path:"app/api/users/route.ts",line:4},
      {kind:"call",name:"persist",path:"app/api/users/route.ts",line:5},
      {kind:"function",name:"persist",path:"helper.ts",line:2,end_line:4},
      {kind:"call",name:"write",path:"helper.ts",line:3},
      {kind:"function",name:"write",path:"write.ts",line:1,end_line:3},
      {kind:"database",name:"User.save",path:"write.ts",line:2},
    ]);
  });
  it("follows a document returned by save while keeping ordinary write results untyped",()=>{
    const flows=scan('export function PUT(){const user=new User();return user.save().then(saved=>saved.deleteOne());}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["save","deleteOne"]);
  });
  it.each([
    'User.find({}).then(users=>users.save())',
    'User.updateOne({},{}).then(result=>result.save())',
    'User.findOne({}).lean().then(user=>user.save())',
    'User.findOneAndUpdate({}, {}, {includeResultMetadata:true}).then(user=>user.save())',
    'User.findOne({}).then(undefined,user=>user.save())',
    'User.findOne({}).catch(()=>unknown).then(user=>user.save())',
    'User.findOne({}).then(()=>unknown).then(user=>user.save())',
    'User.findOne({}).then(user=>{user=unknown;return user.save();})',
    'User.findOne({}).then((user=unknown)=>user.save())',
    'User.findOne({}).then((...users)=>users.save())',
    'User.create([{},{}]).then(user=>user.save())',
    'Promise.resolve(unknown).then(user=>user.save())',
    'unknown.then(user=>user.save())',
    'new User().updateOne({}).then(user=>user.save())',
    'User.findOne({}).exec().select("name").then(user=>user.save())',
    'User.create({}).select("name").then(user=>user.save())',
  ])("does not give an unsupported fulfillment a document identity: %s",expression=>{
    const flows=scan(`export function PUT(){return ${expression};}`);
    expect(flows.operations.filter(operation=>operation.operation==="save")).toEqual([]);
  });
  it("does not add query methods to a document save promise",()=>{
    const flows=scan('export function PUT(){return new User().save().exec().then(user=>user.deleteOne());}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["save"]);
    expect(flows.operations.some(operation=>operation.operation==="deleteOne")).toBe(false);
  });
  it("does not traverse database work inside an arbitrary then callback",()=>{
    const flows=scan('const fake={then(callback){}};export function PUT(){return fake.then(()=>User.deleteMany({}));}');
    expect(flows.operations.some(operation=>operation.operation==="deleteMany")).toBe(true);
    expect(connected(flows)).toEqual([]);
  });
  it("keeps shared callback bindings separate between models and unknown invocations",()=>{
    const flows=resultSchema.parse(analyze([
      {path:"app/api/one/route.ts",content:'import mongoose from "mongoose";import {persist} from "../../../helper";const One=mongoose.model("One");export function PUT(){return One.findOne({}).then(persist);}'},
      {path:"app/api/two/route.ts",content:'import mongoose from "mongoose";import {persist} from "../../../helper";const Two=mongoose.model("Two");export function PUT(){return Two.findOne({}).then(persist);}'},
      {path:"app/api/unknown/route.ts",content:'import {persist} from "../../../helper";export function PUT(){return persist(unknown);}'},
      {path:"helper.ts",content:'export function persist(user){return user.save();}'},
    ])).coverage.flows!;
    for(const route of flows.routes){
      const saved=connected(flows).filter(item=>item.link.route_id===route.id&&item.operation.operation==="save");
      expect(saved.map(item=>item.operation.target)).toEqual(route.route==="/api/unknown"?[]:[route.route==="/api/one"?"One":"Two"]);
    }
  });
  it("recognizes a source operation in a startup callback without assigning it to an API",()=>{
    const flows=scan('User.findOne({}).then(user=>user.save());export function GET(){return "ok";}');
    expect(flows.operations.map(operation=>operation.operation)).toEqual(["findOne","save"]);
    expect(connected(flows)).toEqual([]);
  });
  it("does not label the rejected callback as a fulfilled document",()=>{
    const flows=scan('export function PUT(){return User.findOne({}).then(user=>user.save(),error=>User.deleteMany({}));}');
    expect(connected(flows).map(item=>item.operation.operation)).toEqual(["findOne","save"]);
  });
  it("preserves continuation tracing inside the restricted parser process",async()=>{
    const result=await analyzeIsolated([{path:"app/api/users/route.ts",content:setup+'export function PUT(){return User.findById(id).then(user=>user.save());}'}],0,"process",AbortSignal.timeout(15000));
    expect(connected(result.coverage.flows!).some(item=>item.operation.operation==="save")).toBe(true);
  });
});
