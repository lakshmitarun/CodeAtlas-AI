import {it,expect} from "vitest";
import {loadNatoursFixture} from "../scripts/validate-natours-flows.mjs";
import {analyzeIsolated} from "../worker/sandbox";

// Selected source directories from one pinned commit, not the whole repository.
it.skipIf(process.env.NATOURS_FLOWS_LIVE_TEST!=="1")("connects real source-defined wrappers/factories without mixing model contexts",async()=>{
  const files=await loadNatoursFixture(true);
  const result=await analyzeIsolated(files,0,"process",AbortSignal.timeout(60000));
  const flows=result.coverage.flows!,links=flows.links.filter(link=>link.basis!=="import-reachability");
  expect(result.files).toHaveLength(23);expect(flows.routes).toHaveLength(47);expect(flows.operations).toHaveLength(46);expect(links).toHaveLength(59);
  for(const [method,address,path,line,target,operation] of [
    ["GET","/my-tours","controllers/viewsController.js",60,"Booking","find"],
    ["GET","/my-tours","controllers/viewsController.js",64,"Tour","find"],
    ["PATCH","/api/v1/users/:id","controllers/handlerFactory.js",21,"User","findByIdAndUpdate"],
    ["PATCH","/api/v1/tours/:id","controllers/handlerFactory.js",21,"Tour","findByIdAndUpdate"],
    ["POST","/api/v1/bookings/","controllers/handlerFactory.js",40,"Booking","create"],
  ] as const) {
    const route=flows.routes.find(route=>route.method===method&&route.route===address)!;
    const record=flows.operations.find(record=>record.path===path&&record.line===line&&record.target===target&&record.operation===operation)!;
    expect(record).toBeDefined();
    const link=links.find(link=>link.route_id===route.id&&link.operation_id===record.id)!;
    expect(link.trace?.[0]).toMatchObject({kind:"handler",path:"utils/catchAsync.js",line:2,end_line:4});
    expect(link.trace?.[1]).toMatchObject({kind:"call",path:"utils/catchAsync.js",line:3});
    expect(link.trace?.[2]).toMatchObject({kind:"function",path});
    expect(link.trace?.at(-1)).toMatchObject({kind:"database",path,line,name:`${target}.${operation}`});
    expect(files.find(file=>file.path===path)!.content.split(/\r\n|\r|\n/)[line-1]).toContain(`.${operation}(`);
    if(address.endsWith("/:id"))expect(links.filter(item=>item.route_id===route.id).map(item=>flows.operations.find(record=>record.id===item.operation_id)!).filter(record=>record.path==="controllers/handlerFactory.js").every(record=>record.target===target)).toBe(true);
  }
  expect(flows.routes.filter(route=>!links.some(link=>link.route_id===route.id)).map(route=>`${route.method} ${route.route}`)).toEqual(["GET /api/v1/users/logout","POST /api/v1/users/"]);
  // The real array transformation has no database call inside its callback.
  expect(files.find(file=>file.path==="controllers/viewsController.js")!.content.split(/\r\n|\r|\n/)[62]).toContain("bookings.map");
  expect(links.some(link=>link.trace?.some(step=>step.kind==="call"&&step.path==="controllers/viewsController.js"&&step.line===63))).toBe(false);
},90000);
