import {it,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {abuseScript} from '../lib/abuse-script';
import {dockerEnvironment} from '../worker/sandbox-policy';

const image='redis@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2';
const exec=promisify(execFile);
it.runIf(process.env.ABUSE_REDIS_TEST==='1')('verifies real Redis atomic admission, multi-budget accounting, TTL and fail-closed corruption handling',async()=>{
  const name=`codeatlas-abuse-test-${randomUUID()}`;
  const checks:string[]=[];
  let stage='start';
  const observations:Record<string,number|number[]>={};
  const docker=(args:string[])=>exec('docker',args,{windowsHide:true,timeout:60000,maxBuffer:1048576,env:dockerEnvironment()});
  const cli=async(...args:string[])=>(await docker(['exec',name,'redis-cli','--raw',...args])).stdout.trim();
  const evaluate=async(keys:string[],args:string[]) =>(await cli('EVAL',abuseScript,String(keys.length),...keys,...args)).split(/\r?\n/).map(Number);
  await mkdir('coverage',{recursive:true});
  try{
    await docker(['run','--detach','--pull=never','--name',name,'--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=999:999','--cpus=1','--memory=256m','--pids-limit=256','--tmpfs','/data:rw,noexec,nosuid,size=16m,mode=1777',image,'redis-server','--save','','--appendonly','no']);
    let ready=false;for(let i=0;i<20;i++){try{ready=await cli('PING')==='PONG';}catch{/* Starting the private fixture. */}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}
    expect(ready).toBe(true);
    stage='parallel-admission';
    const attempts=await Promise.all(Array.from({length:24},()=>evaluate(['parallel'],['7','60'])));
    observations.first=attempts[0];observations.allowed=attempts.filter(result=>result[0]===1).length;observations.denied=attempts.filter(result=>result[0]===0).length;
    expect(attempts.filter(result=>result[0]===1)).toHaveLength(7);expect(attempts.filter(result=>result[0]===0)).toHaveLength(17);
    expect(await cli('GET','parallel')).toBe('7');checks.push('24 concurrent clients admit exactly 7 requests');
    stage='multiple-budgets';
    for(let i=0;i<3;i++)expect(await evaluate(['a','b'],['5','60','3','60'])).toEqual([1,0]);
    expect((await evaluate(['a','b'],['5','60','3','60']))[0]).toBe(0);
    expect(await cli('GET','a')).toBe('3');expect(await cli('GET','b')).toBe('3');checks.push('denied multi-budget operations consume no other counters');
    stage='denial-expiry';
    const before=Number(await cli('PTTL','b'));await evaluate(['a','b'],['5','60','3','60']);
    expect(Number(await cli('PTTL','b'))).toBeLessThanOrEqual(before);checks.push('denials do not extend expiry');
    stage='expiry-reset';
    expect(await evaluate(['expiry'],['1','1'])).toEqual([1,0]);expect((await evaluate(['expiry'],['1','1']))[0]).toBe(0);
    await new Promise(resolve=>setTimeout(resolve,1100));expect(await evaluate(['expiry'],['1','1'])).toEqual([1,0]);checks.push('expired budgets admit requests again');
    stage='corrupt-expiry';
    await cli('SET','corrupt','3');expect(await evaluate(['corrupt'],['5','60'])).toEqual([-1,60]);checks.push('counter without expiry fails closed');
    await writeFile('coverage/abuse-redis.json',JSON.stringify({status:'passed',image,checks},null,2)+'\n');
  }catch{
    await writeFile('coverage/abuse-redis.json',JSON.stringify({status:'failed',image,stage,checks,observations,code:'ABUSE_REDIS_CHECK_FAILED'})+'\n');
    throw new Error('ABUSE_REDIS_CHECK_FAILED');
  }finally{await docker(['rm','--force',name]);}
},90000);
