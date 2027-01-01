# Architecture and pre-deployment review

Reviewed on 2027-01-01 against the owner's 12-page CodeAtlas AI Technical
architecture blueprint v1.0. This review read every PDF page, visually checked
the analysis/security requirement tables, inspected current implementation and
verification artifacts, and ran small trusted parser fixtures for route coverage.
It did not deploy, alter hosted data, enable workers or change billing.

## Decision

The core static-analysis workspace is implemented. It is **not yet verified for
public deployment**, and the complete PDF product is not finished. A limited
public-JS/TS static-analysis release can be scoped separately from optional AI and
advanced analysis. The PDF explicitly makes AI optional (pp. 1, 9, 12).

Before that limited release, finish secret handling and abuse protection, then
verify the actual hosted worker, authorization, operational limits and user
journeys. Creating a private test deployment later is part of verification; it
does not mean publishing an unfinished product publicly.

## Already implemented or locally verified

| PDF area | Current evidence | Assessment |
| --- | --- | --- |
| Foundation, ownership and storage (pp. 2, 5, 7) | Supabase sessions, owner-scoped APIs, RLS, restricted runner, migrations through 020 | Implemented; production HTTP/Auth settings still need verification |
| Import pipeline (p. 3) | Public GitHub validation, immutable SHA, deduplication, bounded archives, source filtering and quotas | Implemented; rate-limit handling and backoff already exist |
| Durable worker (p. 8) | Claims, leases, heartbeat, retries, cancellation and atomic publication | Implemented; five real local PostgreSQL connection checks passed |
| Inventory and graph (p. 4) | JS/TS AST inventory, symbols, imports, folders/files, source-linked graph | Implemented for supported patterns; symbol-level impact remains missing |
| Routes/database evidence (p. 4) | Express and Next App Router handlers; MongoDB/Mongoose, Supabase and Prisma operations; handler/helper traces | Substantial implementation; specific PDF gaps listed below |
| Findings (pp. 4, 6) | Syntax and supported deterministic security rules, severity/confidence, guidance, source navigation and global pagination | Implemented subset, not a full ESLint/type analysis engine |
| User workspace (p. 6) | Overview, graph, flows, findings, coverage, file reader, history and deletion | Implemented; impact, documentation, chat and general settings pages absent |
| Source access (pp. 6-8) | Owner checks, public-visibility recheck, pinned commit/hash verification, React text rendering | Implemented, including hash-first, line-preserving source redaction for supported credential patterns |
| Retention/deletion (pp. 5, 8) | Snapshot caps, owner-confirmed old-snapshot cleanup and repository cascades | Manual retention exists; automatic scheduled retention does not |
| Local release checks (p. 11) | Recorded 872 passing tests, 12 opt-in skips; three additional actual Linux execution checks; website build passed | Strong local evidence, not hosted end-to-end proof |
| Final worker supply-chain check (pp. 7, 11) | Matching final image scan: zero known advisories across 19 Alpine and 68 Node packages | Passed locally; not a secret scan or proof of all security properties |

Recorded verification comes from the completed prior checks; this review did not
rerun the full suite. The small fixture check in this review returned zero routes
for a Pages API handler, one for an App Router GET handler, and no connection for
a standalone frontend fetch call. Current source also confirms SQL files are
outside the archive allowlist.

## Must finish before a public analysis release

### 1. Verify the hosted secret-scanning gate

**Status: source-viewer redaction and repository/history/CI scanning implemented locally; hosted CI execution remains pending. PDF pp. 6, 7, 11.**

The shared source loader verifies the original hash, byte size and line count,
then masks supported credential patterns before either full-file or finding-window
APIs return text. Same-length masks preserve source positions and every newline.
Both viewers disclose masking and label external GitHub source as unmasked.
Tests exercise the real API/loader path, multiline keys crossing snippet/page
boundaries, safe references, changed-secret hash rejection and escaped rendering.
See [scope and limitations](source-redaction.md).

This is pattern-based display protection, not proof that source contains no secrets.
Computed/encoded/unfamiliar values may be missed. It does not redact stored analysis
metadata, arbitrary logs, future AI inputs or generated documentation. Those surfaces
need their own boundary review before enabling new features. The pinned Gitleaks wrapper now scans reachable history and tracked/non-ignored
working files, suppresses raw output and writes location-only reports. The CI job
checks full history and runs scanner security tests. See [scope and workflow](secret-scanning.md).
Dependency/image scanners remain separate. Actual hosted CI and branch protection
still need verification after the owner elects to push.

Evidence: [source loader](../lib/github/source.ts),
[redactor](../lib/source-redaction.ts),
[API integration tests](../tests/source-redaction-api.test.ts),
[CI](../.github/workflows/ci.yml).

### 2. Complete production abuse limits and remove development exceptions

**Status: implementation/local tests added; target setup and hosted verification pending. PDF pp. 3, 7, 8.**

Shared per-IP budgets now protect matched requests, imports/reanalysis, source
reads, API mutations, callbacks and actual authentication actions. The production
path uses atomic Redis counters and Vercel-trusted addresses with HMAC identifiers;
missing configuration/IP/store access fails closed. See [policy and tests](production-abuse-protection.md).

Migration 021 restores canonical reservation/snapshot caps, invalidates outstanding
tickets, drops the authenticated local bypass RPC/allowlist and serializes global
queue admission. The web flag and executable development installers are retired.
No hosted SQL or Redis settings were changed. Apply the migration before release,
configure the three server-only web settings, verify the actual Vercel/Upstash
path and review Supabase Auth controls/direct API abuse and edge/cost protection.

Evidence: [request limiter](../lib/abuse-protection.ts),
[action boundary](../lib/auth-abuse.ts),
[production quota migration](../supabase/migrations/202701010021_production_abuse.sql).

### 3. Verify the real Vercel Sandbox backend

**Status: implemented locally; cloud proof blocked. PDF pp. 7, 8, 11.**

`coverage/vercel-sandbox.json` is explicitly `blocked` with
`VERCEL_PROJECT_AUTH_REQUIRED`. `vercel.worker.json` has zero instances. The
Docker SDK-shaped execution checks do not prove Vercel's actual firewall,
filesystem/process boundary, timeout behavior, resource limits or API cleanup.

When the product is ready for private hosting tests, create/link separate web and
worker projects, run the real Sandbox verifier, validate restricted DB startup,
and exercise completion, active cancellation, timeout, provider errors, cleanup
and graceful restart. Finally prove a new job finishes with the laptop worker
off. Keep instances disabled until these release checks are ready.

The Vercel VM has 2 GiB provider memory and Node filesystem restrictions; it is
not the same 512 MiB/read-only-root policy as the local Docker parser. Verify and
document the actual cloud boundary rather than treating them as identical.

Evidence: [hosted worker scope](vercel-worker.md),
[verifier](../scripts/verify-vercel-sandbox.mts),
[worker configuration](../vercel.worker.json),
[adapter](../worker/vercel-sandbox.ts).

### 4. Verify hosted authentication and two-user authorization

**Status: implementation/local tests exist; target-host proof outstanding.
PDF pp. 5, 7, 11.**

The owner already confirmed signup, wrong-password rejection, password reset and
new-password login in development. Do not reclassify those features as absent.
Production still needs its exact HTTPS origin and callback allowlist, actual
email delivery to ordinary test users, provider confirmation/password policies,
session expiry and recovery checked on the deployed origin.

Test two accounts and anonymous requests through the actual website and Supabase
HTTP/PostgREST layer: projects, jobs, graph, findings, source, reanalysis and
cleanup. Confirm foreign IDs cannot be read or mutated. The local PostgreSQL
fixture models Supabase Auth functions; it is not GoTrue/PostgREST verification.
Verify target migrations and minimal runner grants without resetting an existing
database. Use a separate test account/project for destructive tests.

Evidence: [browser verification scope](end-to-end-testing.md),
[PostgreSQL fixture](../scripts/verify-postgres-worker.mts),
[deployment configuration steps](deployment.md).

### 5. Benchmark limits and recovery on representative larger repositories

**Status: targeted tests exist; acceptance benchmark missing. PDF pp. 3, 7, 11.**

Record duration, peak memory, output size and UI responsiveness near the stated
limits: 1,000 eligible files, 30 MiB expanded input and 120-second worker deadline.
Include heavily connected imports, large ASTs, adversarial syntax, oversized
results and multiple users. Check the graph's displayed-node/edge caps remain
clear. Verify bounded failure, lost leases, provider outages, recovery and no
partial publication on the intended cloud setup.

Three local small-fixture Linux checks and an image scan are useful evidence but
do not replace this workload benchmark.

Evidence: [input bounds](../worker/parser-input.ts),
[runner deadline/publication](../worker/runner.ts),
[graph display caps](../lib/graph.ts), [local tests](../tests/vercel-local-execution.test.ts).

### 6. Establish monitoring, retention and quota/cost operations

**Status: safe logs/manual cleanup exist; operational setup unverified.
PDF pp. 7, 8, 10.**

Prepare alerts or an operator view for queue age, stuck jobs, worker health,
failure rate, analysis duration, GitHub/provider quota status and database storage.
Define log retention, incident response, backups and a tested restoration path.
Verify how provider restart behavior is handled after quota or uncertain cleanup
failures; a Daemon can restart even after the process deliberately stops.

Manual old-snapshot deletion and snapshot caps already satisfy the basic
retention shape. An automatic retention job is an enhancement, not proof that
manual cleanup is missing. Before launch, define a workable storage/cleanup
policy and alert before the database fills.

The PDF targets zero additional spending, while the newly chosen hosted-worker
architecture uses provider allowances. Confirm quota/spend controls and graceful
exhaustion behavior before enabling it; do not assume free continuous operation
or enable a paid fallback. No paid upgrade is required by this review.

Evidence: [worker lifecycle](../worker/lifecycle.ts),
[worker runbook](vercel-worker.md), [cleanup design](repository-cleanup.md).

### 7. Complete release CI and private end-to-end acceptance

**Status: local gates passed; release-commit/hosted proof outstanding. PDF p. 11.**

Review, commit and push all required files when ready; local untracked worker
files do not reach Vercel automatically. Run the prepared CI jobs on the exact
release commit and require relevant checks before merging. Branch protection
and remote CI execution were not inspected as account settings in this review.

The existing browser work is manual/repeatable-fixture validation, not a complete
automated Playwright suite. Add repeatable browser acceptance where practical,
then verify signup/confirmation/login/reset, import/progress, graph/flows,
findings pagination, source navigation, owner cleanup and inaccessible/deleted
links in the private hosted environment. Check mobile and keyboard behavior
there too. Keep AI unavailable rather than promising endpoints that do not exist.

Evidence: [CI jobs](../.github/workflows/ci.yml),
[browser scope](end-to-end-testing.md),
[mobile/keyboard scope](mobile-keyboard-testing.md).

## Missing PDF features: finish or explicitly defer for the first release

These make the full blueprint incomplete. They are not all security blockers for
a clearly scoped, limited static-analysis demo.

| Missing/partial feature | PDF | Current boundary and next work |
| --- | --- | --- |
| Full trusted lint and bounded semantic/type checks | p. 4 | The imported-repository engine runs syntax diagnostics and a narrow deterministic security rule set. CodeAtlas's own `npm run lint` does not lint imported projects. Add only trusted configuration; never load repository ESLint configs/plugins. |
| Next.js Pages API and frontend request-to-route links | p. 4 | App Router/Express handlers work. Review fixtures confirmed Pages API is missed and standalone frontend fetch produces no connection. Add literal request matching with honest dynamic-call gaps. |
| SQL-literal/schema/table-relationship analysis | pp. 4, 12 | MongoDB, Supabase and Prisma support is substantial; `.sql` files are currently excluded and there is no general SQL flow/relationship engine. A Prisma configured engine is not complete SQL analysis. |
| Change-impact analysis | pp. 4, 6, 12 | Incoming/outgoing imports are browsable, but no dedicated reverse-reachability/distance-ranked file/symbol impact feature exists. |
| Generated Markdown documentation | pp. 4, 6, 12 | Overview and graph JSON export exist. There is no cited Markdown generation/export feature containing commit, findings and coverage limitations. |
| AI explanations, repository chat and reviewable patches | pp. 6, 9, 12 | No provider calls or explain/suggest-fix/chat endpoints. Tables and deterministic remediation guidance do not implement AI. Future work requires consent, redaction, retrieval, budgets, schema/citation/patch validation and safe unavailable states. AI stays optional. |
| General settings UI | p. 6 | Logout, recovery and snapshot management exist; there is no general account/project settings page. Do not confuse it with existing management controls. |
| Metadata caching | pp. 3, 8 | SHA/analyzer result reuse and rate-limit/backoff handling exist; GitHub JSON requests currently use `cache: no-store`. A short-lived authorization-aware metadata cache remains an optimization. |
| Automatic retention scheduler | pp. 5, 8 | Manual cleanup and cascade deletion work. Scheduled policy-based cleanup remains optional operational automation. |

Some choices differ from the suggested technology/layout without being feature
gaps: the functional custom code reader does not need replacing solely to adopt
Monaco; a working root Next.js app plus separate worker does not need moving into
`apps/` solely for deployment. Redis and Tree-sitter are optional. Source APIs use
owned file/finding IDs rather than the exact example URL shape, while preserving
the intended owner/pinned-source behavior. API request IDs are already present.

Private repositories, collaboration, GitHub write permissions, automatic patch
application, imported test/build execution, arbitrary languages and a VS Code
extension are explicitly deferred by the PDF. They are not version-one launch
requirements.

## Suggested next implementation order

1. Verify the new secret-scanning job on GitHub and require it for merges; local scanning and display redaction are implemented.
2. Per-IP abuse limits and a reviewed production removal of development quota RPCs.
3. Agree which optional/full-blueprint features the first release includes; keep
   unsupported features clearly unavailable rather than calling the PDF complete.
4. Large/adversarial repository benchmarks and monitored quota/recovery behavior.
5. When ready, private Vercel/Supabase integration testing, two-user HTTP checks
   and full hosted browser acceptance.
6. Enable the hosted worker and perform the laptop-off acceptance test only
   after its cloud gate passes; then review readiness for a public launch.
