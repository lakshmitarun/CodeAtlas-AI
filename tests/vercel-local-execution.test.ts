// Local Linux execution behind an SDK-shaped Docker transport. Not a Vercel VM test.
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {StringDecoder} from 'node:string_decoder';
import tar from 'tar-stream';
import {afterAll,describe,expect,it,vi} from 'vitest';
import {dockerEnvironment} from '../worker/sandbox-policy';

const transport=vi.hoisted(()=>({create:vi.fn(),get:vi.fn()}));
vi.mock('@vercel/sandbox',()=>({Sandbox:{create:transport.create,get:transport.get}}));
import {checkVercelSandbox,analyzeVercel} from '../worker/vercel-sandbox';

const enabled=process.env.CODEATLAS_VERCEL_LOCAL_TEST==='1';
const docker=promisify(execFile),names=new Set<string>(),checks:string[]=[];
const image='node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6';
const call=(args:string[])=>docker('docker',args,{env:dockerEnvironment(),windowsHide:true,timeout:30000,maxBuffer:65536});
async function remove(name:string) {await call(['rm','--force',name]);names.delete(name);}

transport.create.mockImplementation(async(params:{name:string;networkPolicy:string;persistent:boolean;env:object})=>{
  expect(params.networkPolicy).toBe('deny-all');expect(params.persistent).toBe(false);expect(params.env).toEqual({});
  const name=`codeatlas-vercel-local-${randomUUID()}`;names.add(name);
  await call(['run','-d','--name',name,'--label=io.codeatlas.vercel-contract=1','--network=none','--cpus=1','--memory=2g','--memory-swap=2g','--pids-limit=128','--security-opt=no-new-privileges','--entrypoint=timeout',image,'--signal=KILL','180s','sleep','infinity']);
  const session={networkPolicy:'deny-all',memory:2048,vcpus:1,timeout:180000,
    async writeFiles(files:{path:string;content:Buffer;mode:number}[],options:{signal:AbortSignal}) {
      const child=spawn('docker',['exec','-i',name,'tar','-x','-C','/'],{env:dockerEnvironment(),windowsHide:true,signal:options.signal});
      child.stdout.resume();child.stderr.resume();child.stdin.on('error',()=>{});
      const completed=new Promise<void>((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error('LOCAL_UPLOAD_FAILED')));});
      const pack=tar.pack();pack.on('error',()=>child.kill('SIGKILL'));pack.pipe(child.stdin);
      for(const file of files){expect(file.path.startsWith('/opt/codeatlas/')).toBe(true);pack.entry({name:file.path.slice(1),mode:file.mode,type:'file'},file.content);}
      pack.finalize();await completed;
    },
    async runCommand(params:{cmd:string;args:string[];detached?:boolean;signal:AbortSignal}) {
      if(!params.detached){const value=await docker('docker',['exec',name,params.cmd,...params.args],{env:dockerEnvironment(),windowsHide:true,signal:params.signal,timeout:15000,maxBuffer:65536});return {exitCode:0,stdout:async()=>value.stdout};}
      const child=spawn('docker',['exec','-i',name,params.cmd,...params.args],{env:dockerEnvironment(),windowsHide:true});
      child.stderr.resume();child.stdin.on('error',()=>{});
      const stopped=()=>child.kill('SIGKILL');params.signal.addEventListener('abort',stopped,{once:true});
      const ended=new Promise<{exitCode:number}>(resolve=>{child.on('error',()=>resolve({exitCode:1}));child.on('close',code=>{params.signal.removeEventListener('abort',stopped);resolve({exitCode:code??1});});});
      return {writeStdin:(value:string)=>new Promise<void>((resolve,reject)=>child.stdin.write(value,error=>error?reject(error):resolve())),
        closeStdin:async()=>{child.stdin.end();},wait:()=>ended,
        async *logs(){const decoder=new StringDecoder('utf8');for await(const chunk of child.stdout)yield {stream:'stdout',data:decoder.write(chunk)};const tail=decoder.end();if(tail)yield {stream:'stdout',data:tail};}};
    }};
  return {persistent:false,architecture:'amd64',image:'vercel/sandbox/node:24@sha256:'+'a'.repeat(64),currentSession:()=>session,
    stop:async()=>{await call(['stop','--time','0',name]);return {status:'stopped'};},delete:async()=>remove(name)};
});

describe.skipIf(!enabled)('Vercel adapter with real Linux parser execution',()=>{
  it('runs the actual non-root policy probe and trusted parser in an offline container',async()=>{
    vi.stubEnv('VERCEL_OIDC_TOKEN','local-test-placeholder');
    await checkVercelSandbox(AbortSignal.timeout(60000));expect(names.size).toBe(0);checks.push('real Linux policy probe and parser startup');
  },90000);
  it('streams repository text and returns exact source-linked MongoDB flows',async()=>{
    const files=[{path:'routes.js',content:"const express=require('express');const User=require('./user');const router=express.Router();\nrouter.get('/users',async(req,res)=>res.json(await User.find({})));module.exports=router;"},
      {path:'user.js',content:"const mongoose=require('mongoose');module.exports=mongoose.model('User',new mongoose.Schema({name:String}));"}];
    const result=await analyzeVercel(files,0,AbortSignal.timeout(60000));
    expect(result.coverage.flows?.routes).toEqual(expect.arrayContaining([expect.objectContaining({route:'/users',line:2})]));
    expect(result.coverage.flows?.operations.some(operation=>operation.path==='routes.js'&&operation.line===2)).toBe(true);
    expect(names.size).toBe(0);checks.push('real parser source-linked flow output and completed sandbox cleanup');
  },90000);
  it('cancels a running parser before accepting output and removes its container',async()=>{
    const stop=new AbortController();
    await expect(analyzeVercel([{path:'a.ts',content:'export const a=1;'}],0,stop.signal,{parserStarted:()=>stop.abort()})).rejects.toThrow('ANALYSIS_ABORTED');
    expect(names.size).toBe(0);checks.push('active parser cancellation and cleanup');
  },90000);
});

afterAll(async()=>{
  if(!enabled)return;
  let cleaned=true;for(const name of names){try{await remove(name);}catch{cleaned=false;}}
  vi.unstubAllEnvs();
  await mkdir('coverage',{recursive:true});await writeFile('coverage/vercel-local-execution.json',JSON.stringify({status:checks.length===3&&cleaned?'passed':'failed',providerVerified:false,transport:'local Docker SDK test double',checkedAt:new Date().toISOString(),checks},null,2)+'\n');
});
