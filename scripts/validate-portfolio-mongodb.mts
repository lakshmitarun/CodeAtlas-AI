// Pinned public source is data: download and parse it, never import or execute it.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parseAnalysisLimits } from "../lib/config";
import { repositoryMetadataSchema } from "../lib/github/repository";
import { downloadSnapshot } from "../worker/github";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema, type SourceFile } from "../worker/contracts";

const owner="lakshmitarun",repo="tarun-3d-portfolio",commitSha="c755db55899d7beb079af7fe44b727f5766266bf";
const directory=new URL("../coverage/portfolio-mongodb/",import.meta.url);
await mkdir(directory,{recursive:true});
let files:SourceFile[];
try { files=JSON.parse(await readFile(new URL("source.json",directory),"utf8")); }
catch {
  const signal=AbortSignal.timeout(60000);
  const response=await fetch(`https://api.github.com/repos/${owner}/${repo}`,{signal});
  if(!response.ok)throw new Error("PUBLIC_METADATA_UNAVAILABLE");
  const metadata=repositoryMetadataSchema.parse(await response.json());
  const source=await downloadSnapshot({owner,repo,githubRepoId:metadata.id,commitSha,jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v11",deadlineAt:new Date(Date.now()+60000).toISOString()},parseAnalysisLimits({}),signal);
  files=source.files;await writeFile(new URL("source.json",directory),JSON.stringify(files));
}
const result=resultSchema.parse(analyze(files));
await writeFile(new URL("result.json",directory),JSON.stringify(result,null,2));
const flows=result.coverage.flows!;
const report={commitSha,files:files.length,routes:flows.routes.length,operations:flows.operations.length,sourceConnected:flows.links.filter(link=>link.basis!=="import-reachability").length,
  evidence:flows.operations.map(operation=>({path:operation.path,line:operation.line,endLine:operation.end_line,collection:operation.target,operation:operation.operation,sourceConnected:flows.links.some(link=>link.operation_id===operation.id&&link.basis!=="import-reachability")}))};
await writeFile(new URL("report.json",directory),JSON.stringify(report,null,2));
console.log(JSON.stringify(process.argv.includes("--full")?report:{commitSha,files:files.length,routes:report.routes,operations:report.operations,sourceConnected:report.sourceConnected},null,2));
if(process.argv.includes("--source"))for(const path of ["lib/mongodb.ts","lib/contact-store.ts","app/api/contact/route.ts"]) {
  const file=files.find(file=>file.path===path);
  if(file)console.log(`${path}\n${file.content.split(/\r\n|\r|\n/).map((line,index)=>`${index+1}: ${line}`).join("\n")}`);
}
