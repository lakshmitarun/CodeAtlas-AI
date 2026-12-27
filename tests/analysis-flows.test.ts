import { describe, expect, it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { analyzeIsolated } from "../worker/sandbox";
import { resultSchema } from "../worker/contracts";

const source = (path: string, content: string) => ({ path, content });
const scan = (files: { path: string; content: string }[]) => resultSchema.parse(analyze(files));

describe("more accurate import resolution", () => {
  it("resolves JSONC aliases, ordered fallbacks, inherited config and JS-to-TS source", () => {
    const result = scan([
      source("tsconfig.base.json", '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["missing/*","src/*"]}}}'),
      source("tsconfig.json", '{// data only\n"extends":"./tsconfig.base.json",}'),
      source("src/index.ts", 'import "@/db.js"; import "./folder"; import "react"; import "node:fs"; import "./style.css";'),
      source("src/db.ts", "export {};"), source("src/folder/index.mts", "export {};"),
    ]);
    expect(result.dependencies.map((edge) => edge.target_path)).toEqual(["src/db.ts", "src/folder/index.mts"]);
    expect(result.coverage).toMatchObject({ unresolved_imports: 0, external_imports: 2, asset_imports: 1 });
  });
  it("uses the nearest package config and never resolves alias traversal outside inventory", () => {
    const result = scan([source("tsconfig.json", '{"compilerOptions":{"paths":{"@/*":["root/*"]}}}'),
      source("pkg/tsconfig.json", '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"],"escape/*":["../../outside/*"]}}}'),
      source("pkg/index.ts", 'import "@/db"; import "escape/secret"; import(value);'),
      source("pkg/src/db.ts", "export {};"), source("root/db.ts", "export {};"),
    ]);
    expect(result.dependencies.map((edge) => edge.target_path)).toEqual(["pkg/src/db.ts"]);
    expect(result.coverage.unresolved_imports).toBe(2);
  });
});

const expressFixture = [
  source("server.ts", 'import express from "express"; import users from "./routes/users"; const app = express(); app.use("/api/users", users);'),
  source("routes/users.ts", 'import { Router as MakeRouter } from "express"; import { list } from "../controllers/users"; const router=MakeRouter(); router.get("/", list); export default router;'),
  source("controllers/users.ts", 'import { prisma } from "../db"; export async function list() { return prisma.user.findMany(); } export function unused() { return prisma.secret.deleteMany(); }'),
  source("db.ts", 'import { PrismaClient } from "@prisma/client"; export const prisma = new PrismaClient();'),
];

describe("evidence-linked API and database detection", () => {
  it("detects cached CommonJS Mongoose models and document writes", () => {
    const flows = scan([
      source("models/User.js", 'const mongoose=require("mongoose"); module.exports=mongoose.models.User || mongoose.model("User", {});'),
      source("controller.js", 'const User=require("./models/User"); exports.profile=async () => { const user=await User.findById("id").select("name").exec(); await user.save(); const created=new User({}); await created.save(); return User.find({}); };'),
      source("api.js", 'const express=require("express"); const {profile}=require("./controller"); const app=express(); app.get("/profile",profile);'),
    ]).coverage.flows!;
    expect(flows.operations.map((operation) => operation.operation)).toEqual(["findById", "save", "save", "find"]);
    expect(flows.operations.every((operation) => operation.target === "User" && operation.provider === "mongoose")).toBe(true);
    expect(flows.links.filter((link) => link.basis === "handler-body")).toHaveLength(4);
  });
  it("supports nullish model fallback but rejects mismatched or arbitrary branches", () => {
    const flows = scan([
      source("models.ts", 'import mongoose from "mongoose"; export const Good=mongoose.models["User"] ?? mongoose.model("User",{}); export const Bad=mongoose.models.Admin || mongoose.model("User",{}); export const Unknown=custom || mongoose.model("User",{});'),
      source("query.ts", 'import {Good,Bad,Unknown} from "./models"; Good.find(); Bad.find(); Unknown.find();'),
    ]).coverage.flows!;
    expect(flows.operations).toHaveLength(1); expect(flows.operations[0].target).toBe("User");
  });
  it("does not infer document writes on arrays, lean results or unrelated objects", () => {
    const flows = scan([source("query.ts", 'import mongoose from "mongoose"; const User=mongoose.models.User || mongoose.model("User",{}); async function query(){const users=await User.find({}); users.save(); const plain=await User.findById("id").lean(); plain.save(); const list=await User.create([{}]); list.save(); const object={save(){}}; object.save();}')]).coverage.flows!;
    expect(flows.operations.map((operation) => operation.operation)).toEqual(["find", "findById", "create"]);
  });
  it("follows an aliased Express router mount and imported Prisma handler", () => {
    const flows = scan(expressFixture).coverage.flows!;
    expect(flows.routes).toHaveLength(1);
    expect(flows.routes[0]).toMatchObject({ method: "GET", route: "/api/users/", mounted: true, path: "routes/users.ts", handler_paths: ["controllers/users.ts"] });
    expect(flows.operations).toHaveLength(2);
    expect(flows.links).toHaveLength(1);
    expect(flows.links[0]).toMatchObject({ basis: "handler-body", confidence: "high", operation_id: flows.operations[0].id });
  });
  it("distinguishes resolved handler calls from file-reachability candidates", () => {
    const result = scan([
      source("api.ts", 'import express from "express"; import { users } from "./service"; const app=express(); app.get("/users", () => users());'),
      source("service.ts", 'import { prisma } from "./db"; export function users() { return prisma.user.findMany(); } export function unused() { return prisma.secret.deleteMany(); }'), expressFixture[3],
    ]).coverage.flows!;
    expect(result.links[0]).toMatchObject({ basis: "handler-call", confidence: "high" });
    expect(result.links[1]).toMatchObject({ basis: "import-reachability", confidence: "low" });
    expect(result.links[0].evidence).toContainEqual({ path: "api.ts", line: 1 });
  });
  it("detects Next app handlers, grouped/dynamic routes and Supabase table operations", () => {
    const flows = scan([source("src/app/(public)/api/users/[id]/route.ts", 'import { createClient } from "@supabase/supabase-js"; const db=createClient("url", "never-copy-key"); export async function GET() { return db.from("users").select("*"); }')]).coverage.flows!;
    expect(flows.routes[0]).toMatchObject({ framework: "next-app", method: "GET", route: "/api/users/[id]", mounted: true });
    expect(flows.operations[0]).toMatchObject({ provider: "supabase", target: "users", operation: "select" });
    expect(flows.links[0].basis).toBe("handler-body");
    expect(JSON.stringify(flows)).not.toContain("never-copy-key");
  });
  it("handles CommonJS routers and imported Mongoose models", () => {
    const flows = scan([
      source("app.js", 'const express=require("express"); const User=require("./User"); const app=express(); app.post("/users", async () => User.create({}));'),
      source("User.js", 'const mongoose=require("mongoose"); module.exports=mongoose.model("User", {});'),
    ]).coverage.flows!;
    expect(flows.routes[0].route).toBe("/users");
    expect(flows.operations[0]).toMatchObject({ provider: "mongoose", target: "User", operation: "create" });
    expect(flows.links).toHaveLength(1);
  });
  it("does not classify lookalikes or shadowed bindings as frameworks/clients", () => {
    const flows = scan([source("lookalikes.ts", 'import express from "express"; import { PrismaClient } from "@prisma/client"; const prisma=new PrismaClient(); const app=express(); function unrelated(app, prisma) { app.get("/fake", () => prisma.user.findMany()); } const object={from:()=>({select:()=>null})}; object.from("fake").select();')]).coverage.flows!;
    expect(flows.routes).toHaveLength(0);
    expect(flows.operations).toHaveLength(0);
  });
  it("resolves CommonJS controller objects and chained Express routes", () => {
    const flows = scan([
      source("api.js", 'const express=require("express"); const { list }=require("./controller"); const app=express(); app.route("/users").get(list).post(list);'),
      source("controller.js", 'const { PrismaClient }=require("@prisma/client"); const prisma=new PrismaClient(); function list() { return prisma.user.findMany(); } module.exports={ list };'),
    ]).coverage.flows!;
    expect(flows.routes.map((route) => route.method).sort()).toEqual(["GET", "POST"]);
    expect(flows.links.filter((link) => link.basis === "handler-body")).toHaveLength(2);
  });
  it("follows same-file helper calls but excludes unused nested functions", () => {
    const flows = scan([source("api.ts", 'import express from "express"; import { PrismaClient } from "@prisma/client"; const prisma=new PrismaClient(); const app=express(); function users(){return prisma.user.findMany();} app.get("/users", () => { function unused(){prisma.secret.deleteMany();} return users(); });')]).coverage.flows!;
    expect(flows.links).toHaveLength(1);
    expect(flows.links[0].basis).toBe("handler-call");
  });
  it("bounds cyclic router mounts, reexports and cyclic config inheritance", () => {
    const flows = scan([
      source("tsconfig.json", '{"extends":"./tsconfig.base.json"}'), source("tsconfig.base.json", '{"extends":"./tsconfig.json"}'),
      source("a.ts", 'export { router } from "./b";'), source("b.ts", 'export { router } from "./a";'),
      source("api.ts", 'import express from "express"; import { router } from "./a"; const app=express(); app.use("/api",router);'),
    ]).coverage.flows!;
    expect(flows.routes).toHaveLength(0);
  });
  it("keeps unmounted router fragments and dynamic calls explicitly uncertain", () => {
    const flows = scan([source("routes.ts", 'import { Router } from "express"; import { createClient } from "@supabase/supabase-js"; const router=Router(); router.get("/users", () => {}); router.get(dynamicPath, () => {}); const db=createClient("url","key"); db.from(table).select();')]).coverage.flows!;
    expect(flows.routes[0]).toMatchObject({ mounted: false, confidence: "medium" });
    expect(flows.unresolved_routes).toBe(1);
    expect(flows.unresolved_database_calls).toBeGreaterThan(0);
    expect(flows.operations).toHaveLength(0);
  });
  it("rejects invalid flow evidence and cross-result identifiers", () => {
    const result = analyze(expressFixture);
    result.coverage.flows!.links[0].operation_id = "missing";
    expect(resultSchema.safeParse(result).success).toBe(false);
    result.coverage.flows!.links = [];
    result.coverage.flows!.routes[0].line = 9999;
    expect(resultSchema.safeParse(result).success).toBe(false);
  });
  it("runs flow analysis in the real restricted parser process", async () => {
    const result = await analyzeIsolated(expressFixture, 0, "process", AbortSignal.timeout(10000));
    expect(result.coverage.flows?.routes).toHaveLength(1);
    expect(result.coverage.flows?.links).toHaveLength(1);
  });
});
