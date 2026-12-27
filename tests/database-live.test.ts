import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
import { resolvePublicRepository } from "../lib/github/client";
import { downloadSnapshot } from "../worker/github";
import { analyzeIsolated } from "../worker/sandbox";
import { parseAnalysisLimits } from "../lib/config";

// Manual opt-in: reads the owner's previously imported public commit in memory.
// No repository execution, database connection, publication or snapshot deletion.
it.skipIf(process.env.DATABASE_FLOW_LIVE_TEST !== "1")("checks database traces on the pinned imported MongoDB repository", async () => {
  const repository = await resolvePublicRepository({owner:"PalaniRahulDravid",repo:"C4GT-KIET-HUB"});
  const signal = AbortSignal.timeout(60000);
  const job = {...repository, commitSha:"10dd01e1b5e7efcd71551e64f52bbbd0f56ab598", jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v5" as const,deadlineAt:new Date(Date.now()+60000).toISOString()};
  const source = await downloadSnapshot(job,parseAnalysisLimits({}),signal);
  const result = await analyzeIsolated(source.files,source.excludedEntries,"process",signal);
  const flows = result.coverage.flows!;
  expect(flows.routes).toHaveLength(61);
  expect(flows.operations.filter(operation => operation.provider === "mongoose").length).toBeGreaterThan(250);
  expect(flows.routes.every(route => route.handlers?.length)).toBe(true);
  const traced = flows.links.filter(link => link.basis !== "import-reachability");
  expect(traced.length).toBeGreaterThan(250);
  expect(traced.every(link => link.trace?.[0].kind === "handler" && link.trace.at(-1)?.kind === "database")).toBe(true);
  console.log(JSON.stringify({files:result.files.length,routes:flows.routes.length,operations:flows.operations.length,tracedConnections:traced.length}));
},65000);
