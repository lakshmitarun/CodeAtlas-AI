# Architecture comparison

Source: CodeAtlas AI Technical architecture blueprint, v1.0, 12 pages, supplied by the project owner. This records implementation status, not a claim that the entire design is delivered.

The initial checkout contained a Next.js starter with React, TypeScript, Tailwind, ESLint and newly added Supabase/Zod dependencies. The application still displayed the starter screen. There were no auth helpers, migrations, RLS policies, tests, analysis workers or product APIs.

| PDF area | This foundation increment | Remaining work |
| --- | --- | --- |
| Foundation (pp. 5, 7, 11–12) | Signup/login/confirmation/logout verified by owner, server access, config validation, baseline headers, threat model, CI | Production setup and security release checks |
| Data model (p. 5) | Application RLS, private quotas, owner-bound import/cancel, lease tokens, restricted runner role and transactional result publication | Delete and AI operations; retention job |
| API/UI (p. 6) | Auth, import, owned jobs/status/cancellation, redesigned workspace, folder/file dependency graph, evidence inspector, searchable file inventory and findings | Project deletion, full findings pagination, embedded source and AI routes/pages |
| Import (p. 3) | Strict IDs, public metadata, pinned SHA, deduplication, queue/quotas, bounded archive download, filtering and resource caps | Broader unsupported-structure handling and refresh UX |
| Analysis (p. 4) | Trusted TypeScript AST inventory, symbols, relative-import edges, unresolved counts, initial syntax/security rules with evidence | Full type/ESLint rules, route/database inference, impact and documentation |
| Worker (p. 8) | Claim/lease/heartbeat, stale-token fencing, retry cap/backoff, cancellation, atomic publication, bounded in-memory source, Docker/process parser modes; owner applied migration 003 and verified a live hosted scan with strict TLS | Docker isolation (Docker absent locally), retention and deployment hardening |
| AI (p. 9) | No provider requests or AI controls are enabled | Consent, redaction, quotas, retrieval, validated suggestions and citations |
| Deployment/tests (pp. 10–11) | PostgreSQL-engine RLS/lifecycle tests, hostile archive fixtures, real parser child tests, API/config tests, opt-in real GitHub download/analysis smoke test, CI | Multi-process queue contention on hosted Postgres, Docker execution, full Playwright flows, benchmark and release checks |

## Layout decision

Keep the web application at the root while the first worker is verified. `worker/` holds separate orchestration, contracts and parser; `lib/` server helpers/config, `supabase/migrations/` schema, `tests/` verification, and `docs/` decisions. The proposed `apps/web`, `apps/worker` and shared-package layout can follow without blocking the functional pipeline.

## Import increment and next security gates

Direct user table writes remain denied. Import/cancellation functions bind ownership and quota; the worker independently rechecks repository public visibility, ID and pinned commit. Migration 003 revokes direct worker table mutation and permits only lease-checked lifecycle/publication functions. See [worker setup and limitations](analysis-worker.md). Do not grant worker membership to Supabase API roles or use an owner/service-role connection. Migration 003 and runner provisioning have been completed in the development project. Development process mode is not an OS sandbox; the Docker security gate remains unverified until Docker is available.

The database tests execute the actual migration in PGlite (PostgreSQL WebAssembly). They model Supabase's `auth.users`, `auth.uid()` and `auth.jwt()` interfaces; they do not test GoTrue, PostgREST, production role provisioning or email delivery. Test those against an isolated Supabase project before launch.
