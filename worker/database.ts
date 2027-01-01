import pg from "pg";
import { readFileSync } from "node:fs";
import type { workerConfig } from "./contracts";
import { claimSchema, type AnalysisResult, type ClaimedJob } from "./contracts";

export const workerRoleCheckSQL=`select rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,
  exists(select 1 from pg_roles elevated where (elevated.rolsuper or elevated.rolbypassrls or elevated.rolcreaterole or elevated.rolcreatedb)
    and pg_has_role(session_user,elevated.oid,'MEMBER')) as elevated_membership,
  exists(select 1 from pg_roles other where other.rolname not in (session_user,'codeatlas_worker') and pg_has_role(session_user,other.oid,'MEMBER')) as unexpected_membership,
  exists(select 1 from pg_namespace n where n.nspname in ('public','auth','codeatlas_private') and pg_has_role(session_user,n.nspowner,'MEMBER')) as schema_owner,
  exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','auth','codeatlas_private') and pg_has_role(session_user,c.relowner,'MEMBER')) as relation_owner,
  exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','auth','codeatlas_private') and pg_has_role(session_user,p.proowner,'MEMBER')) as function_owner
  from pg_roles where rolname=session_user`;

export function database(config:ReturnType<typeof workerConfig>) {
  const url=new URL(config.url);
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  // Do not allow URL options to silently weaken certificate validation.
  url.search='';
  const supabaseHost=/\.pooler\.supabase\.com$/.test(url.hostname)||/^db\.[a-z0-9]+\.supabase\.co$/.test(url.hostname);
  const ssl=local?false:{rejectUnauthorized:true,
    ...(supabaseHost?{ca:readFileSync(new URL('./certs/supabase-ca.crt',import.meta.url),'utf8')}:{})};
  const pool=new pg.Pool({connectionString:url.toString(),max:1,connectionTimeoutMillis:5000,statement_timeout:10000,
    ssl,application_name:'codeatlas-worker'});
  pool.on('error',()=>console.error('WORKER_DATABASE_DISCONNECTED'));
  async function call<T>(name:string,args:unknown[]=[]) {
    const client=await pool.connect();
    try{
      const privileges=await client.query(workerRoleCheckSQL);
      if(!privileges.rows[0]||Object.values(privileges.rows[0]).some(Boolean))throw new Error('UNSAFE_DATABASE_ROLE');
      await client.query('set role codeatlas_worker');
      const result=await client.query(`select public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) as value`,args);
      return result.rows[0].value as T;
    } finally {client.release();}
  }
  return {
    async ready(){await call('heartbeat_analysis_job',['00000000-0000-4000-8000-000000000000','00000000-0000-4000-8000-000000000000',1]).catch((error:Error)=>{if(error.message!=='LEASE_LOST')throw error;});},
    async claim(){const value=await call<unknown>('claim_analysis_job');return value===null?null:claimSchema.parse(value);},
    heartbeat:(job:ClaimedJob,progress:number)=>call<{cancelRequested:boolean}>('heartbeat_analysis_job',[job.jobId,job.leaseToken,progress]),
    publish:(job:ClaimedJob,result:AnalysisResult)=>call<boolean>('publish_analysis_result',[job.jobId,job.leaseToken,JSON.stringify(result)]),
    finish:(job:ClaimedJob,code:string,retryable:boolean)=>call<boolean>('finish_analysis_job',[job.jobId,job.leaseToken,code,retryable]),
    close:()=>pool.end(),
  };
}
