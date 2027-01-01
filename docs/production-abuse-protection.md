# Production abuse protection

Implemented locally; no hosted database migration, Redis configuration, Vercel
settings, deployment, push or live-account changes have been performed.

## Request protection

The Next proxy checks IP budgets before session refresh, database reads and
GitHub work. Imports/reanalysis share a budget across repository IDs. Source
files and finding windows share minute/hour budgets across IDs. Mutations and
auth callbacks have their own caps. Authentication actions check their actual
operation inside the action, independently of the page URL and submitted email.
Changing the Server Action destination therefore cannot bypass signup/login/reset
limits. Existing ownership, origin checks, streamed input caps and database quotas
remain enforced separately.

| Per-network budget | Requests | Window |
| --- | ---: | ---: |
| All matched workspace/auth/API requests | 240 | 1 minute |
| Import and reanalysis | 10 | 1 hour |
| Source downloads and finding source windows | 30 | 1 minute |
| Source downloads and finding source windows | 180 | 1 hour |
| API mutations | 30 | 1 minute |
| Auth callbacks | 30 | 10 minutes |
| Sign in | 20 | 10 minutes |
| Signup | 5 | 1 hour |
| Password reset email | 5 | 1 hour |
| Password update | 10 | 10 minutes |
| Sign out | 20 | 1 minute |

Counters are shared by IP across accounts, sessions and application instances.
Vercel must provide `x-vercel-forwarded-for`; the application does not trust
arbitrary `x-forwarded-for`, `x-real-ip`, cookies or user IDs as replacements.
Multiple/invalid addresses fail closed. IPv4-mapped IPv6 is normalized to IPv4;
native IPv6 shares a /64 budget to prevent interface-address rotation. Networks
with shared public addresses also share these caps. A direct non-Vercel production
server needs a separately reviewed trusted-proxy adapter; it is rejected now.

Production stores only HMAC-SHA256 IP identifiers in Redis keys, not raw IPs or
account emails. The HMAC key is independent of application/database credentials.
Keys expire after their budget windows. An atomic Lua operation checks every
budget and increments them together; denied requests do not extend expiry or
consume unrelated operation budgets. Windows use Redis expiry/server time rather
than individual application clocks. Rotating the HMAC key resets its budget keys.

Exhaustion returns 429 with `Retry-After` and private/no-store responses. Missing
configuration, an untrusted/missing IP, malformed responses or Redis failure return
503; production never falls back to per-process counters. Auth actions redirect to
existing safe rate-limit/unavailable messages without revealing account existence.
Timeouts and response-size bounds prevent an unbounded Redis REST response.
No raw IPs, credentials, provider responses or exception diagnostics are logged.

Local `next dev` uses the same caps in memory when Redis is absent. All local
clients share one development identity; forwarded headers cannot mint new buckets.
This local store resets on process restart and is not production reliability proof.
There is no hourly import or snapshot quota exemption in local mode. Tests mock
request contexts or use explicitly constructed test limiters; there is no test
bypass environment flag in the production path.

For the prepared private file and the owner's next steps, see
[production Redis setup](production-redis-setup.md).

## Before a Vercel release

1. Apply migrations through `202701010021_production_abuse.sql` using the database
   administrator. The migration restores the canonical importer for analyzer v16,
   removes `reserve_repository_import_local` and its allowlist table, invalidates
   outstanding import tickets and reasserts restricted function grants. It restores
   **5 reservations per user/hour, 20 global/hour, 3 snapshots/project, 20 projects/user,
   3 attempts/snapshot, one active job/user and 50 queued/running jobs globally**.
   A short transaction lock serializes global queue admission. Existing snapshots,
   findings, projects and jobs are preserved; accounts above the cap must clean up
   before creating additional snapshots. This migration is needed even if the web
   development flag has already been removed: old RPC grants are independently
   callable through PostgREST until the migration is applied.
2. Create a dedicated Upstash Redis database or use an appropriate existing one.
   In the web project's server-only environment, set `UPSTASH_REDIS_REST_URL`,
   `UPSTASH_REDIS_REST_TOKEN` and `ABUSE_IP_HASH_KEY` (64 random hex characters).
   Use its HTTPS REST endpoint, not a `redis://` connection string or read-only
   REST token. Generate the HMAC key locally using a password manager or a trusted
   random generator; do not paste it into chat or commit it. Never use `NEXT_PUBLIC_`
   prefixes. Keep these settings outside the analysis parser/Sandbox environment.
   Atomic EVAL/GET/PTTL/INCR/PEXPIRE permissions are needed. No Redis credentials
   were created or inserted by this implementation.
3. Verify Vercel supplies the trusted IP header on the actual hosted path, limits
   share state across instances, and denial/outage responses work. Production
   intentionally rejects protected traffic without this setup. No build-time
   access to Redis is needed, so a production build can still be verified locally.
4. Keep Supabase Auth native rate limits, SMTP quotas and appropriate CAPTCHA/abuse
   controls enabled. The public Supabase Auth API can be contacted directly and
   is outside this website proxy. Public PostgREST calls remain bounded by DB
   reservation quotas/RLS, not this web IP throttle. Add reviewed Vercel WAF/edge
   policies and cost limits for volumetric attacks and distributed IP rotation;
   application counters alone do not prevent serverless/Redis request costs.

The old `LOCAL_DISABLE_IMPORT_HOURLY_LIMIT` flag is ignored and removed from the
example environment. Both old development SQL setup files now fail explicitly
rather than recreate exceptions. Nothing here automatically applies SQL remotely.

## Verification

`tests/abuse-protection.test.ts` checks identity normalization, spoofing, shared
keys, HMAC privacy, safe configuration, timeouts/provider failures and local caps.
`tests/abuse-boundaries.test.ts` checks 429/503 before expensive work and action
budgets independent of page URLs. The PostgreSQL-backed worker database suite
simulates an installed bypass, applies the migration twice, checks ticket
invalidation/removal, enforces three snapshots and five hourly reservations, and
verifies anonymous/worker grant restrictions. The import API test verifies an
obsolete flag never selects the bypass RPC.

A real isolated Redis fixture checks concurrent admission, atomic multi-budget
accounting, TTL reset and corruption handling. It uses a checksum-pinned official
container, no exposed ports, no network and disposable counters. Run with Docker:

```powershell
$env:ABUSE_REDIS_TEST='1'
npm run abuse:verify
```

The pinned image must already be pulled; the CI workflow pulls its exact digest
before this opt-in test. Results are recorded in ignored `coverage/abuse-redis.json`.
Hosted Upstash/Vercel behavior remains a separate pre-release verification.

Sources: [Vercel request headers](https://vercel.com/docs/headers/request-headers)
and [Upstash REST API](https://upstash.com/docs/redis/features/restapi).

Local validation: 946 application tests passed with 13 opt-in cases skipped; the
real Redis verification was run separately and passed all five checks. Lint,
TypeScript and the production website build passed. Repository/history secret
scanning found zero remaining candidates in its stated scope. A temporary
localhost production server verified safe failure without configured protection,
including encoded API paths. No hosted migration, Redis/Vercel configuration or
deployment was performed.
