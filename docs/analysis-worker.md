# Analysis worker

This worker processes imported public JavaScript/TypeScript repositories without installing or running repository code. The dashboard stays in the root Next.js application; `worker/` runs in a separate Node.js process.

## Setup for this project

1. Run `npm ci` for the project's locked worker dependencies.
2. Apply the missing files in `supabase/migrations/` in filename order in the same Supabase project. Existing development installations have applied through 020; do not reinitialize their database. Migration 003 adds lease fencing and worker functions and creates the restricted **NOLOGIN** runner role; later migrations add the current analysis and cleanup behavior.
3. Generate a strong password locally and enable the restricted runner login in Supabase's SQL editor. Replace the placeholder in the following SQL before running it; never send the password in chat or commit it:

   ```sql
   alter role codeatlas_runner with login password '<YOUR_GENERATED_PASSWORD>';
   ```

4. Copy `.env.worker.example` to `.env.worker`. In Supabase's **Connect** dialog, find the session-pooler connection string. Keep the project's pooler host/database and session-mode port, replace the username with `codeatlas_runner.PROJECT_REF`, and use the generated runner password. URL-encode special characters in the password. Set that connection string as `WORKER_DATABASE_URL`. Do not use the `postgres` owner's password, a service-role key, or a publishable key. See [Supabase connection options](https://supabase.com/docs/guides/database/connecting-to-postgres).
5. Choose one parser mode below. Keep `npm run dev` in one terminal. Run `npm run worker` in a second terminal, or `npm run worker:once` to process at most one available job. The worker loads `.env.worker` only, not `.env.local`.
6. Refresh the dashboard. An existing queued import should progress to `running` and then `succeeded`, or fail with a safe error code. Completed snapshots expose the overview, flows, findings, file explorer and coverage views with source evidence.

No Redis or AI key is required by the analysis worker. The production website
separately requires the [abuse-protection settings](production-abuse-protection.md). A public-read `GITHUB_TOKEN` in `.env.worker` is optional; downloading source still works without it within GitHub's shared IP allowance. The token is sent only to `api.github.com`, never to codeload or the parser. Quota failures are retried within the job's attempt cap.

## Parser mode A: Docker (default)

Docker Desktop is installed on the development machine, and the Linux-engine isolation checks have passed. On a fresh machine, install/start a Linux Docker engine first. To switch an existing development configuration, set `WORKER_SANDBOX=docker` in `.env.worker`, then run:

```sh
npm run worker:build-sandbox
npm run worker:scan-image
npm run worker:verify-docker
npm run worker:preflight
npm run worker
```

The runtime image contains the parser and locked TypeScript dependency, with no environment files or web application dependencies. Jobs use the non-root, offline, read-only resource policy and an independent 130-second container watchdog. Startup validates the image and runs a real parser smoke test before claiming jobs; an uncertain cleanup stops the worker. Real kernel isolation, OOM termination, watchdog and cancellation probes passed locally, as did separate-connection PostgreSQL tests. See [production verification, reports and supervision](production-worker-verification.md).

## Parser mode B: local development process

For local development without Docker, explicitly set these in `.env.worker`:

```dotenv
WORKER_SANDBOX=process
WORKER_ALLOW_LOCAL_PROCESS=1
```

Then run `npm run worker`. This parser runs in a separate Node.js process with a sanitized environment, no credentials, Node filesystem permissions limited to the trusted parser and TypeScript package, no child-process/native-addon/worker permissions, a 256 MiB V8 heap cap and the job deadline. It receives source only on stdin and never loads repository modules or config.

This mode **does not enforce OS network isolation or full process memory/CPU limits**. The Node permission model is an additional development guard, not a hostile-code sandbox. Do not present this mode as production isolation. Use the default container mode for the security release gate.

Production configuration now rejects this mode even when the local override is set.

## Queue lifecycle and credentials

- `claim_analysis_job` atomically claims with `FOR UPDATE SKIP LOCKED`, generates a per-claim lease token, increments attempts and sets a 120-second deadline. One worker processes one job at a time.
- Heartbeats run every five seconds and renew a 30-second lease without extending the deadline. Cancellation is checked before download, parsing and publication and during heartbeats. An owner cancellation stops the parser before the slot is freed.
- Expired leases are reclaimed with a delay and a maximum of three attempts. Transient network/quota/shutdown failures use bounded backoff and jitter. Unsupported/unsafe/oversized input fails explicitly. `--once` does not wait for a delayed retry.
- Publication validates the bounded result, uses one SQL transaction, derives all row IDs from this snapshot, and checks the live lease token and cancellation before writing. Stale workers cannot publish; bad references roll back every row. No partial scan is shown as complete. Completed snapshots are not overwritten by retries/failures.
- The runner refuses owner-style URLs and checks that the login role has no superuser, BYPASSRLS, role-creation or database-creation privileges. It switches to `codeatlas_worker`; that role can execute only the worker lifecycle functions and select approved metadata/results. Anonymous and authenticated API roles cannot call worker functions or directly write analysis results.
- Hosted database connections require certificate verification. URL query parameters are discarded to prevent TLS options overriding validation. Local loopback PostgreSQL can use an unencrypted connection. No arbitrary SQL, URL or command comes from repository files.
- Supabase database/pooler connections automatically use the public provider CA bundled in `worker/certs/supabase-ca.crt`. This fixes `SELF_SIGNED_CERT_IN_CHAIN` without disabling TLS or hostname verification and requires no extra environment variable. Other database hosts use Node's normal trust configuration.
- Logs contain job IDs, safe error codes, counts and durations; no connection strings, source, parser stderr, tokens or provider error bodies. A database outage may leave a leased job to be recovered by the next worker; it is not marked successful.

## Download and analysis scope

Before downloading, the worker rechecks public visibility, canonical owner/name, GitHub repository ID and the pinned commit via fixed API endpoints. It fetches a pinned gzip tar archive only from `codeload.github.com`, with redirects rejected. There is a small visibility-change race between metadata and archive retrieval; the public unauthenticated codeload request cannot acquire newly private content.

Archives are streamed and never extracted to disk. Defaults: 10 MiB compressed, 30 MiB expanded including excluded material, 1,000 eligible files, 256 KiB per eligible file, 10,000 total entries and 120-second job deadline. Paths, UTF-8, binary source, duplicate entries, root directories, symlinks/hardlinks and unsupported tar types are checked. Vendor/generated/hidden folders, environment files, binary assets and non-source files are excluded. Repositories without eligible JS/TS fail as unsupported.

The analyzer produces SHA-256 content hashes, line counts, top-level symbols, literal import edges, coverage counts and manifest-based framework detection. V2 adds JSONC config aliases, separates external/asset imports, and detects supported API/database patterns with source evidence. It uses the trusted TypeScript parser and an in-memory binder. Config JSONC is read only as bounded data; project plugins, ESLint configuration, hooks and dependencies are never executed. Initial findings cover syntax diagnostics and potential direct eval, Function-constructor and raw JSX HTML rendering patterns. Messages contain no literal snippets. They are review prompts, not proof of an exploitable bug or a complete security audit.

The graph and first API/database flow view are implemented. See [analysis v2 setup, supported patterns and limits](analysis-flows.md); migration 004 and a new scan are required to populate v2 results. Comprehensive ESLint/type rules, full embedded source viewing, complete findings pagination, retention and automated documentation remain later features. AI remains off.

## Verification

`npm test` covers hostile archives/limits, parser fixtures, the real restricted parser subprocess, RLS/function grants, cancellation, stale-lease fencing, retry caps, rollback on invalid publication and a complete mocked-download → real parser → real PostgreSQL-engine publication path. PGlite models PostgreSQL/Auth; actual hosted role login and pooler/TLS connectivity still require your credentials.

Opt-in real-source smoke test, using a public JavaScript repository without execution:

```powershell
$env:WORKER_LIVE_TEST='1'
npx vitest run tests/worker-live.test.ts
```

Keep live tests opt-in; ordinary checks do not download repositories. Docker's OS isolation and hosted database connectivity remain separate verification steps before public deployment.
