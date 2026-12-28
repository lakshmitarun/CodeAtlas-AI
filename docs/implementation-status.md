# Architecture comparison

Source: CodeAtlas AI Technical architecture blueprint, v1.0, 12 pages, supplied by the project owner. This records implementation status, not a claim that the entire design is delivered.

The initial checkout contained a Next.js starter with React, TypeScript, Tailwind, ESLint and newly added Supabase/Zod dependencies. The application still displayed the starter screen. There were no auth helpers, migrations, RLS policies, tests, analysis workers or product APIs.

| PDF area | This foundation increment | Remaining work |
| --- | --- | --- |
| Foundation (pp. 5, 7, 11–12) | Signup/login/confirmation/logout verified by owner, server access, config validation, baseline headers, threat model, CI | Production setup and security release checks |
| Data model (p. 5) | Application RLS, private quotas, owner-bound import/cancel, lease tokens, restricted runner role and transactional result publication | Delete and AI operations; retention job |
| API/UI (p. 6) | Auth, import, owned jobs/status/cancellation, redesigned workspace, folder/file dependency graph, evidence inspector, API/database flows, verified source windows for findings and a full analyzed-file reader with related findings/import navigation | Project deletion, global findings pagination and AI routes/pages |
| Import (p. 3) | Strict IDs, public metadata, pinned SHA, deduplication, queue/quotas, bounded archive download, filtering and resource caps | Broader unsupported-structure handling and refresh UX |
| Analysis (p. 4) | Trusted TypeScript AST inventory, symbols, relative/declared-alias edges, separate import coverage counts, initial syntax/security rules, Express/Next app routes, Prisma/Mongoose/Supabase operations and evidence-linked handler/helper flows | Full type/ESLint rules, broader framework/SQL support, runtime/dataflow precision, impact and automated documentation |
| Worker (p. 8) | Claim/lease/heartbeat, stale-token fencing, retry cap/backoff, cancellation, atomic publication, bounded in-memory source, Docker/process parser modes; owner applied migration 003 and verified a live hosted scan with strict TLS | Docker isolation (Docker absent locally), retention and deployment hardening |
| AI (p. 9) | No provider requests or AI controls are enabled | Consent, redaction, quotas, retrieval, validated suggestions and citations |
| Deployment/tests (pp. 10–11) | PostgreSQL-engine RLS/lifecycle tests, hostile archive fixtures, real parser child tests, API/config tests, opt-in real GitHub download/analysis smoke test, CI | Multi-process queue contention on hosted Postgres, Docker execution, full Playwright flows, benchmark and release checks |

## JSON-LD accuracy update

The v4 analyzer recognizes the supported JSON-LD serialization and escaping pattern, records its source evidence separately from issues, and retains raw HTML warnings for unsafe or uncertain patterns. Migration 006 is applied in the development project. A fresh portfolio scan was verified in the app: 39 files, zero findings, and one recognized JSON-LD protection at lines 83–97. Older stored results remain intact. Other environments need migration 006 and a fresh scan. See [rule coverage and rollout](json-ld-analysis.md).

## Database traces update

V5 adds native MongoDB driver detection, Supabase SSR factories, single-operation returning writes, and ordered handler/helper/database source ranges. The UI labels the driver, explains each operation, links every trace step to the pinned commit, and keeps import-only candidates separate. Migration 007 and the optional allowlisted five-snapshot testing extension are applied in the development project; other accounts retain the three-snapshot quota. A fresh C4GT scan completed with 91 files, 61 API routes and 319 database operations. The live UI was verified for GET /api/admin/users: getUsers at backend/controllers/adminController.js:20–43 connects to User.find at line 27, with pinned source links. No old snapshots were removed. SQL/Prisma engine identification, injected clients and runtime paths remain outside this increment. See [coverage and rollout](analysis-flows.md).

## Findings guidance update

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
findings; the live Findings page shows escaped JSON-LD at app/page.tsx:83–97 as a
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
navigation to line 450 (the 401–506 page), literal text search to line 84,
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

Direct user table writes remain denied. Import/cancellation functions bind ownership and quota; the worker independently rechecks repository public visibility, ID and pinned commit. Migration 003 revokes direct worker table mutation and permits only lease-checked lifecycle/publication functions. See [worker setup and limitations](analysis-worker.md). Do not grant worker membership to Supabase API roles or use an owner/service-role connection. Migration 003 and runner provisioning have been completed in the development project. Development process mode is not an OS sandbox; the Docker security gate remains unverified until Docker is available.

The database tests execute the actual migration in PGlite (PostgreSQL WebAssembly). They model Supabase's `auth.users`, `auth.uid()` and `auth.jwt()` interfaces; they do not test GoTrue, PostgREST, production role provisioning or email delivery. Test those against an isolated Supabase project before launch.
