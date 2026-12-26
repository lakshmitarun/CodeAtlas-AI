import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { resultSchema, type SourceFile } from "./contracts";

const exec=promisify(execFile);
const parserDir=fileURLToPath(new URL("./parser/",import.meta.url));
const repoRoot=fileURLToPath(new URL("../",import.meta.url));
const image="codeatlas-parser:local";
const cleanEnvironment=()=>{
  const env:NodeJS.ProcessEnv={NODE_ENV:'production',NODE_NO_WARNINGS:'1'};
  for(const key of ['PATH','SystemRoot','WINDIR'])if(process.env[key])env[key]=process.env[key];
  return env;
};

export async function checkSandbox(mode:"docker"|"process") {
  if(mode==='process') return;
  try {await exec("docker",["image","inspect",image],{timeout:10000,maxBuffer:65536,windowsHide:true});}
  catch {throw new Error("Docker parser unavailable. Start Docker and run npm run worker:build-sandbox, or configure the documented local development mode.");}
}

export async function analyzeIsolated(files:SourceFile[],excludedEntries:number,mode:"docker"|"process",signal:AbortSignal) {
  signal.throwIfAborted();
  const containerName=`codeatlas-parser-${randomUUID()}`;
  const args=mode==='docker'?["run","--rm","-i","--name",containerName,"--network=none","--read-only","--memory=512m","--memory-swap=512m","--cpus=1","--pids-limit=64",
    "--cap-drop=ALL","--security-opt=no-new-privileges","--tmpfs=/tmp:rw,noexec,nosuid,size=16m",image]:
    ["--permission",`--allow-fs-read=${parserDir}`,`--allow-fs-read=${resolve(repoRoot,'node_modules/typescript')}`,"--max-old-space-size=256",resolve(parserDir,"main.mjs")];
  const child=spawn(mode==='docker'?"docker":process.execPath,args,{cwd:parserDir,env:cleanEnvironment(),stdio:["pipe","pipe","pipe"],windowsHide:true});
  const kill=()=>child.kill("SIGKILL");
  signal.addEventListener("abort",kill,{once:true});
  try {
    if(signal.aborted){kill();throw new Error("ANALYSIS_ABORTED");}
    const result=await new Promise<string>((resolveResult,reject)=>{
      let size=0;const chunks:Buffer[]=[];
      child.on("error",()=>reject(new Error("PARSER_FAILED")));
      child.stdout.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>8388608){kill();reject(new Error("RESULT_LIMIT"));}else chunks.push(chunk);});
      // Drain bounded/ignored diagnostics. Never log parser stderr.
      child.stderr.on("data",()=>{});
      child.stdin.on("error",()=>{});
      child.on("close",(code)=>code===0?resolveResult(Buffer.concat(chunks).toString("utf8")):reject(new Error(signal.aborted?"ANALYSIS_ABORTED":"PARSER_FAILED")));
      child.stdin.end(JSON.stringify({files,excludedEntries}));
    });
    return resultSchema.parse(JSON.parse(result));
  } finally {
    signal.removeEventListener("abort",kill);
    kill();
    if(mode==='docker') await exec("docker",["rm","--force",containerName],{timeout:10000,maxBuffer:4096,windowsHide:true}).catch(()=>{});
  }
}
