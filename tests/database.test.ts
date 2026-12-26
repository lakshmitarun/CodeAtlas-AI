import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let db: PGlite;
const tables = ["profiles", "projects", "snapshots", "analysis_jobs", "repository_files", "code_symbols",
  "dependencies", "findings", "fix_suggestions", "chat_sessions", "chat_messages"];

beforeAll(async () => {
  db = new PGlite();
  // Supabase's Auth service owns this schema in deployment. Model only its
  // documented database interface here; the migration itself is unmodified.
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as
      $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.jwt(), auth.uid() to anon, authenticated;
  `);
  await db.exec(readFileSync(new URL("../supabase/migrations/202612250001_foundation.sql", import.meta.url), "utf8"));
  for (const n of [1, 2]) {
    await db.query("insert into auth.users(id) values ($1)", [id(n)]);
    await db.query("insert into projects(id,user_id,github_repo_id,owner,repo,default_branch) values ($1,$2,$3,'example',$4,'main')", [id(10+n), id(n), n, `repo-${n}`]);
    await db.query("insert into snapshots(id,project_id,commit_sha,analyzer_version) values ($1,$2,$3,'v1')", [id(20+n), id(10+n), String(n).repeat(40)]);
    await db.query("insert into analysis_jobs(id,snapshot_id) values ($1,$2)", [id(30+n), id(20+n)]);
    await db.query("insert into repository_files(id,snapshot_id,path,language,content_hash,size_bytes,line_count) values ($1,$2,'src/index.ts','typescript',$3,100,10)", [id(40+n), id(20+n), "a".repeat(64)]);
    await db.query("insert into code_symbols(id,file_id,kind,name,start_line,end_line) values ($1,$2,'function','main',1,5)", [id(50+n), id(40+n)]);
    await db.query("insert into dependencies(id,snapshot_id,source_file_id,target_file_id,kind,confidence,evidence_path,evidence_line) values ($1,$2,$3,$3,'import','high','src/index.ts',1)", [id(60+n), id(20+n), id(40+n)]);
    await db.query("insert into findings(id,snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version) values ($1,$2,$3,'test-rule','low','high','test',1,2,'Example','Review','v1')", [id(70+n), id(20+n), id(40+n)]);
    await db.query("insert into fix_suggestions(id,finding_id,snapshot_id,patch,explanation) values ($1,$2,$3,'example diff','Review manually')", [id(80+n), id(70+n), id(20+n)]);
    await db.query("insert into chat_sessions(id,project_id) values ($1,$2)", [id(90+n), id(10+n)]);
    await db.query("insert into chat_messages(id,session_id,role,content) values ($1,$2,'user','Question')", [id(100+n), id(90+n)]);
  }
});
afterAll(async () => { await db?.close(); });

async function asRole<T>(role: "anon" | "authenticated" | "codeatlas_worker", user: number | null, run: () => Promise<T>, anonymous = false) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user ? id(user) : undefined, is_anonymous: anonymous })]);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec("rollback"); }
}

describe("database ownership and grants", () => {
  it.each([1, 2])("user %i sees only their rows across every table", async (user) => {
    await asRole("authenticated", user, async () => {
      for (const table of tables) {
        const rows = await db.query<{ id: string }>(`select id from ${table}`);
        expect(rows.rows, table).toHaveLength(1);
        expect(rows.rows[0].id, table).toBe(table === "profiles" ? id(user) : id(tables.indexOf(table) * 10 + user));
      }
    });
  });
  it("denies all application tables to unauthenticated requests", async () => {
    for (const table of tables) {
      await expect(asRole("anon", null, () => db.query(`select * from ${table}`))).rejects.toThrow(/permission denied/);
    }
  });
  it("denies anonymous Supabase accounts even with a matching owner ID", async () => {
    await asRole("authenticated", 1, async () => {
      for (const table of tables) expect((await db.query(`select id from ${table}`)).rows, table).toHaveLength(0);
    }, true);
  });
  it("does not allow a user to forge result rows, jobs, projects or chat", async () => {
    for (const table of tables.filter((table) => table !== "profiles")) {
      await expect(asRole("authenticated", 1, () => db.exec(`insert into ${table} default values`))).rejects.toThrow(/permission denied/);
      await expect(asRole("authenticated", 1, () => db.exec(`delete from ${table}`))).rejects.toThrow(/permission denied/);
      await expect(asRole("authenticated", 1, () => db.exec(`update ${table} set id = id`))).rejects.toThrow(/permission denied/);
    }
  });
  it("allows only the user's display name to change", async () => {
    await asRole("authenticated", 1, async () => {
      expect((await db.query("update profiles set display_name='Me' where id=$1 returning id", [id(1)])).rows).toHaveLength(1);
      expect((await db.query("update profiles set display_name='Other' where id=$1 returning id", [id(2)])).rows).toHaveLength(0);
    });
    await expect(asRole("authenticated", 1, () => db.exec("update profiles set id=id"))).rejects.toThrow(/permission denied/);
  });
  it("allows worker result writes but denies account, chat and project mutation", async () => {
    await asRole("codeatlas_worker", null, async () => {
      expect((await db.query("select id from projects")).rows).toHaveLength(2);
      expect((await db.query("update analysis_jobs set progress=25 returning id")).rows).toHaveLength(2);
    });
    for (const table of ["profiles", "chat_sessions", "chat_messages"]) {
      await expect(asRole("codeatlas_worker", null, () => db.query(`select * from ${table}`))).rejects.toThrow(/permission denied/);
    }
    await expect(asRole("codeatlas_worker", null, () => db.exec("delete from projects"))).rejects.toThrow(/permission denied/);
  });
});

describe("database integrity", () => {
  it("rejects edges and findings across snapshots", async () => {
    await expect(asRole("codeatlas_worker", null, () => db.query("update dependencies set target_file_id=$1 where id=$2", [id(42), id(61)]))).rejects.toThrow(/foreign key/);
    await expect(asRole("codeatlas_worker", null, () => db.query("update findings set file_id=$1 where id=$2", [id(42), id(71)]))).rejects.toThrow(/foreign key/);
    await expect(asRole("codeatlas_worker", null, () => db.query("update fix_suggestions set finding_id=$1 where id=$2", [id(72), id(81)]))).rejects.toThrow(/foreign key/);
  });
  it("rejects duplicate snapshots, paths and active jobs", async () => {
    for (const sql of [
      "insert into snapshots(project_id,commit_sha,analyzer_version) select project_id,commit_sha,analyzer_version from snapshots",
      "insert into repository_files(snapshot_id,path,language,content_hash,size_bytes,line_count) select snapshot_id,path,language,content_hash,size_bytes,line_count from repository_files",
      "insert into analysis_jobs(snapshot_id) select snapshot_id from analysis_jobs",
    ]) await expect(asRole("codeatlas_worker", null, () => db.exec(sql))).rejects.toThrow(/unique/);
  });
  it("rejects invalid paths, job progress and line ranges", async () => {
    for (const path of ["../secret", "/etc/passwd", "src/../../secret", "C:/secret", "src\\secret"]) {
      await expect(asRole("codeatlas_worker", null, () => db.query("update repository_files set path=$1", [path]))).rejects.toThrow(/check constraint/);
    }
    await expect(asRole("codeatlas_worker", null, () => db.exec("update analysis_jobs set progress=101"))).rejects.toThrow(/check constraint/);
    await expect(asRole("codeatlas_worker", null, () => db.exec("update findings set line_end=0"))).rejects.toThrow(/check constraint/);
    await expect(asRole("codeatlas_worker", null, () => db.exec("update analysis_jobs set status='running'"))).rejects.toThrow(/check constraint/);
  });
  it("cascades owned data on account deletion", async () => {
    await db.exec("begin");
    try {
      await db.query("delete from auth.users where id=$1", [id(1)]);
      for (const table of tables) expect((await db.query(`select id from ${table}`)).rows, table).toHaveLength(1);
    } finally { await db.exec("rollback"); }
  });
});
