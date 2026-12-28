import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";

function scan(body: string, helpers = "") {
  return resultSchema.parse(analyze([{ path: "api.ts", content: [
    'import mongoose from "mongoose";',
    'import express from "express";',
    'const User=mongoose.model("User",{}), Team=mongoose.model("Team",{});',
    helpers,
    'const app=express();',
    'app.post("/users",async function updateUser(){',
    body,
    '});',
  ].join("\n") }])).coverage.flows!;
}

describe("Mongoose document provenance", () => {
  it("connects same-model lookup/create fallbacks to the exact save line", () => {
    const flows = scan(['let user=null;', 'if(condition) user=await User.findOne({});', 'if(!user) user=new User({});', 'await user.save();'].join("\n"));
    const save = flows.operations.find(operation => operation.operation === "save")!;
    expect(save).toMatchObject({ provider: "mongoose", target: "User", path: "api.ts", line: 10, end_line: 10 });
    const link = flows.links.find(link => link.operation_id === save.id)!;
    expect(link).toMatchObject({ basis: "handler-body", confidence: "high" });
    expect(link.trace?.at(-1)).toMatchObject({ kind: "database", name: "User.save", line: 10 });
  });
  it("follows helpers returning a document from one model or null", () => {
    const helpers = ['async function loadUser(){', 'if(missing) return null;', 'let user=await User.findOne({});', 'if(!user) user=await User.findById(id);', 'return user;', '}'].join("\n");
    const flows = scan('const user=await loadUser();\nawait user.save();', helpers);
    expect(flows.operations.filter(operation => operation.operation === "save")).toMatchObject([{ target: "User" }]);
    expect(flows.links.filter(link => link.basis === "handler-call")).toHaveLength(2);
    expect(flows.links.find(link => link.basis === "handler-call")?.trace).toMatchObject([
      { kind: "handler", name: "updateUser" }, { kind: "call", name: "loadUser" },
      { kind: "function", name: "loadUser", line: 4, end_line: 9 }, { kind: "database" },
    ]);
  });
  it("follows same-model document alternatives without confusing them with model constructors", () => {
    const flows = scan('const byEmail=await User.findOne({}), byId=await User.findById(id);\nlet user=byEmail || byId;\nif(!user)user=new User({});\nawait user.save();');
    expect(flows.operations.filter(operation => operation.operation === "save")).toMatchObject([{ target: "User", line: 10 }]);
  });
  it.each([
    'let user=await User.findOne({}); user=await Team.findOne({}); await user.save();',
    'let user=await User.findOne({}); user=unknown; await user.save();',
    'let user=await User.findOne({}); user=await User.findOne({}).lean(); await user.save();',
    'let user=await User.findOne({}); user=await User.find({}); await user.save();',
    'let user=await User.findOne({}); user+=unknown; await user.save();',
    'let user=await User.findOne({}); function mutate(){user=awaitUser;} await user.save();',
    'let user=await User.findOne({}); [user]=unknown; await user.save();',
    'let user=await User.findOne({}); ({value:user}=unknown); await user.save();',
    'let user=null; await user.save(); user=await User.findOne({});',
    'const user=await User.findOne({}) || await Team.findOne({}); await user.save();',
    'const user=await User.findOne({}) || unknown; await user.save();',
    'const user=User.findOne({}); await user.save();',
    'const user=await User.findOne({},null,{lean:true}); await user.save();',
    'const user=await User.findOneAndUpdate({},{},{includeResultMetadata:true}); await user.save();',
    'const user=await User.create({},{}); await user.save();',
  ])("rejects uncertain or mixed document assignments: %s", body => {
    expect(scan(body).operations.filter(operation => operation.operation === "save")).toEqual([]);
  });
  it.each([
    'async function loadUser(){if(condition)return User.findOne({});return Team.findOne({});}',
    'async function loadUser(){if(condition)return User.findOne({});return unknown;}',
    'async function loadUser(){return User.findOne({}).lean();}',
    'async function loadUser(){return User.find({});}',
  ])("does not infer a document from unsupported helper returns: %s", helpers => {
    expect(scan('const user=await loadUser();await user.save();', helpers).operations.filter(operation => operation.operation === "save")).toEqual([]);
  });
  it("requires an async document-returning helper to be awaited", () => {
    const helpers='async function loadUser(){return new User({});}';
    expect(scan('const user=loadUser();await user.save();',helpers).operations.filter(operation=>operation.operation==='save')).toEqual([]);
    expect(scan('const user=await loadUser();await user.save();',helpers).operations.filter(operation=>operation.operation==='save')).toHaveLength(1);
  });
});
