import {mkdir,writeFile} from 'node:fs/promises';
import {Sandbox} from '@vercel/sandbox';
import {checkVercelSandbox,analyzeVercel} from '../worker/vercel-sandbox';
import {vercelSandboxConfig} from '../worker/vercel-config';

const report:{status:'passed'|'blocked'|'failed';checkedAt:string;image?:string;parserDigest?:string;checks:string[];code?:string}={status:'failed',checkedAt:new Date().toISOString(),checks:[]};
try {
  try{vercelSandboxConfig();}catch{report.status='blocked';throw new Error('VERCEL_PROJECT_AUTH_REQUIRED');}
  Object.assign(report,await checkVercelSandbox(AbortSignal.timeout(90000)));
  report.checks.push('managed VM policy, non-root credentials-free parser, network denial and startup smoke test');
  const files=[{path:'routes.js',content:"const express=require('express');const User=require('./user');const router=express.Router();router.get('/users',async(req,res)=>res.json(await User.find({})));module.exports=router;"},
    {path:'user.js',content:"const mongoose=require('mongoose');module.exports=mongoose.model('User',new mongoose.Schema({name:String}));"}];
  let name='';
  const result=await analyzeVercel(files,0,AbortSignal.timeout(120000),{allocated:value=>{name=value;}});
  if(result.files.length!==2||!result.coverage.flows?.routes.length||!result.coverage.flows.operations.length)throw new Error('FLOW_RESULT_REQUIRED');
  report.checks.push('source input streamed to trusted parser and validated source-linked flow result returned');
  async function deleted(value:string) {
    if(!value)throw new Error('SANDBOX_NAME_REQUIRED');
    try{await Sandbox.get({name:value,resume:false,signal:AbortSignal.timeout(10000),baseUrl:'https://api.vercel.com'});}
    catch(error){if(error&&typeof error==='object'&&'response' in error&&(error.response as {status?:number}).status===404)return;throw new Error('REMOTE_CLEANUP_UNCONFIRMED');}
    throw new Error('REMOTE_SANDBOX_STILL_EXISTS');
  }
  await deleted(name);report.checks.push('completed sandbox deletion confirmed independently');
  const controller=new AbortController();name='';
  let cancelled=false;
  try{await analyzeVercel(files,0,controller.signal,{allocated:value=>{name=value;},parserStarted:()=>controller.abort()});}
  catch(error){if(error instanceof Error&&error.message==='ANALYSIS_ABORTED')cancelled=true;else throw error;}
  if(!cancelled)throw new Error('CANCELLATION_REQUIRED');
  await deleted(name);report.checks.push('cancellation after parser startup deletes the sandbox without accepting results');
  report.status='passed';console.log('Vercel Sandbox checks passed. No database jobs were claimed.');
} catch(error) {
  const safe=new Set(['VERCEL_PROJECT_AUTH_REQUIRED','FLOW_RESULT_REQUIRED','SANDBOX_NAME_REQUIRED','REMOTE_CLEANUP_UNCONFIRMED','REMOTE_SANDBOX_STILL_EXISTS','CANCELLATION_REQUIRED','SANDBOX_POLICY_FAILED','SANDBOX_AUTH_FAILED','SANDBOX_QUOTA','SANDBOX_CLEANUP_FAILED','SANDBOX_UNAVAILABLE']);
  report.code=error instanceof Error&&safe.has(error.message)?error.message:'VERCEL_SANDBOX_VERIFICATION_FAILED';
  console.error(report.code);process.exitCode=1;
} finally {
  await mkdir(new URL('../coverage/',import.meta.url),{recursive:true});
  await writeFile(new URL('../coverage/vercel-sandbox.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
}
