import 'server-only';
import {abuseScript} from './abuse-script';
import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';

export const abuseBudgets={
  request:{limit:240,seconds:60},
  import:{limit:10,seconds:3600},
  source:{limit:30,seconds:60},
  sourceHour:{limit:180,seconds:3600},
  mutation:{limit:30,seconds:60},
  callback:{limit:30,seconds:600},
  signin:{limit:20,seconds:600},
  signup:{limit:5,seconds:3600},
  recovery:{limit:5,seconds:3600},
  password:{limit:10,seconds:600},
  signout:{limit:20,seconds:60},
} as const;
export type AbuseScope=keyof typeof abuseBudgets;
export type AbuseDecision={allowed:true}|{allowed:false;status:429|503;code:'IP_RATE_LIMIT'|'ABUSE_PROTECTION_UNAVAILABLE';retryAfter:number};
type Environment=Record<string,string|undefined>;
type HeaderReader={get:(name:string)=>string|null};
const unavailable:AbuseDecision={allowed:false,status:503,code:'ABUSE_PROTECTION_UNAVAILABLE',retryAfter:60};
const denied=(retryAfter:number):AbuseDecision=>({allowed:false,status:429,code:'IP_RATE_LIMIT',retryAfter});

export function normalizeAbuseAddress(value:string){
  const ip=value.trim();
  if(ip.length>64||ip.includes('%')||!isIP(ip))throw new Error('INVALID_CLIENT_ADDRESS');
  if(isIP(ip)===4)return ip;
  const canonical=new URL(`http://[${ip}]/`).hostname.slice(1,-1);
  if(canonical.startsWith('::ffff:')){
    const words=canonical.slice(7).split(':');
    if(words.length===2){const a=parseInt(words[0],16),b=parseInt(words[1],16);return `${a>>8}.${a&255}.${b>>8}.${b&255}`;}
  }
  const halves=canonical.split('::');
  const left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];
  const words=halves.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left;
  // Group IPv6 /64 so switching interface addresses cannot reset a budget.
  return words.slice(0,4).map(word=>word.padStart(4,'0')).join(':')+'/64';
}
export function abuseIdentity(headers:HeaderReader,env:Environment){
  if(env.VERCEL==='1'){
    const ip=headers.get('x-vercel-forwarded-for');
    if(!ip)throw new Error('TRUSTED_CLIENT_ADDRESS_REQUIRED');
    return normalizeAbuseAddress(ip);
  }
  // No arbitrary forwarded headers are trusted on a directly exposed server.
  // Local requests share one budget with the same caps; there is no bypass flag.
  if(env.NODE_ENV==='development'||env.NODE_ENV==='test')return 'local-development';
  throw new Error('TRUSTED_PROXY_REQUIRED');
}
export function abuseConfiguration(env:Environment){
  const url=new URL(env.UPSTASH_REDIS_REST_URL??'');
  const token=env.UPSTASH_REDIS_REST_TOKEN??'',secret=env.ABUSE_IP_HASH_KEY??'';
  if(url.protocol!=='https:'||!/^([a-z0-9-]+\.)?upstash\.io$/.test(url.hostname)||url.hostname==='upstash.io'||url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/'||token.trim()!==token||token.length<20||token.length>2048||!/^[a-f0-9]{64}$/i.test(secret))throw new Error('INVALID_ABUSE_CONFIGURATION');
  return {url:url.origin,token,secret};
}
// Atomic check + increment for every budget. Expiry is based on Redis server
// time, not the clock of an individual serverless instance. Denials do not extend TTL.


async function boundedResult(response:Response){
  if(!response.ok||!response.body)throw new Error('LIMIT_STORE_UNAVAILABLE');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let bytes=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>4096){await reader.cancel();throw new Error('LIMIT_STORE_UNAVAILABLE');}chunks.push(value);}}
  finally{reader.releaseLock();}
  const parsed:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!parsed||typeof parsed!=='object'||!('result' in parsed)||'error' in parsed||!Array.isArray(parsed.result)||parsed.result.length!==2)throw new Error('LIMIT_STORE_UNAVAILABLE');
  const [allowed,retry]=parsed.result;
  if(allowed===1&&retry===0)return {allowed:true} as const;
  if(allowed===0&&Number.isInteger(retry)&&retry>=1&&retry<=3600)return denied(retry);
  throw new Error('LIMIT_STORE_UNAVAILABLE');
}
export function createAbuseLimiter({env,fetcher=fetch,now=Date.now}:{env:Environment;fetcher?:typeof fetch;now?:()=>number}){
  const memory=new Map<string,{count:number;expires:number}>();
  return async(scopes:readonly AbuseScope[],headers:HeaderReader):Promise<AbuseDecision>=>{
    try{
      if(!scopes.length||scopes.length>12||new Set(scopes).size!==scopes.length||scopes.some(scope=>!Object.hasOwn(abuseBudgets,scope)))return unavailable;
      const identity=abuseIdentity(headers,env);
      const local=env.VERCEL!=='1'&&(env.NODE_ENV==='development'||env.NODE_ENV==='test');
      const configured=!!(env.UPSTASH_REDIS_REST_URL||env.UPSTASH_REDIS_REST_TOKEN||env.ABUSE_IP_HASH_KEY);
      if(local&&!configured){
        const time=now();let retry=0;
        for(const scope of scopes){const entry=memory.get(scope);if(entry&&entry.expires>time&&entry.count>=abuseBudgets[scope].limit)retry=Math.max(retry,Math.ceil((entry.expires-time)/1000));}
        if(retry)return denied(retry);
        for(const scope of scopes){const entry=memory.get(scope);if(!entry||entry.expires<=time)memory.set(scope,{count:1,expires:time+abuseBudgets[scope].seconds*1000});else entry.count++;}
        return {allowed:true};
      }
      const config=abuseConfiguration(env);
      const digest=createHmac('sha256',config.secret).update(`codeatlas-ip-v1:${identity}`).digest('hex');
      const keys=scopes.map(scope=>`codeatlas:abuse:v1:{${digest}}:${scope}`);
      const args=scopes.flatMap(scope=>[String(abuseBudgets[scope].limit),String(abuseBudgets[scope].seconds)]);
      const response=await fetcher(config.url,{method:'POST',headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body:JSON.stringify(['EVAL',abuseScript,String(keys.length),...keys,...args]),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(2000)});
      return await boundedResult(response);
    }catch{return unavailable;}
  };
}
const limiter=createAbuseLimiter({env:process.env});
export const checkAbuseLimit=(scopes:readonly AbuseScope[],headers:HeaderReader)=>limiter(scopes,headers);
export function requestAbuseScopes(path:string,method:string):AbuseScope[]{
  try{path=decodeURIComponent(path).replace(/\/{2,}/g,'/');}catch{return ['request'];}
  const scopes:AbuseScope[]=['request'];
  // Collapse IDs, query strings and trailing slashes into shared operation budgets.
  if(method==='POST'&&(/^\/api\/projects\/?$/.test(path)||/^\/api\/projects\/[^/]+\/analyze\/?$/.test(path)))scopes.push('import');
  if(/^\/api\/(?:files|findings)\/[^/]+\/source\/?$/.test(path))scopes.push('source','sourceHour');
  if(path.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(method))scopes.push('mutation');
  if(path.startsWith('/auth/'))scopes.push('callback');
  return scopes;
}
