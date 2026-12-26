import { X509Certificate } from 'node:crypto';
import { beforeEach,describe,expect,it,vi } from 'vitest';

const mocks=vi.hoisted(()=>({pool:vi.fn()}));
vi.mock('pg',()=>({default:{Pool:mocks.pool}}));
import { database } from '../worker/database';
import { workerConfig } from '../worker/contracts';

beforeEach(()=>{mocks.pool.mockReset();mocks.pool.mockImplementation(function(){return {on:vi.fn(),end:vi.fn()};});});

describe('worker certificate verification',()=>{
  it('verifies Supabase pooler TLS with the provider CA even if the URL requests weaker SSL',()=>{
    database(workerConfig({WORKER_DATABASE_URL:'postgresql://codeatlas_runner.ref:fake-test-password@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=disable&ssl=false'}));
    const options=mocks.pool.mock.calls[0][0];
    expect(options.ssl.rejectUnauthorized).toBe(true);
    expect(new URL(options.connectionString).search).toBe('');
    const certificate=new X509Certificate(options.ssl.ca);
    expect(certificate.ca).toBe(true);
    expect(certificate.subject).toContain('CN=Supabase Root 2021 CA');
    expect(certificate.fingerprint256).toBe('80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA');
  });
  it('uses normal verified trust for other hosted databases and no TLS only on loopback',()=>{
    database(workerConfig({WORKER_DATABASE_URL:'postgresql://codeatlas_runner:fake-test-password@database.example:5432/postgres'}));
    expect(mocks.pool.mock.calls[0][0].ssl).toEqual({rejectUnauthorized:true});
    database(workerConfig({WORKER_DATABASE_URL:'postgresql://codeatlas_runner:fake-test-password@127.0.0.1:5432/postgres'}));
    expect(mocks.pool.mock.calls[1][0].ssl).toBe(false);
  });
});
