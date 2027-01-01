import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { resultSchema,type SourceFile } from "./contracts";
import {validateParserInput,parserInputChunks} from './parser-input';
import {dockerPolicyArgs,parserImage,parserEntrypoint,parserEnvironment,dockerEnvironment} from "./sandbox-policy";

const exec=promisify(execFile);
const parserDir=fileURLToPath(new URL("./parser/",import.meta.url));
const repoRoot=fileURLToPath(new URL("../",import.meta.url));
let verifiedImage:string|undefined;

export async function checkSandbox(mode:"docker"|"process"|"vercel",signal:AbortSignal=AbortSignal.timeout(60000)) {
  if(mode==='process') return;
  if(mode==='vercel'){await (await import('./vercel-sandbox')).checkVercelSandbox(signal);return;}
  try {
    const options={timeout:10000,maxBuffer:65536,windowsHide:true,env:dockerEnvironment(),signal};
    const engine=await exec("docker",["info","--format","{{.OSType}}"],options);
    if(engine.stdout.trim()!=="linux")throw new Error("LINUX_REQUIRED");
    const inspected=JSON.parse((await exec("docker",["image","inspect",parserImage],options)).stdout);
    const image=inspected?.[0];
    if(!/^sha256:[a-f0-9]{64}$/.test(image?.Id)||image.Os!=="linux"||image.Config?.User!=="10001:10001"||
      image.Config?.Labels?.["io.codeatlas.parser"]!=="1"||Object.keys(image.Config?.Volumes??{}).length||
      JSON.stringify(image.Config?.Entrypoint)!==JSON.stringify(["timeout",...parserEntrypoint]))throw new Error("UNTRUSTED_PARSER_IMAGE");
    verifiedImage=image.Id;
    const smoke=await analyzeIsolated([{path:"probe.ts",content:"export const probe=1;"}],0,"docker",AbortSignal.any([signal,AbortSignal.timeout(15000)]));
    if(smoke.files.length!==1||smoke.files[0].path!=="probe.ts")throw new Error("INVALID_SMOKE_RESULT");
  } catch(error) {
    verifiedImage=undefined;
    if(error instanceof Error&&error.message==="SANDBOX_CLEANUP_FAILED")throw error;
    if(signal.aborted)throw new Error("WORKER_STOPPED");
    throw new Error("Docker parser unavailable or isolation preflight failed. Use a Linux Docker engine and rebuild with npm run worker:build-sandbox. Production never falls back to process mode.");
  }
}

export async function analyzeIsolated(files:SourceFile[],excludedEntries:number,mode:"docker"|"process"|"vercel",signal:AbortSignal) {
  signal.throwIfAborted();
  validateParserInput(files,excludedEntries);
  if(mode==='vercel')return (await import('./vercel-sandbox')).analyzeVercel(files,excludedEntries,signal);
  if(mode==="docker"&&!verifiedImage)throw new Error("Docker parser requires a successful isolation preflight.");
  const containerName=`codeatlas-parser-${randomUUID()}`;
  const args=mode==='docker'?[...dockerPolicyArgs(containerName),"--entrypoint=timeout",verifiedImage!,...parserEntrypoint]:
    ["--permission",`--allow-fs-read=${parserDir}`,`--allow-fs-read=${resolve(repoRoot,'node_modules/typescript')}`,"--max-old-space-size=256",resolve(parserDir,"main.mjs")];
  const child=spawn(mode==='docker'?"docker":process.execPath,args,{cwd:parserDir,env:mode==="docker"?dockerEnvironment():parserEnvironment(),stdio:["pipe","pipe","pipe"],windowsHide:true});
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
      // Stream one bounded file at a time; control-character escaping must not
      // create a second repository-sized JSON string in the credentialed worker.
      const send=async()=>{
        const write=(value:string)=>new Promise<void>((done,failed)=>child.stdin.write(value,error=>error?failed(error):done()));
        for(const chunk of parserInputChunks(files,excludedEntries))await write(chunk);
        child.stdin.end();
      };
      void send().catch(()=>{kill();reject(new Error(signal.aborted?"ANALYSIS_ABORTED":"PARSER_FAILED"));});
    });
    try{return resultSchema.parse(JSON.parse(result));}catch{throw new Error("INVALID_PARSER_RESULT");}
  } finally {
    signal.removeEventListener("abort",kill);
    kill();
    if(mode==='docker') {
      try{await exec("docker",["rm","--force",containerName],{timeout:5000,maxBuffer:4096,windowsHide:true,env:dockerEnvironment()});}
      catch(error){
        // --rm normally removes an exited container before this command. Other
        // cleanup failures stop the worker; do not silently keep claiming jobs.
        if(!error||typeof error!=="object"||!("stderr" in error)||!/No such (?:container|object)/i.test(String(error.stderr)))throw new Error("SANDBOX_CLEANUP_FAILED");
      }
    }
  }
}
