import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FlowExplorer } from "../app/projects/[id]/flow-explorer";
import { analyze } from "../worker/parser/analyze.mjs";
import { fileHref } from "../lib/file-explorer";

const fixture = [
  {path:"api.ts", content:'import express from "express";\nimport {list} from "./service";\nconst app=express();\napp.get("/users",()=>list());'},
  {path:"service.ts", content:'import {MongoClient} from "mongodb";\nconst users=new MongoClient(uri).db().collection("users");\nexport function list(){\n return users.find({});\n}\nexport function unused(){return users.deleteMany({});}'},
];
const url = (path:string,line?:number,end?:number) => `https://github.com/example/repo/blob/${"a".repeat(40)}/${path}${line ? `#L${line}${end && end>line ? `-L${end}` : ""}` : ""}`;
describe("readable API to database presentation", () => {
  it("shows ordered call steps, MongoDB identity and exact pinned line ranges while hiding import-only candidates", () => {
    const flows = analyze(fixture).coverage.flows!;
    const html = renderToStaticMarkup(createElement(FlowExplorer,{flows,sourceUrl:url}));
    expect(html).toContain("MongoDB (native driver)");
    expect(html).toContain("Follow the source path");
    expect(html).toContain("Function definition");
    expect(html).toContain("service.ts#L3-L5");
    expect(html).toContain("service.ts#L4");
    expect(html).toContain("1 database call connected in source");
    expect(html).not.toContain("users.deleteMany");
    expect(html).toContain("Branches may prevent");
    expect(html).toContain("API to database connection");
    expect(html).toContain("API → handler → helper → database");
    expect(html).toContain("Helper function");
  });
  it("opens exact source ranges in the snapshot-pinned file viewer and keeps a GitHub alternative", () => {
    const flows = analyze(fixture).coverage.flows!;
    const snapshot = "00000000-0000-4000-8000-000000000010", file = "00000000-0000-4000-8000-000000000001";
    const html = renderToStaticMarkup(createElement(FlowExplorer, { flows, sourceUrl:url, fileUrl:(path,line,end)=>path==="service.ts"?fileHref("project",snapshot,file,line,end):undefined }));
    expect(html).toContain("view=files&amp;snapshot="+snapshot);
    expect(html).toContain("line=3&amp;end=5");
    expect(html).toContain("line=4");
    expect(html).toContain("Open service.ts:3–5 on GitHub");
    expect(html).not.toContain("Possible connection from imports · needs review");
  });
  it("supports older snapshots without inventing missing handler evidence", () => {
    const flows = analyze(fixture).coverage.flows!;
    delete flows.routes[0].handlers;
    for (const link of flows.links) delete link.trace;
    const html = renderToStaticMarkup(createElement(FlowExplorer,{flows,sourceUrl:url}));
    expect(html).toContain("Run updated analysis to see handler names and exact lines");
    expect(html).not.toContain("Follow the source path");
  });
  it("focuses the route selected by the overview without broadening its connections", () => {
    const flows=analyze(fixture).coverage.flows!;
    const html=renderToStaticMarkup(createElement(FlowExplorer,{flows,sourceUrl:url,initialRouteId:flows.routes[0].id}));
    expect(html).toContain("Showing the route selected from the overview");expect(html).toContain("Show all routes");expect(html).toContain("service.ts#L4");
    const missing=renderToStaticMarkup(createElement(FlowExplorer,{flows,sourceUrl:url,initialRouteId:"route-1999"}));
    expect(missing).not.toContain("users.find");expect(missing).toContain("Show all routes");
  });
});
