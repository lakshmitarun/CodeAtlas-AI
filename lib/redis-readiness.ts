import 'server-only';
import {randomUUID} from 'node:crypto';
import {abuseConfiguration} from './abuse-protection';
import {abuseScript} from './abuse-script';

export const redisSettingNames=['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','ABUSE_IP_HASH_KEY'] as const;
export function redisReadiness(settings:Record<string,string|undefined>){
  const missing=redisSettingNames.filter(name=>!settings[name]);
  if(missing.length)return {ready:false,code:'REDIS_SETTINGS_MISSING',missing} as const;
  try{abuseConfiguration(settings);return {ready:true} as const;}
  catch{return {ready:false,code:'REDIS_SETTINGS_INVALID'} as const;}
}
async function redisReply(response:Response){
  if(!response.ok||!response.body){void response.body?.cancel().catch(()=>{});throw new Error('REDIS_VERIFICATION_FAILED');}
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){void reader.cancel().catch(()=>{});throw new Error('REDIS_VERIFICATION_FAILED');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const body:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!body||typeof body!=='object'||'error' in body||!('result' in body)||!Array.isArray(body.result)||body.result.length!==2)throw new Error('REDIS_VERIFICATION_FAILED');
  return body.result;
}
export async function verifyProductionRedis(settings:Record<string,string|undefined>,fetcher:typeof fetch=fetch){
  // Only an explicit live command calls this. No account creation or deployment.
  try{
    const config=abuseConfiguration(settings);
    const marker=randomUUID(),keys=[`codeatlas:abuse:preflight:{${marker}}:a`,`codeatlas:abuse:preflight:{${marker}}:b`];
    const request=()=>fetcher(config.url,{method:'POST',headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body:JSON.stringify(['EVAL',abuseScript,'2',...keys,'1','60','1','60']),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3000)}).then(redisReply);
    const first=await request(),second=await request();
    if(first[0]!==1||first[1]!==0||second[0]!==0||!Number.isInteger(second[1])||second[1]<1||second[1]>60)throw new Error('REDIS_VERIFICATION_FAILED');
    return {ready:true,checks:['REST authentication','atomic Lua writes','budget denial','TTL retry'],temporaryKeyExpirySeconds:60} as const;
  }catch{return {ready:false,code:'REDIS_VERIFICATION_FAILED'} as const;}
}
