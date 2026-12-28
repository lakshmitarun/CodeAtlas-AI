import { randomUUID } from "node:crypto";
import { expect,it,vi } from "vitest";
vi.mock("server-only",()=>({}));
import { resolvePublicRepository } from "../lib/github/client";
import { downloadSnapshot } from "../worker/github";
import { parseAnalysisLimits } from "../lib/config";
import { analyze } from "../worker/parser/analyze.mjs";

it.skipIf(process.env.PORTFOLIO_FINDINGS_LIVE_TEST!=="1")("preserves escaped JSON-LD recognition across the pinned portfolio",async()=>{
  const repository=await resolvePublicRepository({owner:"lakshmitarun",repo:"tarun-3d-portfolio"});
  const signal=AbortSignal.timeout(60000);
  const source=await downloadSnapshot({...repository,commitSha:"c755db55899d7beb079af7fe44b727f5766266bf",jobId:randomUUID(),snapshotId:randomUUID(),leaseToken:randomUUID(),analyzerVersion:"js-ts-v7",deadlineAt:new Date(Date.now()+60000).toISOString()},parseAnalysisLimits({}),signal);
  const result=analyze(source.files);
  expect(result.findings.filter(finding=>finding.rule_id==="security/raw-html")).toEqual([]);
  expect(result.coverage.escaped_json_ld).toHaveLength(1);
},65000);
