// Reproducible, read-only audit. Downloaded source is parsed as data, never run.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { repositoryMetadataSchema } from "../lib/github/repository";
import { parseAnalysisLimits } from "../lib/config";
import { downloadSnapshot } from "../worker/github";
import { analyze } from "../worker/parser/analyze.mjs";
import { resultSchema, type SourceFile } from "../worker/contracts";

const owner = "PalaniRahulDravid", repo = "C4GT-KIET-HUB";
const commitSha = "10dd01e1b5e7efcd71551e64f52bbbd0f56ab598";
const directory = new URL("../coverage/mongodb-audit/", import.meta.url);
await mkdir(directory, { recursive: true });
let files: SourceFile[];
try {
  if (process.argv.includes("--refresh")) throw new Error("refresh");
  files = JSON.parse(await readFile(new URL("source.json", directory), "utf8"));
} catch {
  const signal = AbortSignal.timeout(60000);
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { signal });
  if (!response.ok) throw new Error(`GitHub metadata request failed: ${response.status}`);
  const metadata = repositoryMetadataSchema.parse(await response.json());
  const snapshot = await downloadSnapshot({ owner, repo, githubRepoId: metadata.id, commitSha,
    jobId: randomUUID(), snapshotId: randomUUID(), leaseToken: randomUUID(), analyzerVersion: "js-ts-v8",
    deadlineAt: new Date(Date.now() + 60000).toISOString(),
  }, parseAnalysisLimits({}), signal);
  files = snapshot.files;
  await writeFile(new URL("source.json", directory), JSON.stringify(files));
}
const result = resultSchema.parse(analyze(files));
const flows = result.coverage.flows!;
const report = {
  repository: `${owner}/${repo}`, commitSha, files: files.length,
  routes: flows.routes.length, operations: flows.operations.length,
  connected: flows.links.filter(link => link.basis !== "import-reachability").length,
  unconnected: flows.routes.filter(route => !flows.links.some(link => link.route_id === route.id && link.basis !== "import-reachability"))
    .map(route => ({ method: route.method, route: route.route, handlers: route.handlers })),
  operationsWithoutRoute: flows.operations.filter(operation => !flows.links.some(link => link.operation_id === operation.id && link.basis !== "import-reachability")),
};
await writeFile(new URL("result.json", directory), JSON.stringify(result, null, 2));
await writeFile(new URL("report.json", directory), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, operationsWithoutRoute: report.operationsWithoutRoute.length }, null, 2));
