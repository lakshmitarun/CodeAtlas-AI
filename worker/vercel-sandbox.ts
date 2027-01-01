import {Sandbox,type Session,type Command} from '@vercel/sandbox';
import {randomUUID} from 'node:crypto';
import {resultSchema,type SourceFile} from './contracts';
import {parserAssets,remoteParserRoot as root} from './parser-assets';
import {parserInputChunks,validateParserInput} from './parser-input';
import {vercelSandboxConfig} from './vercel-config';

const lifetime=180000;
const fixedEnvironment=['PATH=/usr/local/bin:/usr/bin:/bin','NODE_ENV=production','NODE_NO_WARNINGS=1'];
const privilegeArgs=['--reuid=10001','--regid=10001','--clear-groups','--no-new-privs','--bounding-set=-all','--inh-caps=-all','--ambient-caps=-all'];
const prefix=['-i',...fixedEnvironment,'timeout','--signal=KILL','130s','prlimit','--nproc=64:64','--nofile=256:256','--core=0:0','--fsize=16777216:16777216','setpriv',...privilegeArgs,'node','--permission',`--allow-fs-read=${root}`,'--max-old-space-size=256'];
type Assets=Awaited<ReturnType<typeof parserAssets>>;
let verified:{image:string;assets:Assets;region:string}|undefined;
export type VercelExecutionObserver={allocated?:(name:string)=>void;parserStarted?:()=>void};

function statusCode(error:unknown) {
  return error&&typeof error==='object'&&'response' in error?Number((error.response as {status?:number})?.status):undefined;
}
function providerError(error:unknown,signal:AbortSignal):Error {
  if(signal.aborted)return new Error('ANALYSIS_ABORTED');
  const status=statusCode(error);
  return new Error(status===402?'SANDBOX_QUOTA':status===401||status===403?'SANDBOX_AUTH_FAILED':status===429||status!==undefined&&status>=500?'SANDBOX_UNAVAILABLE':'SANDBOX_FAILED');
}
async function remove(box:Sandbox) {
  // stop is best effort; confirmed deletion also terminates all sessions.
  try{await box.stop({signal:AbortSignal.timeout(5000)});}catch{}
  try{await box.delete({deleteOrphanSnapshots:true,signal:AbortSignal.timeout(10000)});}
  catch(error){if(statusCode(error)!==404)throw new Error('SANDBOX_CLEANUP_FAILED');}
}
function assertPolicy(box:Sandbox,session:Session) {
  if(box.persistent!==false||box.architecture!=='amd64'||session.networkPolicy!=='deny-all'||session.vcpus!==1||session.memory!==2048||
    !Number.isFinite(session.timeout)||session.timeout<=0||session.timeout>lifetime||!/^[-a-zA-Z0-9_./:]+@sha256:[a-f0-9]{64}$/.test(box.image??''))throw new Error('SANDBOX_POLICY_FAILED');
}
async function withSandbox<T>(image:string,region:string,assets:Assets,signal:AbortSignal,run:(session:Session)=>Promise<T>,observer?:VercelExecutionObserver) {
  signal.throwIfAborted();
  const name=`codeatlas-parser-${randomUUID()}`;
  let box:Sandbox|undefined;
  let creationAttempted=false;
  let creationRejected=false;
  try {
    creationAttempted=true;
    box=await Sandbox.create({name,image,architecture:'amd64',persistent:false,timeout:lifetime,resources:{vcpus:1},networkPolicy:'deny-all',
      env:{},ports:[],tags:{purpose:'codeatlas-parser'},region,signal,baseUrl:'https://api.vercel.com'});
    signal.throwIfAborted();
    // Pin a specific session. Session operations never auto-resume another VM.
    const session=box.currentSession();assertPolicy(box,session);
    observer?.allocated?.(name);
    const prepare=await session.runCommand({cmd:'mkdir',args:['-p','-m','0777',root],sudo:true,signal,timeoutMs:10000});
    if(prepare.exitCode!==0)throw new Error('SANDBOX_POLICY_FAILED');
    await session.writeFiles(assets.files,{signal});
    const lock=await session.runCommand({cmd:'sh',args:['-ec',`chown -R root:root ${root}; chmod -R a-w ${root}; command -v timeout; command -v prlimit; command -v setpriv; command -v node`],sudo:true,signal,timeoutMs:10000});
    if(lock.exitCode!==0)throw new Error('SANDBOX_POLICY_FAILED');
    const value=await run(session);
    return {value,image:box.image!};
  } catch(error) {
    const status=statusCode(error);
    creationRejected=!box&&status!==undefined&&status>=400&&status<500&&![408,409].includes(status);
    const code=error instanceof Error?error.message:'';
    if(['PARSER_FAILED','RESULT_LIMIT','INVALID_PARSER_RESULT','SANDBOX_POLICY_FAILED','ANALYSIS_ABORTED'].includes(code))throw error;
    throw providerError(error,signal);
  } finally {
    if(box)await remove(box);
    else if(creationAttempted&&!creationRejected){
      // A disconnected/aborted create may still have created a VM. Recover by
      // our unique name without resuming it, and confirm cleanup before reuse.
      try {
        const found=await Sandbox.get({name,resume:false,signal:AbortSignal.timeout(10000),baseUrl:'https://api.vercel.com'});
        if(found.tags?.purpose!=='codeatlas-parser')throw new Error('SANDBOX_CLEANUP_FAILED');
        await remove(found);
      } catch(error) {
        // Even a 404 cannot rule out a delayed create after a transport loss.
        // Fail closed; the provider-enforced session lifetime bounds the VM.
        if(!(error instanceof Error&&error.message==='SANDBOX_CLEANUP_FAILED'))throw new Error('SANDBOX_CLEANUP_FAILED');
        throw error;
      }
    }
  }
}

async function commandOutput(command:Command,signal:AbortSignal) {
  let size=0;const chunks:string[]=[];
  for await(const log of command.logs({signal})) {
    size+=Buffer.byteLength(log.data);if(size>8388608)throw new Error('RESULT_LIMIT');
    if(log.stream==='stdout')chunks.push(log.data);
  }
  const result=await command.wait({signal});if(result.exitCode!==0)throw new Error('PARSER_FAILED');
  return chunks.join('');
}
async function execute(session:Session,files:SourceFile[],excludedEntries:number,signal:AbortSignal,observer?:VercelExecutionObserver) {
  const io=new AbortController();
  const combined=AbortSignal.any([signal,io.signal]);
  try {
    const command=await session.runCommand({cmd:'env',args:[...prefix,`${root}/worker/parser/main.mjs`],cwd:root,sudo:true,detached:true,stdin:true,timeoutMs:130000,signal:combined});
    observer?.parserStarted?.();
    combined.throwIfAborted();
    const send=async()=>{for(const chunk of parserInputChunks(files,excludedEntries))await command.writeStdin(chunk,{abortSignal:combined});await command.closeStdin({abortSignal:combined});};
    const [,output]=await Promise.all([send(),commandOutput(command,combined)]);
    signal.throwIfAborted();
    try{return resultSchema.parse(JSON.parse(output));}catch{throw new Error('INVALID_PARSER_RESULT');}
  } finally {io.abort();}
}

const probe=String.raw`
import fs from 'node:fs';import net from 'node:net';
const denied=()=>{try{fs.writeFileSync('/tmp/codeatlas-write','x');return false;}catch(error){return error.code==='ERR_ACCESS_DENIED';}};
const offline=await new Promise(resolve=>{const socket=net.connect({host:'1.1.1.1',port:443});socket.setTimeout(1000);socket.on('connect',()=>{socket.destroy();resolve(false)});socket.on('error',()=>resolve(true));socket.on('timeout',()=>{socket.destroy();resolve(true)});});
const status=fs.readFileSync('/proc/self/status','utf8');
const safe=process.getuid()===10001&&denied()&&offline&&process.versions.node.split('.')[0]==='24'&&/^CapEff:\s+0+$/m.test(status)&&/^NoNewPrivs:\s+1$/m.test(status)&&!['WORKER_DATABASE_URL','GITHUB_TOKEN','VERCEL_TOKEN','VERCEL_OIDC_TOKEN','VERCEL_OIDC_TOKEN_FILE'].some(key=>key in process.env);
if(!safe)process.exitCode=1;else process.stdout.write('POLICY_OK');`;

export async function checkVercelSandbox(signal:AbortSignal=AbortSignal.timeout(60000)) {
  verified=undefined;
  const config=vercelSandboxConfig();const assets=await parserAssets();
  const result=await withSandbox(config.image,config.region,assets,signal,async session=>{
    const check=await session.runCommand({cmd:'env',args:[...prefix,'--allow-fs-read=/proc/self/status','--input-type=module','-e',probe],cwd:root,sudo:true,detached:true,timeoutMs:10000,signal});
    if(await commandOutput(check,signal)!=='POLICY_OK')throw new Error('SANDBOX_POLICY_FAILED');
    const value=await execute(session,[{path:'probe.ts',content:'export const probe=1;'}],0,signal);
    if(value.files.length!==1||value.files[0].path!=='probe.ts')throw new Error('INVALID_PARSER_RESULT');
  });
  verified={image:result.image,assets,region:config.region};
  return {image:result.image,parserDigest:assets.digest};
}
export async function analyzeVercel(files:SourceFile[],excludedEntries:number,signal:AbortSignal,observer?:VercelExecutionObserver) {
  signal.throwIfAborted();validateParserInput(files,excludedEntries);
  if(!verified)throw new Error('WORKER_VERCEL_PREFLIGHT_REQUIRED');
  const {image,assets,region}=verified;
  return (await withSandbox(image,region,assets,signal,session=>execute(session,files,excludedEntries,signal,observer),observer)).value;
}
