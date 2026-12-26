import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll,afterAll,describe,it,expect,vi } from 'vitest';
import { analyze } from '../worker/parser/analyze.mjs';
import { workerConfig,claimSchema,type ClaimedJob } from '../worker/contracts';
import { runJob } from '../worker/runner';
import tar from 'tar-stream';
import { gzipSync } from 'node:zlib';

let db:PGlite;
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`create role anon nologin;create role authenticated nologin;create schema auth;create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  for(const name of ['202612250001_foundation.sql','202612250002_repository_import.sql','202612250003_analysis_worker.sql'])await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
  await db.query('insert into auth.users(id) values($1),($2)',[id(1),id(2)]);
});
afterAll(async()=>{await db?.close();});
async function transaction(run:()=>Promise<void>){await db.exec('begin');try{await run();}finally{await db.exec('rollback');}}
async function seed(user=1){
  await db.exec('reset role');
  await db.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values($1,$2,$3,'octocat','Hello-World','main')",[id(10+user),id(user),user]);
  await db.query("insert into snapshots(id,project_id,commit_sha,analyzer_version) values($1,$2,$3,'js-ts-v1')",[id(20+user),id(10+user),'a'.repeat(40)]);
  await db.query('insert into analysis_jobs(id,snapshot_id) values($1,$2)',[id(30+user),id(20+user)]);
  await db.exec('set local role codeatlas_worker');
}
type Claim={jobId:string;snapshotId:string;leaseToken:string};
async function claim(){const value=(await db.query<{job:Claim|null}>('select claim_analysis_job() as job')).rows[0].job;return value===null?null:claimSchema.parse(value);}
const result=()=>analyze([{path:'a.ts',content:'import "./b"; eval("example");'},{path:'b.ts',content:'export const b=1;'}]);

describe('leased worker queue and atomic publication',()=>{
  it('claims each job once and limits processing to three attempts',async()=>transaction(async()=>{
    await seed(1);await seed(2);
    const first=await claim(),second=await claim();expect(first?.jobId).not.toBe(second?.jobId);expect(await claim()).toBeNull();
    expect((await db.query<{attempts:number}>('select attempts from analysis_jobs')).rows.map(r=>r.attempts)).toEqual([1,1]);
  }));
  it('denies web roles worker functions and denies direct worker result mutation',async()=>{
    for(const role of ['anon','authenticated'])await expect(transaction(async()=>{await db.exec(`set local role ${role}`);await claim();})).rejects.toThrow(/permission denied/);
    await expect(transaction(async()=>{await seed();await db.exec("update analysis_jobs set status='succeeded'");})).rejects.toThrow(/permission denied/);
  });
  it('allows owners to read status but never the worker lease token',async()=>transaction(async()=>{
    await seed();await claim();await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id(1)})]);
    await db.exec('set local role authenticated');
    expect((await db.query<{status:string}>('select status from analysis_jobs')).rows[0].status).toBe('running');
    await db.exec('savepoint private_token');
    await expect(db.query('select lease_token from analysis_jobs')).rejects.toThrow(/permission denied/);
    await db.exec('rollback to savepoint private_token');
  }));
  it('publishes files, edges and findings in one transaction and marks completion',async()=>transaction(async()=>{
    await seed();const job=(await claim())!;
    await db.query('select publish_analysis_result($1,$2,$3)',[job.jobId,job.leaseToken,JSON.stringify(result())]);
    expect((await db.query<{status:string;progress:number}>('select status,progress from analysis_jobs')).rows[0]).toEqual({status:'succeeded',progress:100});
    expect((await db.query('select * from repository_files')).rows).toHaveLength(2);
    expect((await db.query('select * from dependencies')).rows).toHaveLength(1);
    expect((await db.query('select * from findings')).rows).toHaveLength(1);
    expect(await claim()).toBeNull();
  }));
  it('rolls back all result rows if any evidence reference is invalid',async()=>transaction(async()=>{
    await seed();const job=(await claim())!;const invalid=result();invalid.dependencies[0].target_path='missing.ts';
    await db.exec('savepoint result_write');
    await expect(db.query('select publish_analysis_result($1,$2,$3)',[job.jobId,job.leaseToken,JSON.stringify(invalid)])).rejects.toThrow();
    await db.exec('rollback to savepoint result_write');
    expect((await db.query('select * from repository_files')).rows).toHaveLength(0);
    expect((await db.query<{status:string}>('select status from snapshots')).rows[0].status).toBe('running');
  }));
  it('fences stale tokens when an expired lease is reclaimed',async()=>transaction(async()=>{
    await seed();const old=(await claim())!;
    await db.exec("reset role;update analysis_jobs set lease_until=now()-interval '1 second';set local role codeatlas_worker");
    expect(await claim()).toBeNull();
    await db.exec("reset role;update analysis_jobs set next_attempt_at=now()-interval '1 second';set local role codeatlas_worker");
    const fresh=(await claim())!;expect(fresh.leaseToken).not.toBe(old.leaseToken);
    expect((await db.query<{ok:boolean}>('select finish_analysis_job($1,$2,\'PARSER_FAILED\',false) as ok',[old.jobId,old.leaseToken])).rows[0].ok).toBe(false);
    await db.exec('savepoint stale_write');
    await expect(db.query('select publish_analysis_result($1,$2,$3)',[old.jobId,old.leaseToken,JSON.stringify(result())])).rejects.toThrow('LEASE_LOST');
    await db.exec('rollback to savepoint stale_write');
    await db.query('select publish_analysis_result($1,$2,$3)',[fresh.jobId,fresh.leaseToken,JSON.stringify(result())]);
  }));
  it('honors cancellation before publication and only frees a running slot when stopped',async()=>transaction(async()=>{
    await seed();const job=(await claim())!;
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:id(1)})]);
    await db.exec('set local role authenticated');await db.query('select cancel_analysis_job($1)',[job.jobId]);
    await db.exec('set local role codeatlas_worker');
    expect((await db.query<{state:{cancelRequested:boolean}}>('select heartbeat_analysis_job($1,$2,50) as state',[job.jobId,job.leaseToken])).rows[0].state.cancelRequested).toBe(true);
    await db.exec('savepoint cancellation');await expect(db.query('select publish_analysis_result($1,$2,$3)',[job.jobId,job.leaseToken,JSON.stringify(result())])).rejects.toThrow('CANCEL_REQUESTED');
    await db.exec('rollback to savepoint cancellation');await db.query("select finish_analysis_job($1,$2,'CANCEL_REQUESTED',false)",[job.jobId,job.leaseToken]);
    expect((await db.query<{status:string}>('select status from snapshots')).rows[0].status).toBe('cancelled');
    expect((await db.query('select * from repository_files')).rows).toHaveLength(0);
  }));
  it('retries transient failures with a delay and stops at the attempt cap',async()=>transaction(async()=>{
    await seed();let job=(await claim())!;
    for(let attempt=1;attempt<=3;attempt++){
      await db.query("select finish_analysis_job($1,$2,'GITHUB_UNAVAILABLE',true)",[job.jobId,job.leaseToken]);
      const state=(await db.query<{status:string;delayed:boolean}>('select status,next_attempt_at>now() as delayed from analysis_jobs')).rows[0];
      expect(state.status).toBe(attempt<3?'queued':'failed');expect(state.delayed).toBe(true);
      if(attempt<3){await db.exec("reset role;update analysis_jobs set next_attempt_at=now()-interval '1 second';set local role codeatlas_worker");job=(await claim())!;}
    }
  }));
  it('processes a downloaded snapshot through the real parser and database publisher',async()=>transaction(async()=>{
    await seed();const job=(await claim())! as ClaimedJob;
    const pack=tar.pack();pack.entry({name:'repo/a.ts'},'import "./b"; eval("data");');pack.entry({name:'repo/b.ts'},'export const b=1;');pack.finalize();
    const chunks:Buffer[]=[];for await(const chunk of pack){if(!Buffer.isBuffer(chunk))throw new Error('Invalid fixture stream');chunks.push(chunk);}
    const body=gzipSync(Buffer.concat(chunks));
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({id:1,name:'Hello-World',owner:{login:'octocat'},private:false,visibility:'public',disabled:false,default_branch:'main'})))
      .mockResolvedValueOnce(new Response(JSON.stringify({sha:'a'.repeat(40)}))).mockResolvedValueOnce(new Response(body)));
    const adapter={
      async heartbeat(current:ClaimedJob,progress:number){return(await db.query<{state:{cancelRequested:boolean}}>('select heartbeat_analysis_job($1,$2,$3) as state',[current.jobId,current.leaseToken,progress])).rows[0].state;},
      async publish(current:ClaimedJob,value:unknown){return(await db.query<{ok:boolean}>('select publish_analysis_result($1,$2,$3) as ok',[current.jobId,current.leaseToken,JSON.stringify(value)])).rows[0].ok;},
      async finish(current:ClaimedJob,code:string,retryable:boolean){return(await db.query<{ok:boolean}>('select finish_analysis_job($1,$2,$3,$4) as ok',[current.jobId,current.leaseToken,code,retryable])).rows[0].ok;},
    };
    try{
      await runJob(job,adapter,workerConfig({WORKER_DATABASE_URL:'postgres://codeatlas_runner:test@localhost/postgres',WORKER_SANDBOX:'process',WORKER_ALLOW_LOCAL_PROCESS:'1'}),new AbortController().signal);
      expect((await db.query<{status:string}>('select status from analysis_jobs')).rows[0].status).toBe('succeeded');
      expect((await db.query('select * from findings')).rows).toHaveLength(1);
    }finally{vi.unstubAllGlobals();}
  }));
});
