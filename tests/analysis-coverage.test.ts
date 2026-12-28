import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema } from "../worker/contracts";
import { analyzeIsolated } from "../worker/sandbox";
import { AnalysisCoverage } from "../app/projects/[id]/analysis-coverage";
import { loadGraph } from "../lib/graph-data";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GraphData } from "../lib/graph";

const scan=(content:string)=>resultSchema.parse(analyze([{path:"src/index.ts",content}]));
const content = [
  'import { PrismaClient } from "@prisma/client";',
  'import { createClient } from "@supabase/supabase-js";',
  'import { MongoClient } from "mongodb";',
  'import "./missing";',
  'import "./style.css";',
  'import(runtimePath);',
  'const prisma=new PrismaClient();',
  'const supabase=createClient("PRIVATE_URL","PRIVATE_KEY");',
  'const db=new MongoClient("PRIVATE_URI").db("database");',
  'supabase.rpc("PRIVATE_RPC");',
  'supabase.from(runtimeTable).select("PRIVATE_COLUMNS");',
  'db.collection(runtimeCollection).find({privateValue:"PRIVATE_VALUE"});',
  'prisma.$queryRaw`select PRIVATE_SQL from users`;',
  'prisma.user.findMany();',
  'prisma.user.futureMethod("PRIVATE_ARG");',
  'const unrelated={find(){},rpc(){}}; unrelated.find(); unrelated.rpc();',
].join("\n");

describe("coverage evidence without source values",()=>{
  it("records exact import locations, keeps packages/assets separate and copies no import operands",()=>{
    const result=scan(content);
    expect(result.coverage).toMatchObject({unresolved_imports:2,external_imports:3,asset_imports:1});
    expect(result.coverage.details?.unresolved_imports).toEqual([
      {path:"src/index.ts",line:4,end_line:4,reason:"local-target-not-found"},
      {path:"src/index.ts",line:6,end_line:6,reason:"dynamic-specifier"},
    ]);
    expect(JSON.stringify(result.coverage.details)).not.toContain("runtimePath");
  });
  it("records bounded database gaps for known bindings without inventing operations or copying inputs",()=>{
    const flows=scan(content).coverage.flows!;
    expect(flows.operations).toHaveLength(1);
    expect(flows.operations[0]).toMatchObject({provider:"prisma",target:"user",operation:"findMany",line:14});
    expect(flows.unresolved_database_details).toEqual(expect.arrayContaining([
      {path:"src/index.ts",line:10,end_line:10,provider:"supabase",reason:"unsupported-rpc"},
      {path:"src/index.ts",line:13,end_line:13,provider:"prisma",reason:"raw-query"},
      {path:"src/index.ts",line:15,end_line:15,provider:"prisma",reason:"unsupported-method"},
    ]));
    expect(flows.unresolved_database_details?.some(gap=>gap.line===16)).toBe(false);
    expect(flows.unresolved_database_calls).toBe(flows.unresolved_database_details?.length);
    expect(JSON.stringify(flows.unresolved_database_details)).not.toContain("PRIVATE_");
  });
  it("bounds evidence samples explicitly while retaining full counters",()=>{
    const result=scan('import {createClient} from "@supabase/supabase-js";const db=createClient("","");\n'+Array.from({length:505},(_,index)=>`import(variable${index}); db.rpc("private${index}");`).join("\n"));
    expect(result.coverage.unresolved_imports).toBe(505);
    expect(result.coverage.details?.unresolved_imports).toHaveLength(500);
    expect(result.coverage.flows?.unresolved_database_calls).toBe(505);
    expect(result.coverage.flows?.unresolved_database_details).toHaveLength(500);
  });
  it("rejects forged locations, inconsistent counters and invalid ranges while accepting legacy results",()=>{
    const result=scan(content);
    result.coverage.details!.unresolved_imports[0].path="foreign.ts";
    expect(resultSchema.safeParse(result).success).toBe(false);
    result.coverage.details!.unresolved_imports[0].path="src/index.ts";
    result.coverage.flows!.unresolved_database_details![0].end_line=999;
    expect(resultSchema.safeParse(result).success).toBe(false);
    delete result.coverage.details; delete result.coverage.flows!.unresolved_database_details;
    expect(resultSchema.safeParse(result).success).toBe(true);
    const missing=scan(content);missing.coverage.unresolved_imports++;
    expect(resultSchema.safeParse(missing).success).toBe(false);
  });
  it("preserves evidence through the restricted parser child",async()=>{
    const result=await analyzeIsolated([{path:"src/index.ts",content}],4,"process",new AbortController().signal);
    expect(result.coverage.excluded_entries).toBe(4);
    expect(result.coverage.details?.unresolved_imports[0].line).toBe(4);
    expect(result.coverage.flows?.unresolved_database_details?.some(gap=>gap.line===13)).toBe(true);
  });
  it("validates gap evidence again when serving an owned graph",async()=>{
    const analysis=scan(content);
    const supabase={from(table:string){const query={select:()=>query,eq:()=>query,order:()=>query,range:async()=>({data:table==="repository_files"?[{id:"file",path:"src/index.ts",language:"typescript",line_count:16,size_bytes:100}]:[],count:table==="repository_files"?1:0,error:null})};return query;}} as unknown as SupabaseClient;
    const snapshot={id:"snapshot",commit_sha:"a".repeat(40),analyzer_version:"js-ts-v10",coverage:analysis.coverage};
    expect((await loadGraph(supabase,snapshot)).coverageDetails?.unresolved_imports).toHaveLength(2);
    analysis.coverage.flows!.unresolved_database_details![0].path="foreign.ts";
    await expect(loadGraph(supabase,snapshot)).rejects.toThrow("GRAPH_UNAVAILABLE");
  });
});

const graphFrom=(result:ReturnType<typeof scan>):GraphData=>({snapshotId:"snapshot-pinned",commitSha:"a".repeat(40),analyzerVersion:"js-ts-v10",files:result.files.map((file,index)=>({id:`file-${index}`,path:file.path,language:file.language,lineCount:file.line_count,sizeBytes:file.size_bytes})),edges:[],flows:result.coverage.flows,coverageDetails:result.coverage.details});
const render=(graph:GraphData,unresolvedImports=2)=>renderToStaticMarkup(createElement(AnalysisCoverage,{graph,projectId:"project",unresolvedImports,externalImports:3,assetImports:1,excludedEntries:9,checks:["security/raw-html"],limitations:["Static only"]}));
describe("coverage presentation",()=>{
  it("shows checked files, distinct gaps, exact pinned source links and honest connection limits",()=>{
    const html=render(graphFrom(scan(content)));
    for(const label of ["Files included","Configuration files read as data","Archive files excluded","Unresolved imports","Database calls not fully traced","Operations without a source-connected API route","not a count of all missed database calls","not security findings","line=4","line=13","snapshot=snapshot-pinned"])expect(html).toContain(label);
    expect(html).not.toContain("PRIVATE_");
  });
  it("explains absent legacy evidence rather than displaying a false zero",()=>{
    const graph=graphFrom(scan(content));delete graph.coverageDetails;delete graph.flows!.unresolved_database_details;
    const html=render(graph);
    expect(html).toContain("no source details");expect(html).toContain("without source details");expect(html).toContain("Run updated analysis");
  });
  it("distinguishes scripts, import-only candidates and routes without established handler calls",()=>{
    const result=scan('import express from "express";import {PrismaClient} from "@prisma/client";const app=express(),db=new PrismaClient();app.get("/health",()=>"ok"); function script(){db.user.findMany();}');
    const html=render(graphFrom(result),0);
    expect(html).toContain("GET /health");expect(html).toContain("prisma · user.findMany");expect(html).toContain("0 have a source-connected API handler");expect(html).toContain("may belong to scripts");
  });
  it("makes sample truncation visible and paginates the stored details",()=>{
    const result=scan(Array.from({length:505},()=>"import(variable);").join("\n"));
    const html=render(graphFrom(result),505);
    expect(html).toContain("first 500 of 505");expect(html).toContain("1–20 of 500");expect(html).not.toContain("src/index.ts:21");
  });
});
