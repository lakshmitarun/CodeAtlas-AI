import {workerConfig} from '../worker/contracts';
import {checkSandbox} from '../worker/sandbox';
import {database} from '../worker/database';

let db:ReturnType<typeof database>|undefined;
try {
  const config=workerConfig({...process.env,NODE_ENV:'production'});
  await checkSandbox(config.sandbox);
  db=database(config);await db.ready();
  console.log(JSON.stringify({event:'worker_preflight_passed',parser:config.sandbox,database:'restricted-login',jobsClaimed:0}));
} catch(error) {
  console.error('Production preflight failed. Check the selected sandbox provider, restricted database login, verified TLS and worker migrations. No jobs were claimed or credentials logged.');
  process.exitCode=error instanceof Error&&error.message==='SANDBOX_CLEANUP_FAILED'?78:1;
} finally {try{await db?.close();}catch{console.error('Worker preflight database close failed. No credentials were logged.');process.exitCode??=1;}}
