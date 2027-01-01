# CodeAtlas AI

An engineering workspace combining evidence-linked repository architecture (CodeAtlas) and static diagnostics (AutoCodeSensei). Version 1 targets public JavaScript/TypeScript repositories without executing their code. Core analysis will work without an LLM.

This checkout implements Supabase account access, public GitHub import, pinned snapshots, durable jobs, a separate static-analysis worker, a redesigned repository workspace, an interactive dependency map, inventory/findings results, RLS and automated checks. See [worker setup](docs/analysis-worker.md), [import setup](docs/repository-import.md), [the PDF comparison](docs/implementation-status.md) and [threat model](docs/threat-model.md). AI is not implemented.

## Local development

Requirements: Node.js 24 and npm. Use a dedicated Supabase project or local Supabase stack. No paid service is required.

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local` if you do not already have that file. Keep existing credentials private.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from Supabase's Connect dialog. Use an `sb_publishable_...` key, never a secret/service-role key. Set `APP_URL=http://localhost:3000` for development.
4. Apply `supabase/migrations/202612250001_foundation.sql` to the dedicated project using its SQL editor or a migration runner. It expects the standard Supabase auth schema/roles. Do not apply it twice or to an unrelated project. With the Supabase CLI and a local Docker stack, initialize/start the stack and apply with `supabase db reset` only against that disposable local database. No database has been modified automatically by this change.
5. In Supabase Auth, enable email/password, require email confirmation, and configure a minimum password length of 12. Set Site URL to `http://localhost:3000` and allow redirect URL `http://localhost:3000/auth/callback`. Keep the default PKCE-compatible confirmation email linking to `{{ .ConfirmationURL }}`. Confirmation must be opened in the browser that started registration.
6. Apply `supabase/migrations/202612250002_repository_import.sql` once after the foundation migration. If the foundation was already applied, run only this new migration.
7. Apply `supabase/migrations/202612250003_analysis_worker.sql` once after migration 002. Provision the restricted runner password and `.env.worker` using [worker setup](docs/analysis-worker.md). Choose Docker or explicitly enable the local development parser mode.
8. Run `npm run dev`, then open `http://localhost:3000`. Sign in and import a public repository. Run `npm run worker` in a second terminal. Refresh the dashboard for results. The worker can process existing queued imports.

Without Supabase configuration, development shows setup guidance; partial/invalid settings fail startup with variable names only. Production requires both Supabase settings and an explicit HTTPS `APP_URL`; use the exact origin and matching Auth allowlist for that deployment. Never copy the fake CI settings into a real deployment.

Email password recovery is available from **Forgot password?** on sign in. It
uses the existing callback and Supabase email service; see [recovery setup and
testing](docs/password-recovery.md). No new SQL or environment keys are required.

Import and the worker work without a GitHub token within GitHub's public request allowance. Optionally set public-read `GITHUB_TOKEN` separately in each process's environment. The worker requires `WORKER_DATABASE_URL` in `.env.worker`; the web app does not. No source is sent to an AI provider. Groq is not required. Production web abuse protection requires the server-only
Redis REST/HMAC settings in [production setup](docs/production-abuse-protection.md);
local development uses the same caps in memory. The worker queue remains PostgreSQL.

## Website deployment

The Next.js website uses Vercel and the existing database/authentication stays on
Supabase. A separate Vercel Daemon/Sandbox worker is implemented locally, with its
instance count disabled until cloud verification passes. The local worker remains
available. See [website setup](docs/deployment.md) and [hosted worker verification](docs/vercel-worker.md).
No Vercel deployment has been created yet; public launch waits for remaining work.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run check` runs all four. Build uses production configuration validation; set an explicit HTTPS `APP_URL` in its environment. The build does not require a worker or fetch Google Fonts. Tests use isolated in-memory PostgreSQL through PGlite; no live database or real credentials are required. They execute the migration and test two-user ownership, anonymous denial, result-write restrictions, worker permissions, cross-snapshot constraints and cleanup. API tests verify ownership filters, pagination, request IDs and safe errors.

CI uses fake public settings, runs these checks and audits production dependencies. PGlite models the Supabase Auth database interface; live email confirmation, session refresh, PostgREST grants and real deployment role provisioning still need integration testing. Before releasing, use two real accounts to verify login/logout and cross-account denial against an isolated Supabase project.

## Database access boundary

All eleven application tables use RLS. Users can read only their own rows and update their own display name. Direct project/job/result writes remain denied. Quota-limited import and job cancellation use narrow owner-bound functions. Project deletion and AI/chat writes are not exposed. Queued metadata is untrusted and must be revalidated by the future worker.

The foundation creates `codeatlas_worker` as NOLOGIN, NOINHERIT, NOBYPASSRLS. Migration 003 restricts writes to lease-checked functions and creates `codeatlas_runner` as NOLOGIN until you set its password and enable login. Do not grant worker membership to `anon`, `authenticated` or `authenticator`, and never use a database owner/service-role credential. No password is generated in source and no live worker is started automatically.

## Next milestone

Verify Docker isolation, then expand deterministic rules, embedded source viewing and framework coverage. Hosted runner connectivity has been verified in development. [Analysis v2](docs/analysis-flows.md) adds declared aliases, separate external-import counts, Express/Next app endpoints and Prisma/Mongoose/Supabase flow evidence. Apply migration 004 once, restart the worker and request a new analysis. Keep [worker limitations](docs/analysis-worker.md) visible; static analysis does not establish runtime certainty or prove safety.

The MongoDB correction in v3 also requires migration 005 once after 004, a worker restart and a new scan. It detects cached Mongoose model fallbacks and supported document writes while preserving completed scans.

For the owner's local testing, the optional [local quota setup](docs/local-testing.md) bypasses hourly import budgets for an administrator-enabled test account. Standard production imports retain their quota. Flow, map and finding views include simple explanations and source evidence; findings remain review prompts rather than confirmed vulnerabilities.

The [finding code viewer](docs/code-viewer.md) displays verified source from the scanned commit with highlighted evidence, line numbers, surrounding context and review steps. Open a finding to load it; no new scan or SQL setup is needed.

## Architecture workspace

Open an analyzed repository from the dashboard. Switch between folder and file dependency maps, filter by path or top-level directory, and select nodes or connections to inspect import evidence. Drag the canvas or scroll to move; use the direction buttons for precise panning, +/− or pinch to zoom, and Fit map to see the whole graph. Large maps start at a readable zoom with bounded panning. Source links point to the analyzed commit. The Files tab searches the complete loaded inventory and paginates it; Findings currently shows up to 100 stored findings.

The graph API requires an authenticated owner and a completed snapshot. It reads all bounded dependency pages rather than silently truncating at Supabase's response limit. The canvas draws at most 250 nodes and 2,000 grouped connections and shows an explicit limit notice; narrow the filters for large repositories. JSON export contains the complete stored graph, up to the API bounds of 1,000 files and 20,000 import records. Unresolved imports and analysis limitations remain visible. No additional migration or environment setting is needed for this interface.

## Repository secret checks

Before release, run `npm run secrets:install`, `npm run secrets:test` and
`npm run secrets:scan`. The pinned scanner checks reachable history and
tracked/non-ignored working files, emits location-only results and runs in CI.
See [secret-scanning instructions and limitations](docs/secret-scanning.md).
No deployment or application API key is needed for these checks.
