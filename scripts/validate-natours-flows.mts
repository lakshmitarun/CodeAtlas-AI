// A bounded source-only fixture, not a download or execution of the course repo.
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema,type SourceFile} from "../worker/contracts";

const repository="jonasschmedtmann/complete-node-bootcamp";
const commitSha="2764ef033720e0935c6994a175ebdf366829984e";
const scope="4-natours/after-section-14/";
const directory=new URL("../coverage/natours-flows/",import.meta.url);
async function boundedText(response:Response,limit:number){
  if(!response.ok||!response.body)throw new Error("PUBLIC_SOURCE_UNAVAILABLE");
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw new Error("PUBLIC_SOURCE_TOO_LARGE");chunks.push(value);}}
  finally{await reader.cancel();}
  return Buffer.concat(chunks).toString("utf8");
}
export async function loadNatoursFixture(refresh=false):Promise<SourceFile[]> {
await mkdir(directory,{recursive:true});
let files:SourceFile[];
try{if(refresh)throw new Error("REFRESH");files=JSON.parse(await readFile(new URL("source.json",directory),"utf8"));}
catch{
  const signal=AbortSignal.timeout(60000);
  const tree=JSON.parse(await boundedText(await fetch(`https://api.github.com/repos/${repository}/git/trees/${commitSha}?recursive=1`,{signal}),3*1024*1024));
  if(tree.truncated||!Array.isArray(tree.tree))throw new Error("PUBLIC_TREE_INCOMPLETE");
  const entries=tree.tree.filter((entry:{type:string;path:string;size:number})=>entry.type==="blob"&&entry.path.startsWith(scope)&&
    /^(?:app\.js|package\.json|(?:controllers|routes|models|utils)\/[A-Za-z0-9_-]+\.js)$/.test(entry.path.slice(scope.length)));
  if(!entries.length||entries.length>100||entries.some((entry:{size:number})=>!Number.isInteger(entry.size)||entry.size>262144)||entries.reduce((sum:number,entry:{size:number})=>sum+entry.size,0)>2*1024*1024)throw new Error("PUBLIC_FIXTURE_LIMIT");
  files=[];
  for(const entry of entries){
    const path=entry.path.slice(scope.length);
    const content=await boundedText(await fetch(`https://raw.githubusercontent.com/${repository}/${commitSha}/${entry.path}`,{signal}),262144);
    files.push({path,content});
  }
  await writeFile(new URL("source.json",directory),JSON.stringify(files));
}
return files;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
const files=await loadNatoursFixture(process.argv.includes("--refresh"));
const result=resultSchema.parse(analyze(files)),flows=result.coverage.flows!;
const connected=flows.links.filter(link=>link.basis!=="import-reachability");
const report={repository,commitSha,scope,files:files.length,routes:flows.routes.length,operations:flows.operations.length,sourceConnected:connected.length,
  routesWithoutConnection:flows.routes.filter(route=>!connected.some(link=>link.route_id===route.id)).map(route=>({method:route.method,route:route.route,path:route.path,line:route.line})),
  operationsWithoutRoute:flows.operations.filter(operation=>!connected.some(link=>link.operation_id===operation.id))};
await writeFile(new URL("result.json",directory),JSON.stringify(result,null,2));
await writeFile(new URL("report.json",directory),JSON.stringify(report,null,2));
if(process.argv.includes("--baseline"))await writeFile(new URL("baseline.json",directory),JSON.stringify(report,null,2));
console.log(JSON.stringify(process.argv.includes("--full")?report:{...report,operationsWithoutRoute:report.operationsWithoutRoute.length},null,2));
}
