import { expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
vi.mock('server-only',()=>({}));
import { resolvePublicRepository } from '../lib/github/client';
import { downloadSnapshot } from '../worker/github';
import { analyzeIsolated } from '../worker/sandbox';
import { parseAnalysisLimits } from '../lib/config';

// Explicit manual integration test; never executes downloaded repository code.
it.skipIf(process.env.WORKER_LIVE_TEST!=='1')('downloads and statically analyzes a pinned public JavaScript repository',async()=>{
  const repository=await resolvePublicRepository({owner:'expressjs',repo:'express'});
  const signal=AbortSignal.timeout(30000);
  const job={...repository,jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:'js-ts-v1' as const,deadlineAt:new Date(Date.now()+30000).toISOString()};
  const source=await downloadSnapshot(job,parseAnalysisLimits({}),signal);
  expect(source.files.length).toBeGreaterThan(0);
  const result=await analyzeIsolated(source.files,source.excludedEntries,'process',signal);
  expect(result.files.length).toBe(source.files.length);
  expect(result.dependencies.length).toBeGreaterThan(0);
},45000);
