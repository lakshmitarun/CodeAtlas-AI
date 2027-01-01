# Architecture comparison

Source: CodeAtlas AI Technical architecture blueprint, v1.0, 12 pages, supplied by the project owner. This records implementation status, not a claim that the entire design is delivered.

For the current launch blockers, verified implementation gaps and optional scope,
see the [2027-01-01 pre-deployment review](pre-deployment-review.md). Historical
milestone notes below are not substitutes for the current release gate.

The initial checkout contained a Next.js starter with React, TypeScript, Tailwind, ESLint and newly added Supabase/Zod dependencies. The application still displayed the starter screen. There were no auth helpers, migrations, RLS policies, tests, analysis workers or product APIs.

| PDF area | This foundation increment | Remaining work |
| --- | --- | --- |
| Foundation (pp. 5, 7, 11â€“12) | Signup/login/confirmation/logout verified by owner, server access, config validation, baseline headers, threat model, CI | Production setup and security release checks |
| Data model (p. 5) | Application RLS, private quotas, owner-bound import/cancel/cleanup, lease tokens, restricted runner role and transactional result publication; owner-confirmed cascaded deletion | AI operations and automatic retention job |
| API/UI (p. 6) | Auth, import, owned jobs/status/cancellation, repository deletion and snapshot history/cleanup, global findings search/filter/pagination, redesigned workspace, folder/file dependency graph, evidence inspector, API/database flows, verified source windows and analyzed-file reader | AI routes/pages |
| Import (p. 3) | Strict IDs, public metadata, pinned SHA, deduplication, queue/quotas, bounded archive download, filtering and resource caps | Broader unsupported-structure handling and refresh UX |
| Analysis (p. 4) | Trusted TypeScript AST inventory, symbols, relative/declared-alias edges, separate import coverage counts, initial syntax/security rules, Express/Next app routes, Prisma/Mongoose/Supabase operations and evidence-linked handler/helper flows | Full type/ESLint rules, broader framework/SQL support, runtime/dataflow precision, impact and automated documentation |
| Worker (p. 8) | Claim/lease/heartbeat, stale-token fencing, retry cap/backoff, cancellation, atomic publication, bounded in-memory source, verified local Docker isolation, final image vulnerability gate and restricted-login production preflight | Target-host verification, retention and deployment hardening |
| AI (p. 9) | No provider requests or AI controls are enabled | Consent, redaction, quotas, retrieval, validated suggestions and citations |
| Deployment/tests (pp. 10â€“11) | PostgreSQL-engine RLS/lifecycle tests, hostile archive fixtures, real parser child tests, API/config tests, opt-in real GitHub download/analysis smoke test, local Docker execution and image scan, CI | Multi-process queue contention on hosted Postgres, target-host Docker checks, full Playwright flows, benchmark and release checks |

## Source viewer credential redaction

The source loader now verifies the original file hash/size/lines, then masks supported
password, token, URL-credential and private-key patterns before returning full files
or finding snippets. Same-length masks preserve line endings, highlights and navigation.
Clients require redaction metadata, disclose its limits and label GitHub originals as
unmasked. No unmask option exists. See [redaction coverage and limitations](source-redaction.md).
Repository/history/CI secret scanning is now implemented; see [scanner scope and
checks](secret-scanning.md). Hosted CI execution and required branch protection
remain pending.
Nothing was deployed or enabled in the cloud for this change.

## Repository and CI secret scanning

Added checksum-pinned Gitleaks installation, full reachable Git-history scanning,
tracked/non-ignored working-tree scanning, location-only reports, bounded execution
and safe failure handling. The new `secret-scan` CI job runs synthetic security
fixtures before scanning, using a full checkout without persisted credentials.
Fixture exceptions require both a specific rule/path and a known synthetic value;
tests are not broadly ignored. See [commands, coverage and limits](secret-scanning.md).
No push, hosted CI run, deployment, secret rotation or history rewrite was performed.

## Production abuse protection

Added shared, atomic per-IP Redis budgets before expensive proxy work and inside
actual auth actions, trusted Vercel address normalization and HMAC keys, safe
429/retry responses and fail-closed production outages. Migration 021 removes the
local reservation RPC/allowlist, restores canonical quotas, invalidates tickets
and serializes queue admission. Old setup scripts and the local flag are retired.
See [limits, tests and required setup](production-abuse-protection.md). The migration
and Redis/Vercel settings remain unapplied remotely; nothing was deployed.

## Production Redis settings preparation

Prepared an ignored private production setup file with a generated IP-hashing key,
without changing the active local environment or displaying credentials. Added
idempotent preparation, offline format checking and explicit live Redis Lua checks
with safe status-only output and short-lived test keys. Future website functions
now request Mumbai (`bom1`). The owner needs to supply the Upstash REST URL and
read/write token; no provider resource or deployment was created. See
[clear owner steps](production-redis-setup.md).

## Website deployment preparation

The chosen first deployment is Vercel for the website, the existing Supabase
project for authentication/data and a laptop worker for demo analysis. Added
explicit Next.js build/install configuration, Node 24 runtime metadata and
[step-by-step deployment instructions](deployment.md). The local production
build passed with placeholder public settings. No Vercel project, deployment,
cloud server, real environment value or Supabase URL setting was changed.
The Vercel Daemon/Sandbox worker is now implemented and tested locally. It preserves
the leased queue and adds ephemeral offline parser VMs, credential separation,
startup policy checks, bounded streaming and fatal cleanup handling. A dedicated
worker image and separate-project configuration keep database credentials outside
the website and parser. Instance count remains zero. Local SDK-shaped Linux
execution passed three checks; the full suite passes 872 tests with 12 opt-in
cases skipped. Actual Vercel verification is blocked because no project/authentication
is configured. See [hosted worker scope and release gate](vercel-worker.md).
The final local worker image was rebuilt and scanned successfully: zero known
findings across 19 Alpine and 68 Node packages, with the report matched to the
exact image ID. The website production build also passed compilation, TypeScript
and page generation. The hosted worker remains disabled and no deployment was
performed; cloud verification is still pending.

## Worker isolation and reliability hardening

Production now requires Docker, validates and pins the parser image at startup,
uses a minimal runtime image and independent container watchdog, and fails closed
on uncertain cleanup. Reconnect backoff, publication acknowledgements, shutdown,
input streaming and restricted-role checks have additional regressions. Docker
kernel probes and a disposable multi-connection PostgreSQL gate are prepared in
CI, with artifact reports and a production preflight/service runbook. Actual
Docker Desktop Linux/cgroup-v2 execution now passes six isolation checks;
disposable PostgreSQL integration passes five separate-connection checks. The
production preflight passed with zero jobs claimed and test containers were
removed. This is local verification, not a production-readiness certification. See
[verification status and release gates](production-worker-verification.md).
Local validation: 844 tests, lint, TypeScript and the production build passed;
the production dependency audit reported zero advisories. A stray prefix in
migration 020 was corrected before the successful PostgreSQL migration run.

The final parser runtime now uses digest-pinned Node 24 on Alpine 3.25, removes
unused package managers and applies available OS security updates. The offline
Trivy scan reports zero known vulnerabilities across 27 OS packages and locked
TypeScript. The repeatable `worker:scan-image` command and CI gate reject all
high/critical findings, including unfixed advisories. Six real isolation checks
and restricted-login preflight passed again for the patched image. See
[image findings, fixes and scope](parser-image-security.md). Target-host
supervision/load verification remains outstanding.

## Prisma database identification and route mounting update

V16 includes bounded Prisma schema inventory, scoped schema/config selection,
engine labels with exact configuration links, and fluent Express mount tracing.
The pinned example now has 46 files, 20 completely mounted API paths and 30
PostgreSQL-backed Prisma operations; 30 source-connected pairs are preserved.
Unknown schemas/prefixes retain explicit uncertainty. Migration 020 is applied
in development, the worker was restarted, and the fresh test snapshot's engine,
complete paths and hash-verified schema viewer were checked in the browser.
786 tests, the isolated repository regression, lint, TypeScript and the production
build passed. Evidence and limits are recorded in
[scope, evidence and rollout](prisma-database-mounts.md).

## Prisma source accuracy update

V15 recognizes source-initialized global Prisma caches, model aliases, helper
arguments and interactive transaction callbacks with exact source ranges. The
pinned 45-file RealWorld Express/Prisma example improves from zero to 30 Prisma
operations and 30 source-connected pairs across 19 of 20 routes; the welcome
route has no database call. Returning bulk writes have specific explanations.
Unknown/shadowed/mutated bindings remain unproven, and Prisma alone does not
identify the database engine. The owner applied migration 019 in development;
the worker was restarted and a dashboard-imported Prisma example completed
with a verified v15 snapshot, 45 files, 20 routes and 30 operations. The test
import remains in the workspace. 732 tests, the pinned Prisma repository
regression, lint, TypeScript and the production build passed. See
[evidence, scope and rollout](prisma-flows.md).

## Array callbacks and wrapped handlers update

V14 follows source-defined returned handlers with captured model/callback
bindings, and map/forEach/filter callbacks on supported arrays. Exact wrapper,
helper and database ranges survive publication. The pinned 23-file Natours
fixture improves from five to 59 source-connected pairs, with 47 routes and 46
operations; source-defined generic factories remain scoped to their models.
Existing repository regressions retain their counts. 674 tests, five pinned
live-source regressions, lint and production build passed. Migration 018 is
applied in development and the updated worker is running. See
[scope, evidence and limits](array-wrapped-flows.md).

## Real-repository continuation accuracy update

V13 fixes a confirmed missed query-fulfillment-to-save flow in a pinned historical
RealWorld Express/Mongoose repository. The nine-file example now has five
operations / four source-connected pairs, up from four / three, with exact
handler, callback and operation lines. Callback bindings stay scoped to their
caller; query identities and promises are distinct. Portfolio and C4GT counts
remain unchanged. Migration 017 is applied in development, preserves quotas and
old results, and a fresh v13 portfolio scan completed with 39 files and zero
findings. 640 tests, four pinned live regressions, lint and production build passed.
See [evidence, supported shapes and rollout](mongoose-continuations.md).

## Visual request journeys update

API/database connections now have selectable, numbered route/handler/helper/
database steps with plain explanations and exact pinned source links. Helpers
pair call sites with definitions; direct calls omit invented helpers. Collapsible
operation cards, source ranges and database-to-route navigation help users choose
the right path. Candidates and missing traces remain explicitly separate. Live
desktop and 320-pixel checks passed, including verified code-viewer navigation.
611 tests, lint, TypeScript and production build passed. No SQL or rescan is
required for existing traced snapshots. See [visual flow behavior](visual-flows.md).

## Node.js security findings update

V12 adds binding-aware dynamic shell-command and explicit client certificate
verification bypass checks, with exact call ranges and specific review/fix/test
guidance. Safe defaults, recognized constants and unrelated or shadowed APIs have
paired regressions. Migration 016 is applied in development and preserves quotas
and old results. A fresh portfolio scan completed with 39 files and zero findings;
its coverage page lists both new checks and limitations. 597 tests, three pinned
live regressions, lint, TypeScript and production build passed. See
[scope and rollout](node-security-findings.md).

## Global findings browsing update

Snapshot-wide findings search and filtering now run in a read-only owner-scoped
database query, with 50-row pages, exact counts and stable severity/file/rule
ordering. Shared page links retain filters and pinned source; file links work
independently of the graph. Migration 015 is applied in the development project;
existing results work without rescanning or quota changes. Browser verification
covered search + severity submission, snapshot-pinned URLs, Back/Forward, Reset
and unapplied drafts. The current portfolio snapshot has zero findings, with
correct empty counts and disabled page controls; 137- and 5,000-finding fixtures
verify larger pages in PostgreSQL. 533 tests, lint and production build passed. See
[pagination behavior and rollout](findings-pagination.md).

## Repository cleanup update

Owner-confirmed project deletion and old-snapshot cleanup are implemented with
snapshot history, bulk page selection and protected newest-completed results.
Active snapshots must stop before cleanup; deleting the whole repository fences
active workers and cascades its CodeAtlas data. Snapshot allowance is recovered
without changing import budgets or GitHub repositories. Migration 014 is applied
in the development project. The live portfolio history shows seven snapshots;
bulk selection includes six older results and excludes the newest completed one.
Single, bulk and repository confirmation dialogs were verified and cancelled,
including exact-name enablement and Escape handling; no existing hosted data was
deleted. 500 tests, lint and production build passed. See
[behavior and rollout](repository-cleanup.md).

## JSON-LD accuracy update

The v4 analyzer recognizes the supported JSON-LD serialization and escaping pattern, records its source evidence separately from issues, and retains raw HTML warnings for unsafe or uncertain patterns. Migration 006 is applied in the development project. A fresh portfolio scan was verified in the app: 39 files, zero findings, and one recognized JSON-LD protection at lines 83â€“97. Older stored results remain intact. Other environments need migration 006 and a fresh scan. See [rule coverage and rollout](json-ld-analysis.md).

## Database traces update

V5 adds native MongoDB driver detection, Supabase SSR factories, single-operation returning writes, and ordered handler/helper/database source ranges. The UI labels the driver, explains each operation, links every trace step to the pinned commit, and keeps import-only candidates separate. Migration 007 and the optional allowlisted five-snapshot testing extension are applied in the development project; other accounts retain the three-snapshot quota. A fresh C4GT scan completed with 91 files, 61 API routes and 319 database operations. The live UI was verified for GET /api/admin/users: getUsers at backend/controllers/adminController.js:20â€“43 connects to User.find at line 27, with pinned source links. No old snapshots were removed. SQL/Prisma engine identification, injected clients and runtime paths remain outside this increment. See [coverage and rollout](analysis-flows.md).

## Portfolio native MongoDB update

V11 detects cached connection promises, returned database/collection stores and
call-specific helper arguments. Migration 013 is applied in the development
project, preserving the local-testing 20-snapshot quota and prior results. The
portfolio snapshot `35fce745-3717-4ad8-89e6-cbaffb387838` completed with 39 files,
11 MongoDB operations, six source-connected POST /api/contact operations and zero
findings. The UI identifies the native driver, shows the consumeContactLimit
helper chain, and its database source link was verified to open the hash-checked
lib/contact-store.ts lines 70â€“75. Five script operations remain separate. The
maintenance ping command is a coverage gap, not an invented collection operation.
470 tests, three pinned live regressions, lint and production build passed; the
updated worker remains running. See [validation record](portfolio-mongodb.md).

## Analysis coverage update

V10 adds a Coverage tab with the complete included-file inventory, source versus
configuration scope, excluded-file totals, exact unresolved-import locations and
known database-binding gaps. Unlinked routes and operations remain review leads,
with explicit uncertainty. Old snapshots explain absent diagnostic metadata;
bounded samples disclose truncation. Migration 012 is applied in the development
project, preserving the allowlisted 20-snapshot quota and existing results. A fresh
C4GT V10 scan was verified at snapshot `e7da971a-845c-468e-9f33-35480c691de6`:
89 source files, two configuration files, 14 excluded files, 343 database
operations and 282 distinct operations with source-connected API handlers.
The portfolio V10 scan also completed (39 files, zero findings), at snapshot
`7c095c92-b98f-4260-b063-f7d4820ae852`. Its two unresolved imports now link to
`next-env.d.ts:3` and `:4`; their generated `.next` targets are excluded by the
archive policy. Clicking the first coverage entry was verified to open the
hash-checked pinned source with line 3 highlighted.
See [coverage and rollout](analysis-coverage.md).

## Findings guidance update

V9 refines safe-pattern recognition: supported inert HTML/constants and bounded
DOMPurify calls are recorded separately from warnings; unknown input, active
markup, altered sanitizer configuration/output and unsupported contexts stay
review candidates. Definite non-code/empty eval and empty Function operands are
excluded, and unrelated test-module global mocks no longer mask real eval
findings. Cards put source observations and a confirm-before-editing decision
before fix instructions. Migration 011 is applied in the development project.
After the owner authorized a local-testing quota increase, the allowlisted
snapshot allowance was raised from five to 20 per repository; other accounts
retain three. A fresh hosted V9 C4GT scan completed and was verified in the app:
91 files, 204 local import records, 61 API routes, 343 database operations and
zero findings. Snapshot `ce35bc72-7281-44b8-8f7d-c6cb5ef7b6d2` preserves the pinned
commit and all older results remain intact. The updated worker is running. See
[rule scope and rollout](findings.md).

V6/V7 findings guidance adds conditional impact, investigation and verification steps,
intentional-use context and illustrative examples. Global code-execution checks
use binding identity; new bounded DOM HTML and string-timer checks are included.
Snapshots record the exact check list, and syntax diagnostics are distinguished
from unconfirmed security review candidates. Migration 008 enables new results
while preserving the current quota customization. Migration 009 corrects JSON-LD
scope so unrelated test-module global mocks do not invalidate application
escaping; mutation evidence in known imports remains checked. The exact pinned
portfolio is covered by an opt-in regression test. See [findings coverage](findings.md).

Migrations 008 and 009 are applied in the development project and the worker is
running with v7 support. A fresh portfolio scan completed with 39 files and zero
findings; the live Findings page shows escaped JSON-LD at app/page.tsx:83â€“97 as a
recognized protection and exposes the check list. Expanded rule guidance, pinned
line-range links, contextual examples and verification steps were checked in the
browser and rendering tests. Older completed results remain intact.

## File explorer update

MongoDB validation now includes a v8 parser correction for local same-model
document assignments and document-returning helpers. The pinned C4GT check finds
343 operations and 339 handler/call connections, compared with 319 of each;
previous connections remain. The flow UI adds an explicit route/handler/helper/
operation journey and snapshot-pinned links into the code viewer. The owner
applied migration 010 in the development project, preserving custom quotas and
older snapshots. The updated worker published a fresh C4GT snapshot; the live
view shows 61 routes and 343 operations, including the newly connected Google
sign-in document save at authController.js:135. See the
[validation record](mongodb-validation.md).

The file explorer now includes a verified full-file reader, bounded code pages,
text/line navigation, snapshot-pinned links, per-file findings pagination and
incoming/outgoing import navigation. Architecture inspector and finding links
open the reader. Existing completed snapshots work without another analysis or
migration. See [file explorer behavior and access](file-explorer.md).

Live browser verification covered the pinned portfolio's 506-line app/page.tsx,
navigation to line 450 (the 401â€“506 page), literal text search to line 84,
following an import to components/ui/button.tsx and returning with browser Back
to the same snapshot and line. A file-switching reconciliation bug found during
verification was corrected; the reader no longer retains an old file panel.
Authorization/paging/text-escaping tests and the production build pass.

## Layout decision

The repository overview now serves as the completed project's default entry.
It quotes verified analyzed package descriptions, explains frontend/backend/
database evidence, groups API areas and presents representative source-connected
request paths. Examples open exact source lines or a focused route view without
losing the snapshot. It works with existing results and requires no new SQL or
scan. Descriptions, declarations, folder hints and detected calls are explicitly
distinguished; missing evidence remains unknown. See [overview behavior and
limitations](repository-overview.md).

Keep the web application at the root while the first worker is verified. `worker/` holds separate orchestration, contracts and parser; `lib/` server helpers/config, `supabase/migrations/` schema, `tests/` verification, and `docs/` decisions. The proposed `apps/web`, `apps/worker` and shared-package layout can follow without blocking the functional pipeline.

## Import increment and next security gates

Direct user table writes remain denied. Import/cancellation functions bind ownership and quota; the worker independently rechecks repository public visibility, ID and pinned commit. Migration 003 revokes direct worker table mutation and permits only lease-checked lifecycle/publication functions. See [worker setup and limitations](analysis-worker.md). Do not grant worker membership to Supabase API roles or use an owner/service-role connection. Migration 003 and runner provisioning have been completed in the development project. Development process mode is not an OS sandbox. Docker isolation and the final image vulnerability gate are now verified locally; target-host verification remains required.

The database tests execute the actual migration in PGlite (PostgreSQL WebAssembly). They model Supabase's `auth.users`, `auth.uid()` and `auth.jwt()` interfaces; they do not test GoTrue, PostgREST, production role provisioning or email delivery. Test those against an isolated Supabase project before launch.
