import { z } from "zod";
import {vercelSandboxConfig} from './vercel-config';
import { parseAnalysisLimits } from "../lib/config";
import { flowAnalysisSchema } from "../lib/analysis-flow";
import { htmlRecognitionSchema } from "../lib/html-recognition";
import { coverageDetailsSchema } from "../lib/analysis-coverage";

export const safePath = z.string().min(1).max(1024).refine((path) =>
  !path.startsWith("/") && !/[\\:\x00-\x1f\x7f]/.test(path) && path.split("/").every((part) => part !== ".." && part !== "." && part.length > 0));
const line = z.number().int().min(1);
const confidence = z.enum(["high", "medium", "low"]);
export const resultSchema = z.object({
  files: z.array(z.object({ path: safePath, language: z.enum(["javascript","typescript","jsx","tsx","json","prisma"]),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/),size_bytes: z.number().int().min(0).max(262144),line_count:z.number().int().min(0) })).min(1).max(1000),
  symbols:z.array(z.object({path:safePath,kind:z.string().max(40),name:z.string().min(1).max(200),start_line:line,end_line:line})).max(20000),
  dependencies:z.array(z.object({source_path:safePath,target_path:safePath,kind:z.literal("import"),confidence,evidence_line:line})).max(20000),
  findings:z.array(z.object({path:safePath,rule_id:z.string().max(100),severity:z.enum(["info","low","medium","high","critical"]),confidence,
    category:z.string().max(40),line_start:line,line_end:line,message:z.string().max(1000),remediation:z.string().max(1000)})).max(5000),
  coverage:z.object({eligible_files:z.number().int().min(1),excluded_entries:z.number().int().min(0),unresolved_imports:z.number().int().min(0),
    frameworks:z.array(z.string().max(30)).max(10),limitations:z.array(z.string().max(300)).max(10),
    external_imports:z.number().int().nonnegative().optional(),asset_imports:z.number().int().nonnegative().optional(),flows:flowAnalysisSchema.optional(),
    escaped_json_ld:z.array(z.object({path:safePath,line_start:line,line_end:line})).max(5000).optional(),
    recognized_html:z.array(htmlRecognitionSchema).max(5000).optional(),
    details:coverageDetailsSchema.optional(),checks:z.array(z.string().min(1).max(100)).max(20).optional()}),
}).superRefine((result, ctx) => {
  const files=new Map(result.files.map((f)=>[f.path,f]));
  if(files.size!==result.files.length || result.coverage.eligible_files!==files.size) ctx.addIssue({code:"custom",message:"Invalid coverage"});
  for(const row of result.symbols) if(!files.has(row.path)||row.end_line<row.start_line||row.end_line>files.get(row.path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid symbol evidence"});
  for(const row of result.findings) if(!files.has(row.path)||row.line_end<row.line_start||row.line_end>files.get(row.path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid finding evidence"});
  for(const row of result.dependencies) if(!files.has(row.source_path)||!files.has(row.target_path)||row.evidence_line>files.get(row.source_path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid edge evidence"});
  for(const row of result.coverage.escaped_json_ld??[])if(!files.has(row.path)||row.line_end<row.line_start||row.line_end>files.get(row.path)!.line_count)ctx.addIssue({code:"custom",message:"Invalid JSON-LD evidence"});
  for(const row of result.coverage.recognized_html??[])if(!files.has(row.path)||row.line_end<row.line_start||row.line_end>files.get(row.path)!.line_count)ctx.addIssue({code:"custom",message:"Invalid HTML recognition evidence"});
  const gaps=result.coverage.details?.unresolved_imports;
  if(gaps && gaps.length!==Math.min(500,result.coverage.unresolved_imports))ctx.addIssue({code:"custom",message:"Invalid import coverage count"});
  for(const row of gaps??[])if(!files.has(row.path)||row.end_line<row.line||row.end_line>files.get(row.path)!.line_count)ctx.addIssue({code:"custom",message:"Invalid import coverage evidence"});
  const flows=result.coverage.flows;
  if(flows){
    if(flows.unresolved_database_details && flows.unresolved_database_details.length!==Math.min(500,flows.unresolved_database_calls))ctx.addIssue({code:"custom",message:"Invalid database coverage count"});
    const routes=new Set(flows.routes.map(row=>row.id)),operations=new Set(flows.operations.map(row=>row.id));
    if(routes.size!==flows.routes.length||operations.size!==flows.operations.length)ctx.addIssue({code:"custom",message:"Duplicate flow identifiers"});
    for(const operation of flows.operations)if(operation.database&&operation.provider!=="prisma")ctx.addIssue({code:"custom",message:"Invalid database provider evidence"});
    for(const row of [...flows.routes,...flows.routes.flatMap(route=>route.mount_evidence),...flows.routes.flatMap(route=>route.handlers??[]),...flows.operations,...flows.operations.flatMap(operation=>operation.database?.evidence??[]),...flows.links.flatMap(link=>link.evidence),...flows.links.flatMap(link=>link.trace??[]),...flows.unresolved_database_details??[]])
      if(!files.has(row.path)||row.line>files.get(row.path)!.line_count||row.end_line!==undefined&&(row.end_line<row.line||row.end_line>files.get(row.path)!.line_count))ctx.addIssue({code:"custom",message:"Invalid flow evidence"});
    for(const route of flows.routes)if(route.handler_paths.some(path=>!files.has(path)))ctx.addIssue({code:"custom",message:"Invalid handler evidence"});
    for(const link of flows.links)if(!routes.has(link.route_id)||!operations.has(link.operation_id))ctx.addIssue({code:"custom",message:"Invalid flow reference"});
  }
});
export type AnalysisResult=z.infer<typeof resultSchema>;
export type SourceFile={path:string;content:string};
export const claimSchema=z.object({jobId:z.uuid(),snapshotId:z.uuid(),leaseToken:z.uuid(),owner:z.string(),repo:z.string(),githubRepoId:z.coerce.number().int().positive().safe(),
  commitSha:z.string().regex(/^[a-f0-9]{40}$/),analyzerVersion:z.enum(["js-ts-v1","js-ts-v2","js-ts-v3","js-ts-v4","js-ts-v5","js-ts-v6","js-ts-v7","js-ts-v8","js-ts-v9","js-ts-v10","js-ts-v11","js-ts-v12","js-ts-v13","js-ts-v14","js-ts-v15","js-ts-v16"]),deadlineAt:z.iso.datetime({offset:true})});
export type ClaimedJob=z.infer<typeof claimSchema>;
export type Limits=ReturnType<typeof parseAnalysisLimits>;

export function workerConfig(env:Record<string,string|undefined>) {
  const value=env.WORKER_DATABASE_URL;
  if(!value) throw new Error("Set WORKER_DATABASE_URL in .env.worker using a restricted codeatlas_runner login.");
  let url:URL;
  try {url=new URL(value);} catch {throw new Error("Invalid WORKER_DATABASE_URL");}
  const user=decodeURIComponent(url.username);
  if(!["postgres:","postgresql:"].includes(url.protocol)||!/^codeatlas_runner(?:\.[a-z0-9]+)?$/.test(user)||!url.password) {
    throw new Error("WORKER_DATABASE_URL must use the restricted codeatlas_runner login, never an owner/service-role credential.");
  }
  const sandbox=env.WORKER_SANDBOX??"docker";
  if(sandbox!=="docker"&&sandbox!=="process"&&sandbox!=="vercel") throw new Error("WORKER_SANDBOX must be docker, vercel or process");
  if(env.NODE_ENV==="production"&&sandbox==="process")throw new Error("WORKER_SANDBOX must be docker or vercel in production; local process mode is development only.");
  if(sandbox==="process"&&env.WORKER_ALLOW_LOCAL_PROCESS!=="1") throw new Error("Local process mode requires WORKER_ALLOW_LOCAL_PROCESS=1; it has no OS network isolation.");
  if(sandbox==='vercel')vercelSandboxConfig(env);
  return {url,sandbox:sandbox as "docker"|"process"|"vercel",limits:parseAnalysisLimits(env),token:env.GITHUB_TOKEN};
}
