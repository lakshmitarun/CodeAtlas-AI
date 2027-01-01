import { workerConfig } from "./contracts";
import { checkSandbox } from "./sandbox";
import { database } from "./database";
import { runJob } from "./runner";
import {workerLoop} from "./lifecycle";

async function main(){
  const config=workerConfig(process.env);
  const stop=new AbortController();
  const shutdown=()=>stop.abort();
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
  const db=database(config);
  try{
    await checkSandbox(config.sandbox,stop.signal);
    let announced=false;
    await workerLoop(db,job=>runJob(job,db,config,stop.signal),stop.signal,{once:process.argv.includes('--once'),
      ready:()=>{if(!announced){console.log(config.sandbox==='vercel'?'Worker ready: Vercel Sandbox parser, one job at a time.':config.sandbox==='docker'?'Worker ready: Docker parser, one job at a time.':'Development worker ready: local parser process, no OS network isolation.');announced=true;}},
      log:event=>console.log(JSON.stringify(event))});
  }catch(error){if(!stop.signal.aborted||!(error instanceof Error)||error.message!=="WORKER_STOPPED")throw error;}
  finally{await db.close();process.removeListener('SIGINT',shutdown);process.removeListener('SIGTERM',shutdown);}
}

main().catch((error:unknown)=>{
  const message=error instanceof Error?error.message:'';
  const code=error&&typeof error==='object'&&'code' in error?String(error.code):'';
  const safeMessages:Record<string,string>={
    SELF_SIGNED_CERT_IN_CHAIN:'Worker TLS verification failed. Check the bundled Supabase CA certificate.',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE:'Worker TLS verification failed. Check the provider CA certificate.',
    '28P01':'Worker login failed. Check the codeatlas_runner password in .env.worker and URL-encode reserved characters.',
    '42501':'Worker permissions are missing. Check migration 003 and the restricted runner role.',
    '42883':'Worker database functions are missing. Apply migration 003 before starting the worker.',
    SANDBOX_CLEANUP_FAILED:'Parser cleanup could not be confirmed. Worker stopped; inspect the selected sandbox provider before restart.',
    SANDBOX_AUTH_FAILED:'Vercel Sandbox authentication failed. Check the worker project OIDC configuration.',
    SANDBOX_QUOTA:'Vercel Sandbox quota is exhausted. Check the worker project usage before restarting.',
    SANDBOX_UNAVAILABLE:'Vercel Sandbox is unavailable. Check the provider and restart the worker after recovery.',
    SANDBOX_POLICY_FAILED:'Vercel Sandbox isolation verification failed. No jobs were claimed.',
    UNSAFE_DATABASE_ROLE:'Worker login has administrative privileges, elevated membership or application ownership. Use a dedicated restricted runner login.',
  };
  // Configuration guidance is safe; database/provider diagnostics may contain
  // connection details, so never print arbitrary error messages or stack traces.
  console.error(safeMessages[code]??safeMessages[message]??(message.startsWith('Set WORKER_')||message.startsWith('WORKER_')||message.startsWith('Invalid WORKER_')||message.startsWith('Local process mode')||message.startsWith('Docker parser')?message:
    'Worker could not start. Check the worker migration, restricted login, connection settings and sandbox. No credentials were logged.'));
  process.exitCode=message==='SANDBOX_CLEANUP_FAILED'?78:1;
});
