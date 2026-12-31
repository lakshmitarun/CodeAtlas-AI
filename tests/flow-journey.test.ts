import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it } from "vitest";
import { analyze } from "../worker/parser/analyze.mjs";
import { connectionJourney } from "../lib/flow-journey";
import { ConnectionJourney } from "../app/projects/[id]/connection-journey";

const files=[
  {path:"api.ts",content:'import express from "express";\nimport {list} from "./controller";\nconst app=express();\napp.get("/users",list);'},
  {path:"controller.ts",content:'import {load} from "./service";\nexport function list(){\n return load();\n}'},
  {path:"service.ts",content:'import {read} from "./db";\nexport function load(){\n return read();\n}'},
  {path:"db.ts",content:'import {MongoClient} from "mongodb";\nconst users=new MongoClient(uri).db().collection("users");\nexport function read(){\n return users.find({});\n}\nexport function unused(){return users.deleteMany({});}'},
];
function fixture(){
  const flows=analyze(files).coverage.flows!;
  const route=flows.routes[0],operation=flows.operations[0];
  return {route,operation,link:flows.links.find(link=>link.operation_id===operation.id&&link.basis!=="import-reachability")!};
}
const source=(path:string,line:number,end?:number)=>createElement("a",{href:`/source?path=${encodeURIComponent(path)}&line=${line}&end=${end??line}`},`${path}:${line}${end&&end>line?`–${end}`:""}`);

describe("visual request journey evidence",()=>{
  it("preserves route, handler and multiple helper order with paired call sites and definitions",()=>{
    const {route,operation,link}=fixture();
    const steps=connectionJourney(route,operation,link);
    expect(steps.map(step=>[step.kind,step.name])).toEqual([
      ["route","GET /users"],["handler","list"],["helper","load"],["helper","read"],["database","users.find"],
    ]);
    expect(steps[1].sources).toEqual([{label:"Function definition",path:"controller.ts",line:2,end_line:4}]);
    expect(steps[2].sources).toEqual([
      {label:"Called here: load",path:"controller.ts",line:3,end_line:3},
      {label:"Function definition",path:"service.ts",line:2,end_line:4},
    ]);
    expect(steps[3].sources).toEqual([
      {label:"Called here: read",path:"service.ts",line:3,end_line:3},
      {label:"Function definition",path:"db.ts",line:3,end_line:5},
    ]);
    expect(steps.at(-1)?.sources).toEqual([{label:"Database call",path:"db.ts",line:4,end_line:4}]);
    expect(steps.at(-1)?.explanation).toContain("Reads records");
  });
  it("does not invent helper functions for a direct handler database call",()=>{
    const flows=analyze([{path:"app/api/users/route.ts",content:'import {createClient} from "@supabase/supabase-js";\nconst db=createClient(url,key);\nexport function POST(){\n return db.from("users").insert({}).select("id");\n}'}]).coverage.flows!;
    const props={route:flows.routes[0],operation:flows.operations[0],link:flows.links[0]};
    expect(connectionJourney(props.route,props.operation,props.link).map(step=>step.kind)).toEqual(["route","handler","database"]);
    const html=renderToStaticMarkup(createElement(ConnectionJourney,{...props,source}));
    expect(html).toContain("No separate helper function was traced");
    expect(html).toContain("This write also returns the affected rows");
  });
  it("never draws an import candidate as a traced journey, even with a supplied trace",()=>{
    const {route,operation,link}=fixture();link.basis="import-reachability";
    expect(connectionJourney(route,operation,link)).toEqual([]);
    expect(renderToStaticMarkup(createElement(ConnectionJourney,{route,operation,link,source}))).toBe("");
  });
  it("shows an honest fallback for older snapshots without trace evidence",()=>{
    const {route,operation,link}=fixture();delete link.trace;
    const html=renderToStaticMarkup(createElement(ConnectionJourney,{route,operation,link,source}));
    expect(html).toContain("A detailed call path is unavailable");
    expect(html).not.toContain("API to database connection");
    expect(html).not.toContain("Connected in source");
  });
  it.each(["route","operation","end-path","end-line","start"])("does not join inconsistent evidence: %s",kind=>{
    const {route,operation,link}=fixture();
    if(kind==="route") link.route_id="other";
    if(kind==="operation") link.operation_id="other";
    if(kind==="end-path") link.trace!.at(-1)!.path="other.ts";
    if(kind==="end-line") link.trace!.at(-1)!.line=99;
    if(kind==="start") link.trace!.shift();
    expect(connectionJourney(route,operation,link)).toEqual([]);
  });
  it("preserves router mount evidence and explains an unconfirmed address",()=>{
    const {route,operation,link}=fixture();
    route.mount_evidence=[{path:"server.ts",line:12,end_line:14}];route.mounted=false;
    const first=connectionJourney(route,operation,link)[0];
    expect(first.explanation).toContain("only part of the full URL");
    expect(first.sources).toContainEqual({label:"Router mount",path:"server.ts",line:12,end_line:14});
  });
  it("does not fabricate a call-site range for an unpaired helper definition",()=>{
    const {route,operation,link}=fixture();link.trace=link.trace!.filter(step=>step.kind!=="call");
    const helper=connectionJourney(route,operation,link).find(step=>step.kind==="helper")!;
    expect(helper.sources).toHaveLength(1);
    expect(helper.explanation).toContain("separate call-site range was not recorded");
  });
  it("labels a call without a definition as a call rather than an invented helper",()=>{
    const {route,operation,link}=fixture();link.trace=link.trace!.filter(step=>step.kind!=="function");
    const steps=connectionJourney(route,operation,link);
    expect(steps.filter(step=>step.kind==="call")).toHaveLength(2);
    expect(steps.filter(step=>step.kind==="helper")).toHaveLength(0);
  });
  it("renders selectable steps, bounded navigation, hidden panels and exact evidence links",()=>{
    const props=fixture();
    const html=renderToStaticMarkup(createElement(ConnectionJourney,{...props,source}));
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('aria-controls=');
    expect(html.match(/role="region"/g)).toHaveLength(5);
    expect(html.match(/hidden=""/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Previous flow step" disabled=""');
    expect(html).toContain('aria-label="Next flow step"');
    expect(html).toContain("controller.ts&amp;line=3&amp;end=3");
    expect(html).toContain("service.ts&amp;line=2&amp;end=4");
    expect(html).toContain("Conditions, errors or runtime behavior may stop");
  });
  it("escapes repository names rather than rendering them as markup",()=>{
    const props=fixture();props.link.trace![2].name='<img src=x onerror="run()">';
    const html=renderToStaticMarkup(createElement(ConnectionJourney,{...props,source}));
    expect(html).not.toContain('<img src=x');expect(html).toContain('&lt;img');
  });
});
