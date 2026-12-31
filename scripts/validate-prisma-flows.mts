// Public, pinned Express/Prisma source is data, never executable.
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {repositoryMetadataSchema} from "../lib/github/repository";
import {parseAnalysisLimits} from "../lib/config";
import {downloadSnapshot} from "../worker/github";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema,type SourceFile} from "../worker/contracts";

const owner="gothinkster",repo="node-express-realworld-example-app";
const commitSha="30b68e1e881462b2f4164ea09ab4c4f5699c7b0b";
const directory=new URL("../coverage/prisma-flows/",import.meta.url);
await mkdir(directory,{recursive:true});
let files:SourceFile[];
try {if(process.argv.includes("--refresh"))throw new Error("REFRESH");files=JSON.parse(await readFile(new URL("source.json",directory),"utf8"));}
catch {
  const signal=AbortSignal.timeout(60000);
  const response=await fetch(`https://api.github.com/repos/${owner}/${repo}`,{signal});
  if(!response.ok)throw new Error("PUBLIC_METADATA_UNAVAILABLE");
  const metadata=repositoryMetadataSchema.parse(await response.json());
  const snapshot=await downloadSnapshot({owner,repo,githubRepoId:metadata.id,commitSha,
    jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v16",deadlineAt:new Date(Date.now()+60000).toISOString()},parseAnalysisLimits({}),signal);
  files=snapshot.files;
  await writeFile(new URL("source.json",directory),JSON.stringify(files));
}
const result=resultSchema.parse(analyze(files)),flows=result.coverage.flows!;
const report={repository:`${owner}/${repo}`,commitSha,files:files.length,routes:flows.routes.length,operations:flows.operations.length,
  mountedRoutes:flows.routes.filter(route=>route.mounted).length,engines:[...new Set(flows.operations.map(operation=>operation.database?.engine??"unknown"))],
  sourceConnected:flows.links.filter(link=>link.basis!=="import-reachability").length,
  routesWithoutConnection:flows.routes.filter(route=>!flows.links.some(link=>link.route_id===route.id&&link.basis!=="import-reachability")).map(route=>({method:route.method,route:route.route,path:route.path,line:route.line})),
  operationsWithoutRoute:flows.operations.filter(operation=>!flows.links.some(link=>link.operation_id===operation.id&&link.basis!=="import-reachability"))};
await writeFile(new URL("result.json",directory),JSON.stringify(result,null,2));
await writeFile(new URL("report.json",directory),JSON.stringify(report,null,2));
if(process.argv.includes("--baseline"))await writeFile(new URL("baseline.json",directory),JSON.stringify(report,null,2));
console.log(JSON.stringify(process.argv.includes("--full")?report:{...report,operationsWithoutRoute:report.operationsWithoutRoute.length},null,2));

