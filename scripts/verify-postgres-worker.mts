// Dedicated disposable CI database only. Never point this at an application DB.
import pg from 'pg';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {analyze} from '../worker/parser/analyze.mjs';
import {claimSchema,resultSchema} from '../worker/contracts';
import {workerRoleCheckSQL} from '../worker/database';

const checks:string[]=[],clients:pg.Client[]=[];
const report:{status:'passed'|'failed'|'blocked';checks:string[];code?:string;stage?:string;failureCode?:string}={status:'failed',checks};
const passed=(name:string)=>{checks.push(name);console.log(`PASS ${name}`);};
try {
  const value=process.env.WORKER_CI_DATABASE_URL,url=new URL(value??'https://invalid');
  if(process.env.CI!=='true'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/codeatlas_worker_ci'||!['postgres:','postgresql:'].includes(url.protocol)){
    report.status='blocked';throw new Error('DISPOSABLE_CI_DATABASE_REQUIRED');
  }
  report.stage='connect';
  const admin=new pg.Client({connectionString:url.toString(),connectionTimeoutMillis:5000,statement_timeout:15000});clients.push(admin);await admin.connect();
  report.stage='empty-database-guard';
  assert.equal((await admin.query("select to_regclass('public.projects') as existing")).rows[0].existing,null);
  assert.equal((await admin.query("select to_regnamespace('auth') as existing")).rows[0].existing,null);
  assert.equal((await admin.query("select count(*)::int as total from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'")).rows[0].total,0);
  assert.equal((await admin.query("select rolname from pg_roles where rolname in ('anon','authenticated','codeatlas_worker','codeatlas_runner')")).rows.length,0);
  report.stage='auth-fixture';
  await admin.query(`create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  const directory=new URL('../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(file=>file.endsWith('.sql')).sort()){report.stage=`migration:${file}`;await admin.query(await readFile(new URL(file,directory),'utf8'));}
  report.stage='restricted-connections';
  await admin.query("alter role codeatlas_runner login password 'ephemeral-ci-only'");
  const runner=new URL(url);runner.username='codeatlas_runner';runner.password='ephemeral-ci-only';
  const workers=await Promise.all(Array.from({length:3},async()=>{
    const client=new pg.Client({connectionString:runner.toString(),connectionTimeoutMillis:5000,statement_timeout:10000});clients.push(client);await client.connect();
    const row=(await client.query(workerRoleCheckSQL)).rows[0];assert.ok(row&&!Object.values(row).some(Boolean));
    await client.query('set role codeatlas_worker');return client;
  }));passed('restricted real PostgreSQL connections and all migrations');
  const seed=async()=>{
    const user=randomUUID(),project=randomUUID(),snapshot=randomUUID(),job=randomUUID();
    await admin.query('insert into auth.users(id) values($1)',[user]);
    await admin.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values($1,$2,1,'octocat','Hello-World','main')",[project,user]);
    await admin.query("insert into snapshots(id,project_id,commit_sha,analyzer_version) values($1,$2,$3,'js-ts-v16')",[snapshot,project,'a'.repeat(40)]);
    await admin.query('insert into analysis_jobs(id,snapshot_id) values($1,$2)',[job,snapshot]);return {user,job,snapshot};
  };
  await seed();await seed();
  report.stage='parallel-claims';
  await Promise.all(workers.slice(0,2).map(client=>client.query('begin')));
  const claims=await Promise.all(workers.slice(0,2).map(async client=>claimSchema.parse((await client.query('select claim_analysis_job() as job')).rows[0].job)));
  assert.notEqual(claims[0].jobId,claims[1].jobId);
  assert.equal((await workers[2].query('select claim_analysis_job() as job')).rows[0].job,null);
  await Promise.all(workers.slice(0,2).map(client=>client.query('commit')));passed('parallel claimers skip locked jobs and do not double-claim');
  const result=resultSchema.parse(analyze([{path:'a.ts',content:'export const a=1;'}]));
  report.stage='lease-recovery';
  await workers[0].query('select publish_analysis_result($1,$2,$3)',[claims[0].jobId,claims[0].leaseToken,JSON.stringify(result)]);
  await admin.query("update analysis_jobs set lease_until=now()-interval '1 second' where id=$1",[claims[1].jobId]);
  await workers[2].query('select claim_analysis_job()');
  await admin.query('update analysis_jobs set next_attempt_at=now() where id=$1',[claims[1].jobId]);
  const fresh=claimSchema.parse((await workers[2].query('select claim_analysis_job() as job')).rows[0].job);
  assert.equal(fresh.jobId,claims[1].jobId);assert.notEqual(fresh.leaseToken,claims[1].leaseToken);
  await assert.rejects(workers[1].query('select publish_analysis_result($1,$2,$3)',[claims[1].jobId,claims[1].leaseToken,JSON.stringify(result)]));
  passed('expired lease recovery fences a stale publisher across real connections');
  const invalid={...result,dependencies:[{source_path:'a.ts',target_path:'missing.ts',kind:'import',confidence:'high',evidence_line:1}]};
  report.stage='publication-rollback';
  await assert.rejects(workers[2].query('select publish_analysis_result($1,$2,$3)',[fresh.jobId,fresh.leaseToken,JSON.stringify(invalid)]));
  assert.equal((await admin.query('select id from repository_files where snapshot_id=$1',[fresh.snapshotId])).rows.length,0);
  await workers[2].query('select publish_analysis_result($1,$2,$3)',[fresh.jobId,fresh.leaseToken,JSON.stringify(result)]);passed('publication rollback leaves no partial inventory and valid retry publishes atomically');
  report.stage='owner-cancellation';
  const cancelled=await seed(),cancelClaim=claimSchema.parse((await workers[0].query('select claim_analysis_job() as job')).rows[0].job);
  await admin.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:cancelled.user})]);await admin.query('set role authenticated');
  await admin.query('select cancel_analysis_job($1)',[cancelled.job]);await admin.query('reset role');
  assert.equal((await workers[0].query('select heartbeat_analysis_job($1,$2,50) as state',[cancelClaim.jobId,cancelClaim.leaseToken])).rows[0].state.cancelRequested,true);
  await assert.rejects(workers[0].query('select publish_analysis_result($1,$2,$3)',[cancelClaim.jobId,cancelClaim.leaseToken,JSON.stringify(result)]));
  await workers[0].query("select finish_analysis_job($1,$2,'CANCEL_REQUESTED',false)",[cancelClaim.jobId,cancelClaim.leaseToken]);
  assert.equal((await admin.query('select status from snapshots where id=$1',[cancelled.snapshot])).rows[0].status,'cancelled');passed('owner cancellation blocks publication on another connection');
  report.status='passed';
  report.stage='complete';
} catch(error) {
  const failure=error&&typeof error==='object'&&'code' in error?String(error.code):'';
  if(/^[0-9A-Z]{5}$/.test(failure))report.failureCode=failure;
  else if(failure==='ERR_ASSERTION')report.failureCode='ASSERTION_FAILED';
  report.code=report.status==='blocked'?'DISPOSABLE_CI_DATABASE_REQUIRED':'POSTGRES_WORKER_VERIFICATION_FAILED';process.exitCode=1;
  console.error(`PostgreSQL worker gate ${report.status}: ${report.code}; stage=${report.stage??'configuration'}; detail=${report.failureCode??'UNCLASSIFIED'}. No connection details were logged.`);
} finally {
  await Promise.allSettled(clients.map(client=>client.end()));
  await mkdir(new URL('../coverage/',import.meta.url),{recursive:true});await writeFile(new URL('../coverage/postgres-worker.json',import.meta.url),JSON.stringify(report,null,2));
}
