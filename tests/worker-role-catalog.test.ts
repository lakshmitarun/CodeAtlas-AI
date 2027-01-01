import {beforeEach,afterEach,describe,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {workerRoleCheckSQL} from '../worker/database';

// Session-authorization changes get a separate engine instance; the shared
// lifecycle suite must never inherit an altered session identity.
let db:PGlite;
beforeEach(async()=>{db=new PGlite();await db.exec('create role codeatlas_worker nologin;create role codeatlas_runner nologin;grant codeatlas_worker to codeatlas_runner;');});
afterEach(async()=>{await db.close();});
describe('PostgreSQL-engine login privilege catalog checks',()=>{
  it('accepts the restricted login without application ownership',async()=>{
    await db.exec('set session authorization codeatlas_runner');
    expect(Object.values((await db.query<Record<string,boolean>>(workerRoleCheckSQL)).rows[0]).some(Boolean)).toBe(false);
  });
  it('detects a privileged inherited role',async()=>{
    await db.exec('alter role codeatlas_worker createrole;set session authorization codeatlas_runner');
    expect((await db.query<{elevated_membership:boolean}>(workerRoleCheckSQL)).rows[0].elevated_membership).toBe(true);
  });
  it('detects application object ownership',async()=>{
    await db.exec('create table public.role_guard_probe(id integer);alter table public.role_guard_probe owner to codeatlas_runner;set session authorization codeatlas_runner');
    expect((await db.query<{relation_owner:boolean}>(workerRoleCheckSQL)).rows[0].relation_owner).toBe(true);
  });
  it('rejects extra predefined privileges even without a superuser flag',async()=>{
    await db.exec('grant pg_execute_server_program to codeatlas_runner;set session authorization codeatlas_runner');
    expect((await db.query<{unexpected_membership:boolean}>(workerRoleCheckSQL)).rows[0].unexpected_membership).toBe(true);
  });
});
