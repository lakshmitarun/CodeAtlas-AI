import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {prepareRedisSettings} from './redis-setup.mjs';

try{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const exec=promisify(execFile);
  const options={cwd:root,windowsHide:true,timeout:10000,maxBuffer:16384};
  await exec('git',['check-ignore','--no-index','--quiet','coverage/production-redis.env'],options);
  let tracked=false;
  try{await exec('git',['ls-files','--error-unmatch','coverage/production-redis.env'],options);tracked=true;}catch(error){if(error.code!==1)throw error;}
  if(tracked)throw new Error('SETUP_FILE_TRACKED');
  const result=await prepareRedisSettings(root);
  console.log(JSON.stringify({...result,key:'not displayed',networkRequests:0,activeEnvironmentChanged:false}));
}catch{console.error('REDIS_PREPARATION_FAILED: no settings or credentials were printed.');process.exitCode=1;}
