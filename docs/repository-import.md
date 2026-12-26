# GitHub repository import

## Setup

The foundation migration is already applied in the owner's Supabase project. Apply only `supabase/migrations/202612250002_repository_import.sql` once in the same project's SQL editor. It adds private import quotas/tickets, queue ownership, the one-active-job-per-user constraint and three narrowly scoped functions. It does not recreate the foundation schema. If a different database already has multiple queued/running jobs for the same user, resolve them before applying the unique constraint.

No additional secret is required. `GITHUB_TOKEN` is optional and server-only; use public-repository read access. Never put a real token in `.env.example`. GitHub's public REST requests work without a token but share an IP-based allowance. See [GitHub's REST rate-limit documentation](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

## Available behavior

1. Sign in and paste `owner/repository` or `https://github.com/owner/repository` into the dashboard's import form. A trailing `.git` or slash is accepted. Subdirectories, alternate hosts, credentials, query strings and fragments are rejected.
2. The server verifies the session, reserves a durable import allowance, fetches public repository metadata, then resolves the default branch through the exact Git reference endpoint. It records the immutable 40-character commit SHA.
3. One transaction creates/reuses the caller's project and snapshot and enqueues an analysis job. Repeated imports of the same repository/commit/analyzer reuse an active or completed snapshot. Private repositories, moved URLs, empty repos, invalid responses, oversized metadata and GitHub errors do not publish partial projects.
4. The dashboard shows the repository, commit and queue status. A queued job can be cancelled immediately to free the user's slot. Running jobs receive a cancellation request; the worker must stop before the slot is freed. Refresh status is explicit. Completed jobs link to inventory/findings.

## Limits and trust boundary

- Maximum request body: 4 KiB, with a 5-second body-read timeout. Identifier length: 250 characters.
- Only fixed `https://api.github.com` endpoints are used. Redirects are rejected, including repository renames; submit the current URL instead. Metadata/ref responses are capped at 64 KiB each and share a 10-second overall timeout.
- Five import attempts per user and twenty globally per one-hour window, starting with the first attempt for each quota bucket. Reservations are transactional and fail closed. Failed GitHub requests count as attempts. The low global allowance conserves unauthenticated API quota; GitHub can still throttle earlier when other apps share the same IP. No automatic retries consume extra requests.
- One active job per user, 50 globally, 20 projects per user, 3 snapshots per project and 3 jobs per snapshot. Snapshot cleanup/project deletion will be a later feature; caps currently fail explicitly.
- User sessions still cannot directly write project/job/result tables. Security-definer functions bind ownership to `auth.uid()`, validate scalar values, use a fixed empty search path and never accept an arbitrary URL or user ID. Anonymous users cannot execute these operations.
- A direct authenticated RPC caller can supply repository metadata with a valid quota ticket. Treat every queued request as untrusted. The future worker **must independently revalidate repository ID, public visibility and the pinned commit before fetching source**, even when the web API already checked them. Queue metadata is not published analysis evidence.
- Cross-origin browser mutations are rejected. Read APIs remain protected by verified sessions and ownership/RLS. Errors use safe codes and request IDs, without provider diagnostics, source text or credentials.

## API

| Endpoint | Behavior |
| --- | --- |
| `POST /api/projects` | JSON `{ "repository": "owner/repo" }`; returns project/snapshot/job IDs and pinned commit, normally 202 |
| `POST /api/projects/:id/analyze` | Owner-scoped refresh using the stored repository identity; rejects a replaced repository name |
| `GET /api/jobs/:id` | Owned job state/progress; 404 for missing/foreign IDs |
| `DELETE /api/jobs/:id` | Cancel an owned queued job or request running-job cancellation |

Successful reuse of a completed snapshot returns 200. GitHub rate errors return 429 with `Retry-After`. Import allowance exhaustion returns 429; active-job conflicts and project/snapshot caps return 409. A missing migration returns `IMPORT_SETUP_REQUIRED`, rather than displaying a successful import.

## Verification

`npm test` executes parser/SSRF validation, bounded GitHub fetch fixtures, API authorization/error tests and the real migrations in PGlite. Database tests prove idempotent import, caller ownership, private quota denial, anonymous denial, one active job per user, cancellation, ticket ownership/expiry and durable quota enforcement.

An opt-in smoke test performs two real reads against GitHub's public sample repository. In PowerShell: `$env:GITHUB_LIVE_TEST='1'; npx vitest run tests/github-live.test.ts`. It does not clone, download source, create an account or write to GitHub. Ordinary tests skip it.

## Next work

The separate [analysis worker](analysis-worker.md) now handles claiming/leases, public visibility revalidation, bounded source download/filtering, isolated parsing and atomic publication after migration 003 and runner setup. Queued imports are never presented as scanned or complete. Next expand graph exploration, rules and API/DB inference, and verify the remaining deployment/security gates.
