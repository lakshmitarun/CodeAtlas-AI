import {z} from "zod";
import {fileFindingSchema} from "./file-explorer";

export const findingsPageSize=50;
export const findingQuerySchema=z.object({
  search:z.string().trim().max(200).regex(/^[^\x00-\x1f\x7f]*$/).default(""),
  severity:z.enum(["all","critical","high","medium","low","info"]).default("all"),
  confidence:z.enum(["all","high","medium","low"]).default("all"),
  sort:z.enum(["severity","file","rule"]).default("severity"),
  page:z.number().int().min(1).max(100).default(1),
});
export type FindingQuery=z.infer<typeof findingQuerySchema>;
export function parseFindingQuery(params:Pick<URLSearchParams,"getAll"|"get">){
  const names=["q","severity","confidence","sort","page"];
  if(names.some(name=>params.getAll(name).length>1))return findingQuerySchema.safeParse({page:0});
  const page=params.get("page")??"1";
  return findingQuerySchema.safeParse({search:params.get("q")??"",severity:params.get("severity")??"all",confidence:params.get("confidence")??"all",sort:params.get("sort")??"severity",page:/^[1-9]\d{0,2}$/.test(page)?Number(page):0});
}
export function findingQueryParams(query:FindingQuery){
  const params=new URLSearchParams();
  if(query.search)params.set("q",query.search);
  if(query.severity!=="all")params.set("severity",query.severity);
  if(query.confidence!=="all")params.set("confidence",query.confidence);
  if(query.sort!=="severity")params.set("sort",query.sort);
  if(query.page!==1)params.set("page",String(query.page));
  return params;
}
export function findingsHref(projectId:string,snapshotId:string,query:FindingQuery){
  const params=new URLSearchParams({view:"findings",snapshot:snapshotId});
  findingQueryParams(query).forEach((value,key)=>params.set(key,value));
  return `/projects/${encodeURIComponent(projectId)}?${params}`;
}
export const snapshotFindingSchema=fileFindingSchema.extend({fileId:z.uuid(),category:z.string().max(40)});
export const snapshotFindingsPageSchema=z.object({
  snapshotId:z.uuid(),commitSha:z.string().regex(/^[a-f0-9]{40}$/),findings:z.array(snapshotFindingSchema).max(findingsPageSize),
  total:z.number().int().min(0).max(5000),unfilteredTotal:z.number().int().min(0).max(5000),offset:z.number().int().min(0).max(4950).multipleOf(findingsPageSize),pageSize:z.literal(50),hasMore:z.boolean(),
  filters:findingQuerySchema.omit({page:true}),
}).superRefine((value,ctx)=>{
  if(value.total>value.unfilteredTotal||value.findings.length!==Math.max(0,Math.min(findingsPageSize,value.total-value.offset))||value.hasMore!==(value.offset+value.findings.length<value.total)||new Set(value.findings.map(row=>row.id)).size!==value.findings.length)ctx.addIssue({code:"custom",message:"Incomplete findings page"});
  for(const row of value.findings)if(row.lineEnd<row.lineStart||value.filters.severity!=="all"&&row.severity!==value.filters.severity||value.filters.confidence!=="all"&&row.confidence!==value.filters.confidence)ctx.addIssue({code:"custom",message:"Invalid finding filter evidence"});
});
export type SnapshotFindingsPage=z.infer<typeof snapshotFindingsPageSchema>;
