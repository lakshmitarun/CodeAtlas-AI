import {readFile,lstat} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
import {redisReadiness,redisSettingNames,verifyProductionRedis} from '../lib/redis-readiness';

try{
  const args=process.argv.slice(2);
  if(args.length>1||args.length===1&&args[0]!=='--live')throw new Error('INVALID_ARGUMENTS');
  const file=fileURLToPath(new URL('../coverage/production-redis.env',import.meta.url));
  const info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size>16384)throw new Error('INVALID_SETUP_FILE');
  const settings=parseEnv(await readFile(file,'utf8'));
  if(Object.keys(settings).some(name=>!(redisSettingNames as readonly string[]).includes(name)))throw new Error('INVALID_SETUP_FILE');
  const result=redisReadiness(settings);
  if(!result.ready){console.log(JSON.stringify({...result,values:'not displayed',networkRequests:0}));process.exitCode=1;}
  else if(args[0]==='--live'){
    const verified=await verifyProductionRedis(settings);
    console.log(JSON.stringify({...verified,values:'not displayed'}));process.exitCode=verified.ready?0:1;
  }else console.log(JSON.stringify({ready:true,check:'format only; run redis:verify to test the connection',values:'not displayed',networkRequests:0}));
}catch{console.error('REDIS_SETTINGS_CHECK_FAILED: check the private setup file; no values or provider diagnostics were printed.');process.exitCode=1;}
