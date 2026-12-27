# Local analysis without the hourly import quota

The owner requested unlimited hourly imports for local testing. `.env.local` now sets `LOCAL_DISABLE_IMPORT_HOURLY_LIMIT=1`. The web server uses the test reservation RPC only when `NODE_ENV=development`, the request URL is loopback and `APP_URL` is loopback. Production and network-hosted requests keep the standard reservation function.

The optional `supabase/dev/local-import-testing.sql` script is separate from production migrations. It creates a private, RLS-enabled test-account allowlist and an authenticated reservation function. The function denies anonymous sessions and accounts that an administrator has not enabled. It issues the same short-lived, owner-bound import ticket as normal reservations, without checking or increasing hourly budgets. It does not change import ownership, active-job, project/snapshot, retry, queue, archive or analysis resource caps.

This setup was applied to the owner's development project and enabled for the owner of the affected repository. The v3 scan then completed and the live interface displayed 61 API routes and 328 MongoDB operations.

To disable it, remove the flag or set it to `0` in `.env.local`. An administrator can also set the account's `enabled` value to `false` in `codeatlas_private.local_import_testers`. Do not install this optional development capability in a production database. An allowlisted account can call the test RPC directly while the database capability remains enabled; the loopback restriction is enforced by the web application, not by PostgreSQL.

Result explanations now distinguish source observations, possible import connections and runtime uncertainty. Route details explain request → handler → database, with pinned file/line evidence. Findings include plain-language meaning, a source location and review steps. The architecture guide explains arrows as imports rather than runtime sequence.
