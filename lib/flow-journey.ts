import type { FlowAnalysis } from "./analysis-flow";
import { databaseAccessLabel, explainDatabaseOperation } from "./explanations";

type Route = FlowAnalysis["routes"][number];
type Operation = FlowAnalysis["operations"][number];
type Connection = FlowAnalysis["links"][number];
export type JourneySource = { label:string; path:string; line:number; end_line?:number };
export type JourneyStep = {
  kind:"route"|"handler"|"helper"|"call"|"database";
  label:string; name:string; explanation:string; sources:JourneySource[];
};

// Present recorded evidence in order. Never fill a missing call path with import
// reachability or infer a helper's business purpose from its function name.
export function connectionJourney(route:Route, operation:Operation, link:Connection):JourneyStep[] {
  const trace=link.trace;
  if(link.basis==="import-reachability" || link.route_id!==route.id || link.operation_id!==operation.id ||
      !trace || trace[0]?.kind!=="handler" || trace.at(-1)?.kind!=="database") return [];
  const database=trace.at(-1)!;
  if(database.path!==operation.path || database.line!==operation.line) return [];
  const steps:JourneyStep[]=[{kind:"route",label:"API route",name:`${route.method} ${route.route}`,
    explanation:route.mounted ? "This API address is registered to receive requests. Follow the recorded code path below to see how this database call is reached." :
      "This router path was found, but its parent address could not be confirmed. The displayed address may be only part of the full URL.",
    sources:[{label:"Route registration",path:route.path,line:route.line,end_line:route.end_line},
      ...route.mount_evidence.map(mount=>({label:"Router mount",...mount}))]}];
  for(let index=0;index<trace.length;index++) {
    const step=trace[index];
    const evidence={path:step.path,line:step.line,end_line:step.end_line};
    if(step.kind==="database") {
      steps.push({kind:"database",label:"Database operation",name:`${operation.target}.${operation.operation}`,
        explanation:`${explainDatabaseOperation(operation.provider,operation.target,operation.operation)} ${databaseAccessLabel(operation.provider,operation.database)}.${operation.database?" The engine is identified from repository configuration; a live database connection was not tested.":""}${operation.returns_rows ? " This write also returns the affected rows." : ""}`,
        sources:[{label:"Database call",path:operation.path,line:operation.line,end_line:operation.end_line},...(operation.database?.evidence??[]).map(ref=>({label:"Database configuration",...ref}))]});
    } else if(step.kind==="handler") {
      steps.push({kind:"handler",label:"Handler / middleware",name:step.name,
        explanation:"This registered handler or middleware is the starting function for this recorded path. Review its conditions and checks to understand when it continues.",
        sources:[{label:"Function definition",...evidence}]});
    } else if(step.kind==="call" && trace[index+1]?.kind==="function") {
      const definition=trace[++index];
      steps.push({kind:"helper",label:"Helper function",name:definition.name,
        explanation:`The preceding function calls ${step.name}. The analyzer resolved that call to this helper definition. Read the call and the definition together to see how work is passed along.`,
        sources:[{label:`Called here: ${step.name}`, ...evidence}, {label:"Function definition",path:definition.path,line:definition.line,end_line:definition.end_line}]});
    } else {
      steps.push({kind:step.kind==="function"?"helper":"call",label:step.kind==="function"?"Helper function":"Function call",name:step.name,
        explanation:step.kind==="function" ? "This helper definition appears in the recorded path. A separate call-site range was not recorded for this step." :
          "This call appears in the recorded path. A separate function definition was not recorded for this step.",
        sources:[{label:step.kind==="function"?"Function definition":"Called here",...evidence}]});
    }
  }
  return steps;
}
