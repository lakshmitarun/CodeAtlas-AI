import { z } from "zod";
import { parseAnalysisLimits } from "../lib/config";

export const safePath = z.string().min(1).max(1024).refine((path) =>
  !path.startsWith("/") && !/[\\:\x00-\x1f\x7f]/.test(path) && path.split("/").every((part) => part !== ".." && part !== "." && part.length > 0));
const line = z.number().int().min(1);
const confidence = z.enum(["high", "medium", "low"]);
export const resultSchema = z.object({
  files: z.array(z.object({ path: safePath, language: z.enum(["javascript","typescript","jsx","tsx","json"]),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/),size_bytes: z.number().int().min(0).max(262144),line_count:z.number().int().min(0) })).min(1).max(1000),
  symbols:z.array(z.object({path:safePath,kind:z.string().max(40),name:z.string().min(1).max(200),start_line:line,end_line:line})).max(20000),
  dependencies:z.array(z.object({source_path:safePath,target_path:safePath,kind:z.literal("import"),confidence,evidence_line:line})).max(20000),
  findings:z.array(z.object({path:safePath,rule_id:z.string().max(100),severity:z.enum(["info","low","medium","high","critical"]),confidence,
    category:z.string().max(40),line_start:line,line_end:line,message:z.string().max(1000),remediation:z.string().max(1000)})).max(5000),
  coverage:z.object({eligible_files:z.number().int().min(1),excluded_entries:z.number().int().min(0),unresolved_imports:z.number().int().min(0),
    frameworks:z.array(z.string().max(30)).max(10),limitations:z.array(z.string().max(300)).max(10)}),
}).superRefine((result, ctx) => {
  const files=new Map(result.files.map((f)=>[f.path,f]));
  if(files.size!==result.files.length || result.coverage.eligible_files!==files.size) ctx.addIssue({code:"custom",message:"Invalid coverage"});
  for(const row of result.symbols) if(!files.has(row.path)||row.end_line<row.start_line||row.end_line>files.get(row.path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid symbol evidence"});
  for(const row of result.findings) if(!files.has(row.path)||row.line_end<row.line_start||row.line_end>files.get(row.path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid finding evidence"});
  for(const row of result.dependencies) if(!files.has(row.source_path)||!files.has(row.target_path)||row.evidence_line>files.get(row.source_path)!.line_count) ctx.addIssue({code:"custom",message:"Invalid edge evidence"});
});
export type AnalysisResult=z.infer<typeof resultSchema>;
export type SourceFile={path:string;content:string};
export const claimSchema=z.object({jobId:z.uuid(),snapshotId:z.uuid(),leaseToken:z.uuid(),owner:z.string(),repo:z.string(),githubRepoId:z.coerce.number().int().positive().safe(),
  commitSha:z.string().regex(/^[a-f0-9]{40}$/),analyzerVersion:z.literal("js-ts-v1"),deadlineAt:z.iso.datetime({offset:true})});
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
  if(sandbox!=="docker"&&sandbox!=="process") throw new Error("WORKER_SANDBOX must be docker or process");
  if(sandbox==="process"&&env.WORKER_ALLOW_LOCAL_PROCESS!=="1") throw new Error("Local process mode requires WORKER_ALLOW_LOCAL_PROCESS=1; it has no OS network isolation.");
  return {url,sandbox:sandbox as "docker"|"process",limits:parseAnalysisLimits(env),token:env.GITHUB_TOKEN};
}
