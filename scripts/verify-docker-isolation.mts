// Trusted deployment probes only. Downloaded repository code is never executed.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {dockerPolicyArgs,dockerEnvironment,parserImage} from '../worker/sandbox-policy';
import {checkSandbox,analyzeIsolated} from '../worker/sandbox';

const exec=promisify(execFile),checks:{name:string;status:'passed'}[]=[];
const report:{version:1;status:'passed'|'failed'|'blocked';checkedAt:string;imageId?:string;checks:typeof checks;code?:string}={version:1,status:'failed',checkedAt:new Date().toISOString(),checks};
const output=new URL('../coverage/docker-isolation.json',import.meta.url);
const docker=(args:string[],timeout=15000)=>exec('docker',args,{timeout,maxBuffer:131072,windowsHide:true,env:dockerEnvironment()});
const requireCheck=(condition:unknown,code:string)=>{if(!condition)throw new Error(code);};
const passed=(name:string)=>{checks.push({name,status:'passed'});console.log(`PASS ${name}`);};
const inspect=async(name:string)=>JSON.parse((await docker(['inspect',name])).stdout)[0];
const missing=(error:unknown)=>!!error&&typeof error==='object'&&'stderr' in error&&/No such (?:container|object)/i.test(String(error.stderr));
async function remove(name:string){try{await docker(['rm','--force',name],5000);}catch(error){if(!missing(error))throw new Error('CLEANUP_NOT_CONFIRMED');}}

async function probe(image:string,code:string,entrypoint='node',prefix:string[]=[],expectedFailure=false) {
  if(entrypoint==='node'){entrypoint='timeout';prefix=['--signal=KILL','10s','node',...prefix];}
  const name=`codeatlas-parser-${randomUUID()}`;
  try {
    const args=dockerPolicyArgs(name).filter(arg=>arg!=='--rm');args[0]='create';
    await docker([...args,`--entrypoint=${entrypoint}`,image,...prefix,'--input-type=module','-e',code]);
    const configured=await inspect(name);
    let stdout='';
    try{stdout=(await docker(['start','--attach',name],15000)).stdout;requireCheck(!expectedFailure,'EXPECTED_RESOURCE_TERMINATION');}
    catch(error){if(!expectedFailure)throw error;if(error instanceof Error&&error.message==='EXPECTED_RESOURCE_TERMINATION')throw error;}
    return {configured,completed:await inspect(name),stdout};
  } finally {await remove(name);}
}

let sentinelDirectory:string|undefined;
try {
  try {const engine=await docker(['info','--format','{{.OSType}}']);requireCheck(engine.stdout.trim()==='linux','LINUX_ENGINE_REQUIRED');}
  catch{report.status='blocked';throw new Error('DOCKER_LINUX_ENGINE_UNAVAILABLE');}
  await checkSandbox('docker');passed('startup image validation and parser smoke test');
  const image=JSON.parse((await docker(['image','inspect',parserImage])).stdout)[0];report.imageId=image.Id;
  process.env.CODEATLAS_ISOLATION_CANARY='must-not-reach-parser';
  sentinelDirectory=await mkdtemp(join(tmpdir(),'codeatlas-host-canary-'));
  const sentinel=join(sentinelDirectory,'marker');await writeFile(sentinel,'host-only-marker');
  const runtime=await probe(image.Id,String.raw`
    import fs from 'node:fs';import os from 'node:os';import net from 'node:net';import {spawn,execFileSync} from 'node:child_process';
    const status=fs.readFileSync('/proc/self/status','utf8');
    const denied=(fn,expected)=>{try{fn();return false;}catch(error){return expected.includes(error.code);}};
    const readonly=denied(()=>fs.writeFileSync('/opt/codeatlas/scratch/probe','x'),['EROFS']);
    fs.writeFileSync('/tmp/probe.sh','#!/bin/sh\nexit 0\n',{mode:0o700});
    const noexec=denied(()=>execFileSync('/tmp/probe.sh'),['EACCES']);fs.unlinkSync('/tmp/probe.sh');
    const tmpBounded=denied(()=>fs.writeFileSync('/tmp/oversize',Buffer.alloc(20*1024*1024)),['ENOSPC']);try{fs.unlinkSync('/tmp/oversize')}catch{}
    const hostFileHidden=denied(()=>fs.readFileSync(${JSON.stringify(sentinel)}),['ENOENT']);
    const socketHidden=denied(()=>fs.statSync('/var/run/docker.sock'),['ENOENT']);
    const offline=await new Promise(resolve=>{const socket=net.connect({host:'192.0.2.1',port:9});socket.setTimeout(500);socket.on('connect',()=>{socket.destroy();resolve(false)});socket.on('error',error=>resolve(['ENETUNREACH','EHOSTUNREACH'].includes(error.code)));socket.on('timeout',()=>{socket.destroy();resolve(false)});});
    const children=[],errors=[];for(let i=0;i<80;i++){const child=spawn('sleep',['5'],{stdio:'ignore'});children.push(child);child.on('error',error=>errors.push(error.code));}
    await new Promise(resolve=>setTimeout(resolve,200));for(const child of children)child.kill('SIGKILL');
    const cpu=fs.readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim().split(/\s+/).map(Number);
    console.log(JSON.stringify({uid:process.getuid(),readonly,noexec,tmpBounded,hostFileHidden,socketHidden,offline,
      cpuBounded:Number.isFinite(cpu[0])&&cpu[0]>0&&cpu[0]/cpu[1]<=1,
      memoryBounded:fs.readFileSync('/sys/fs/cgroup/memory.max','utf8').trim()==='536870912',
      pidsBounded:fs.readFileSync('/sys/fs/cgroup/pids.max','utf8').trim()==='64',
      onlyLoopback:Object.keys(os.networkInterfaces()).every(name=>name==='lo'),
      noCapabilities:/^CapEff:\s+0+$/m.test(status),noNewPrivileges:/^NoNewPrivs:\s+1$/m.test(status),seccomp:/^Seccomp:\s+2$/m.test(status),
      secretsAbsent:!['WORKER_DATABASE_URL','GITHUB_TOKEN','CODEATLAS_ISOLATION_CANARY'].some(key=>key in process.env),pidLimitEnforced:errors.includes('EAGAIN')}));
  `);
  const facts=JSON.parse(runtime.stdout),host=runtime.configured.HostConfig;
  requireCheck(host.NetworkMode==='none'&&host.IpcMode==='none'&&host.CgroupnsMode==='private'&&!host.PidMode&&host.ReadonlyRootfs===true&&host.Privileged===false&&host.Memory===536870912&&host.MemorySwap===536870912&&host.NanoCpus===1e9&&host.PidsLimit===64,'RUNTIME_LIMITS_NOT_ENFORCED');
  requireCheck(runtime.configured.Config.User==='10001:10001'&&!(host.Binds?.length)&&!runtime.configured.Mounts.some((mount:{Type:string})=>mount.Type!=='tmpfs'),'HOST_ACCESS_NOT_ISOLATED');
  requireCheck(facts.uid===10001&&Object.entries(facts).filter(([key])=>key!=='uid').every(([,value])=>value===true),'KERNEL_ISOLATION_PROBE_FAILED');
  passed('non-root, no network, read-only root, private tmpfs, noexec, no capabilities, seccomp, PID limit and no host secrets/mounts');
  const oom=await probe(image.Id,'Buffer.alloc(768*1024*1024,1);', 'node',[],true);
  requireCheck(oom.completed.State.OOMKilled===true&&oom.completed.State.ExitCode===137,'MEMORY_LIMIT_NOT_ENFORCED');passed('memory exhaustion terminates only the bounded container');
  const watchdog=await probe(image.Id,'setInterval(()=>{},1000);','timeout',['--signal=KILL','2s','node'],true);
  requireCheck(watchdog.completed.State.ExitCode===137,'CONTAINER_WATCHDOG_FAILED');passed('container watchdog terminates a stuck parser independently of the worker');
  const result=await analyzeIsolated([{path:'hostile.ts',content:'process.env.WORKER_DATABASE_URL;process.exit(99);throw new Error("never execute");'}],0,'docker',AbortSignal.timeout(15000));
  requireCheck(result.files.length===1,'REPOSITORY_DATA_EXECUTED');passed('hostile repository text is parsed as data');
  const before=new Set((await docker(['ps','-aq','--filter','label=io.codeatlas.sandbox=parser'])).stdout.trim().split(/\s+/).filter(Boolean));
  const stop=new AbortController(),content=Array.from({length:6000},(_,i)=>`const value${i}=${i};`).join('\n');
  const attempt=analyzeIsolated(Array.from({length:50},(_,i)=>({path:`file${i}.ts`,content})),0,'docker',stop.signal).then(()=>false,error=>error instanceof Error&&error.message==='ANALYSIS_ABORTED');
  let observed=false,cancelled=false;
  try {
    for(let i=0;i<30;i++) {
      const active=(await docker(['ps','-aq','--filter','label=io.codeatlas.sandbox=parser'])).stdout.trim().split(/\s+/).filter(Boolean);
      if(active.some(id=>!before.has(id))){observed=true;break;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    stop.abort();cancelled=await attempt;
  } finally {stop.abort();await attempt;}
  requireCheck(cancelled&&observed,'CANCELLATION_NOT_OBSERVED');
  const after=(await docker(['ps','-aq','--filter','label=io.codeatlas.sandbox=parser'])).stdout.trim().split(/\s+/).filter(Boolean);
  requireCheck(after.every(id=>before.has(id)),'CANCELLED_CONTAINER_REMAINS');passed('cancellation removes its named parser container');
  report.status='passed';
} catch(error) {
  const allowed=['DOCKER_LINUX_ENGINE_UNAVAILABLE','LINUX_ENGINE_REQUIRED','CLEANUP_NOT_CONFIRMED','RUNTIME_LIMITS_NOT_ENFORCED','HOST_ACCESS_NOT_ISOLATED','KERNEL_ISOLATION_PROBE_FAILED','MEMORY_LIMIT_NOT_ENFORCED','CONTAINER_WATCHDOG_FAILED','REPOSITORY_DATA_EXECUTED','CANCELLATION_NOT_OBSERVED','CANCELLED_CONTAINER_REMAINS'];
  report.code=error instanceof Error&&allowed.includes(error.message)?error.message:'DOCKER_VERIFICATION_FAILED';
  process.exitCode=1;
  console.error(`Docker release gate ${report.status}: ${report.code}. No credentials or raw runtime errors were logged.`);
} finally {
  if(sentinelDirectory){await unlink(join(sentinelDirectory,'marker')).catch(()=>{});await rmdir(sentinelDirectory).catch(()=>{});}
  await mkdir(new URL('../coverage/',import.meta.url),{recursive:true});await writeFile(output,JSON.stringify(report,null,2));
}
