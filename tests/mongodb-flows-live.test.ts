import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { resolvePublicRepository } from "../lib/github/client";
import { parseAnalysisLimits } from "../lib/config";
import { downloadSnapshot } from "../worker/github";
import { analyzeIsolated } from "../worker/sandbox";

// Exact public commit; this never imports or executes downloaded modules.
it.skipIf(process.env.MONGODB_FLOWS_LIVE_TEST !== "1")("matches manually reviewed MongoDB writes and route paths in the pinned repository", async () => {
  const repository = await resolvePublicRepository({ owner: "PalaniRahulDravid", repo: "C4GT-KIET-HUB" });
  const signal = AbortSignal.timeout(60000);
  const snapshot = await downloadSnapshot({ ...repository, commitSha: "10dd01e1b5e7efcd71551e64f52bbbd0f56ab598",
    jobId: randomUUID(), snapshotId: randomUUID(), leaseToken: randomUUID(), analyzerVersion: "js-ts-v8",
    deadlineAt: new Date(Date.now() + 60000).toISOString(),
  }, parseAnalysisLimits({}), signal);
  const result = await analyzeIsolated(snapshot.files, snapshot.excludedEntries, "process", signal);
  const flows = result.coverage.flows!;
  expect(result.files).toHaveLength(91);
  expect(flows.routes).toHaveLength(61);
  expect(flows.operations).toHaveLength(343);
  expect(flows.links.filter(link => link.basis !== "import-reachability")).toHaveLength(339);
  const cases: [string, string, string, number, string, string][] = [
    ["POST", "/api/auth/google", "authController", 135, "User", "googleAuth"],
    ["PATCH", "/api/admin/teams/:id", "adminController", 507, "Team", "updateTeam"],
    ["POST", "/api/admin/teams/:id/members", "adminController", 840, "User", "addTeamMember"],
    ["POST", "/api/student/heartbeat", "studentController", 506, "StudentActivity", "recordHeartbeat"],
    ["DELETE", "/api/teamlead/members/:memberId", "teamLeadController", 383, "Team", "removeMember"],
  ];
  for (const [method, address, controller, line, model, handler] of cases) {
    const route = flows.routes.find(route => route.method === method && route.route === address)!;
    expect(route, address).toBeDefined();
    const operation = flows.operations.find(operation => operation.path === `backend/controllers/${controller}.js` && operation.line === line && operation.operation === "save")!;
    expect(operation, `${controller}:${line}`).toMatchObject({ target: model, provider: "mongoose" });
    const link = flows.links.find(link => link.route_id === route.id && link.operation_id === operation.id)!;
    expect(link, `${address} -> ${model}.save`).toMatchObject({ basis: "handler-body" });
    expect(link.trace?.[0]).toMatchObject({ kind: "handler", name: handler });
    expect(link.trace?.at(-1)).toMatchObject({ kind: "database", line, name: `${model}.save` });
    const file = snapshot.files.find(file => file.path === operation.path)!;
    expect(file.content.split(/\r\n|\r|\n/)[line - 1]).toContain(".save(");
  }
  // Startup/maintenance/unused service work must not be assigned to API routes.
  for (const operation of flows.operations.filter(operation => /backend\/(scripts\/|services\/userStore\.js)/.test(operation.path))) {
    expect(flows.links.some(link => link.operation_id === operation.id && link.basis !== "import-reachability")).toBe(false);
  }
  expect(flows.routes.filter(route => !flows.links.some(link => link.route_id === route.id && link.basis !== "import-reachability")).map(route => `${route.method} ${route.route}`)).toEqual(["POST /api/auth/logout", "GET /api/health/"]);
}, 65000);
