import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({pool:vi.fn(),query:vi.fn(),release:vi.fn()}));
vi.mock('pg',()=>({default:{Pool:mocks.pool}}));
import {database} from '../worker/database';
import {workerConfig} from '../worker/contracts';
const safe={rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,elevated_membership:false,unexpected_membership:false,schema_owner:false,relation_owner:false,function_owner:false};
beforeEach(()=>{vi.clearAllMocks();mocks.pool.mockImplementation(function(){return {on:vi.fn(),end:vi.fn(),connect:vi.fn().mockResolvedValue({query:mocks.query,release:mocks.release})};});});
const db=()=>database(workerConfig({WORKER_DATABASE_URL:'postgres://codeatlas_runner:test@localhost/postgres'}));
describe('restricted production database role',()=>{
  it.each(Object.keys(safe))('rejects dangerous %s privileges before switching role or calling worker SQL',async flag=>{
    mocks.query.mockResolvedValueOnce({rows:[{...safe,[flag]:true}]});await expect(db().ready()).rejects.toThrow('UNSAFE_DATABASE_ROLE');
    expect(mocks.query).toHaveBeenCalledTimes(1);expect(mocks.release).toHaveBeenCalledOnce();
  });
  it('switches only to codeatlas_worker after the catalog guard passes',async()=>{
    mocks.query.mockResolvedValueOnce({rows:[safe]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{value:null}]});
    await db().ready();expect(mocks.query.mock.calls[1][0]).toBe('set role codeatlas_worker');expect(mocks.query.mock.calls[2][0]).toContain('heartbeat_analysis_job');expect(mocks.release).toHaveBeenCalledOnce();
  });
  it('treats a missing login role as unsafe',async()=>{
    mocks.query.mockResolvedValueOnce({rows:[]});await expect(db().ready()).rejects.toThrow('UNSAFE_DATABASE_ROLE');expect(mocks.release).toHaveBeenCalledOnce();
  });
});
