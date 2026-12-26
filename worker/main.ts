import { setTimeout as pause } from "node:timers/promises";
import { workerConfig } from "./contracts";
import { checkSandbox } from "./sandbox";
import { database } from "./database";
import { runJob } from "./runner";

async function main(){
  const config=workerConfig(process.env);
  await checkSandbox(config.sandbox);
  const db=database(config);
  const stop=new AbortController();
  const shutdown=()=>stop.abort();
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
  try{
    await db.ready();
    console.log(config.sandbox==='docker'?'Worker ready: Docker parser, one job at a time.':'Development worker ready: local parser process, no OS network isolation.');
    do{
      const job=await db.claim();
      if(job)await runJob(job,db,config,stop.signal);
      if(process.argv.includes('--once'))break;
      if(!job)await pause(5000,undefined,{signal:stop.signal}).catch(()=>{});
    }while(!stop.signal.aborted);
  }finally{await db.close();process.removeListener('SIGINT',shutdown);process.removeListener('SIGTERM',shutdown);}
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
  };
  // Configuration guidance is safe; database/provider diagnostics may contain
  // connection details, so never print arbitrary error messages or stack traces.
  console.error(safeMessages[code]??(message.startsWith('Set WORKER_')||message.startsWith('WORKER_')||message.startsWith('Invalid WORKER_')||message.startsWith('Local process mode')||message.startsWith('Docker parser')?message:
    'Worker could not start. Check the worker migration, restricted login, connection settings and sandbox. No credentials were logged.'));
  process.exitCode=1;
});
