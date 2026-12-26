import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let db: PGlite;
const userId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema public,auth to anon,authenticated; grant execute on function auth.jwt(),auth.uid() to anon,authenticated;`);
  for (const name of ["202612250001_foundation.sql", "202612250002_repository_import.sql"]) {
    await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  for (let i = 1; i <= 25; i++) await db.query("insert into auth.users(id) values($1)", [userId(i)]);
});
afterAll(async () => { await db?.close(); });

async function caller(n: number, anonymous = false) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId(n), is_anonymous: anonymous })]);
  await db.exec("set local role authenticated");
}
async function transaction(run: () => Promise<void>) {
  await db.exec("begin");
  try { await run(); } finally { await db.exec("rollback"); }
}
async function ticket() {
  return (await db.query<{ id: string }>("select public.reserve_repository_import() as id")).rows[0].id;
}
type Imported = { projectId: string; snapshotId: string; jobId: string; status: string; reused: boolean };
async function enqueue(repoId = 100, commit = "a".repeat(40), token?: string) {
  return (await db.query<{ result: Imported }>("select public.import_repository($1,$2,'octocat','Hello-World','main',$3) as result", [token ?? await ticket(), repoId, commit])).rows[0].result;
}

describe("atomic owner-scoped repository import", () => {
  it("creates a pinned project/snapshot/job and reuses an identical request", async () => transaction(async () => {
    await caller(1);
    const first = await enqueue();
    expect(first).toMatchObject({ status: "queued", reused: false });
    expect(await enqueue()).toEqual({ ...first, reused: true });
    for (const table of ["projects", "snapshots", "analysis_jobs"]) expect((await db.query(`select * from ${table}`)).rows).toHaveLength(1);
    const job = await db.query<{ user_id: string }>("select user_id from analysis_jobs");
    expect(job.rows[0].user_id).toBe(userId(1));
    await caller(2);
    for (const table of ["projects", "snapshots", "analysis_jobs"]) expect((await db.query(`select * from ${table}`)).rows).toHaveLength(0);
    const own = await enqueue();
    expect(own.projectId).not.toBe(first.projectId);
  }));
  it("denies direct result/job writes and access to private quotas", async () => {
    for (const sql of ["insert into projects default values", "insert into analysis_jobs default values", "select * from codeatlas_private.import_tickets"]) {
      await expect(transaction(async () => { await caller(1); await db.exec(sql); })).rejects.toThrow(/permission denied/);
    }
  });
  it("allows only one active job per user and rolls back a rejected second project", async () => {
    await expect(transaction(async () => { await caller(1); await enqueue(); await enqueue(101); })).rejects.toThrow("ACTIVE_JOB_EXISTS");
    expect((await db.query("select id from projects")).rows).toHaveLength(0);
  });
  it("lets an owner cancel a queued job, then import a different repo", async () => transaction(async () => {
    await caller(1);
    const first = await enqueue();
    await caller(2);
    expect((await db.query<{ result: boolean }>("select cancel_analysis_job($1) as result", [first.jobId])).rows[0].result).toBe(false);
    await caller(1);
    expect((await db.query<{ result: boolean }>("select cancel_analysis_job($1) as result", [first.jobId])).rows[0].result).toBe(true);
    expect((await db.query<{ status: string }>("select status from snapshots")).rows[0].status).toBe("cancelled");
    expect((await enqueue(101)).status).toBe("queued");
  }));
  it("does not mark a running job cancelled before its worker stops", async () => transaction(async () => {
    await caller(1); const first = await enqueue();
    await db.exec("reset role");
    await db.query("update analysis_jobs set status='running',lease_until=now()+interval '1 minute' where id=$1", [first.jobId]);
    await db.query("update snapshots set status='running' where id=$1", [first.snapshotId]);
    await caller(1);
    await db.query("select cancel_analysis_job($1)", [first.jobId]);
    const job = (await db.query<{ status: string; cancel_requested: boolean }>("select status,cancel_requested from analysis_jobs")).rows[0];
    expect(job).toEqual({ status: "running", cancel_requested: true });
  }));
  it("rejects absent, expired and other-user tickets", async () => {
    await expect(transaction(async () => { await caller(1); await enqueue(100, "a".repeat(40), userId(24)); })).rejects.toThrow("INVALID_IMPORT_TICKET");
    await expect(transaction(async () => { await caller(1); const token = await ticket(); await caller(2); await enqueue(100, "a".repeat(40), token); })).rejects.toThrow("INVALID_IMPORT_TICKET");
    await expect(transaction(async () => {
      await caller(1); const token = await ticket(); await db.exec("reset role");
      await db.query("update codeatlas_private.import_tickets set expires_at=now()-interval '1 second' where id=$1", [token]);
      await caller(1); await enqueue(100, "a".repeat(40), token);
    })).rejects.toThrow("INVALID_IMPORT_TICKET");
  });
  it("denies anonymous users and unauthenticated RPC execution", async () => {
    await expect(transaction(async () => { await caller(1, true); await ticket(); })).rejects.toThrow("UNAUTHENTICATED");
    await expect(transaction(async () => { await db.exec("set local role anon"); await ticket(); })).rejects.toThrow(/permission denied/);
  });
  it("enforces per-user and global hourly import budgets in the database", async () => {
    await expect(transaction(async () => { await caller(1); for (let i = 0; i < 6; i++) await ticket(); })).rejects.toThrow("IMPORT_RATE_LIMIT");
    await expect(transaction(async () => { for (let i = 1; i <= 21; i++) { await caller(i); await ticket(); } })).rejects.toThrow("IMPORT_RATE_LIMIT");
  });
  it("reuses completed snapshots without changing their published status", async () => transaction(async () => {
    await caller(1); const first = await enqueue(); await db.exec("reset role");
    await db.exec("update snapshots set status='succeeded'; update analysis_jobs set status='succeeded',progress=100");
    await caller(1); expect(await enqueue()).toEqual({ ...first, status: "succeeded", reused: true });
  }));
  it("rejects invalid pinned commits without creating a project", async () => {
    await expect(transaction(async () => { await caller(1); await enqueue(100, "main"); })).rejects.toThrow("INVALID_REPOSITORY");
    expect((await db.query("select id from projects")).rows).toHaveLength(0);
  });
});
