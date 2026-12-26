# Foundation threat model

## Assets and trust boundaries

Assets: accounts, project ownership, versioned results, job integrity, source confidentiality, worker credentials and resource quotas. The browser is untrusted. The Next.js server verifies a session through Supabase Auth for each protected data access. PostgreSQL RLS independently derives ownership from the project. Public GitHub files, repository configuration, archives, comments and AI output are hostile data.

The web app uses a publishable key and the user's cookie session. No service-role or worker credentials are loaded into web helpers. A separate NOLOGIN database role may read project metadata and mutate analysis tables; it cannot modify accounts, projects or chat. A future worker login must have only that role and minimal connection/schema grants, with no superuser, BYPASSRLS or API-role membership.

## Threats and controls

| Threat | Current foundation control | Required before relevant feature ships |
| --- | --- | --- |
| Cross-account access | Verified `getUser`, explicit owner filters, inherited RLS, no anonymous access; two-user database tests | Test deployed PostgREST and every new object endpoint |
| Forged jobs/results | Direct writes denied; owner-bound import/cancel; worker revalidation, atomic claims, live-lease-token publication | Hosted multi-worker contention and PostgREST checks |
| Credential leakage | Server-only modules, publishable-key validation, ignored environment files, redacted validation errors | Secret scanning, log retention and redaction of imported excerpts |
| Login abuse/CSRF | Next.js Server Actions enforce request origin; no GET logout; fixed configured auth callback origin; provider auth limits | Set Supabase password minimum to 12, email confirmation, auth rate limits/CAPTCHA and SMTP as appropriate |
| Stored XSS | React text rendering; no raw HTML or Markdown renderers; no source/AI displayed yet | Sanitize Markdown and tighten CSP before content rendering. Current CSP restricts frames, objects, base URLs and form targets; it does not yet restrict scripts |
| SSRF/archive attacks | Fixed GitHub/codeload destinations, no redirects, pinned SHA, bounded streaming decompression, no disk extraction, traversal/link/binary/duplicate rejection tests | Hosted egress controls and broader archive fuzzing |
| Malicious project execution | Trusted TypeScript parsing of strings; no repo config/dependencies executed; separate credential-free parser. Docker mode has no network/mounts and bounded resources | Verify Docker on supported host. Explicit process development mode has no OS network/CPU isolation and is not a production sandbox |
| Resource exhaustion | Per-user/global quotas, queue caps, 120-second deadline, leases/retries, bounded archives/AST outputs, subprocess heap/time limits; Docker CPU/memory/process caps | IP throttling, retention, broader parser adversarial benchmarks |
| AI data exfiltration | No AI provider requests | Explicit consent, minimal redacted context, quotas, no tools, output and patch validation |

## Operational boundaries

Use a dedicated Supabase project or local stack. Do not apply migrations to an unrelated existing application. Production requires explicit HTTPS `APP_URL`, Supabase settings, email confirmation and matching redirect allowlist. Auth responses are private/no-store. No paid fallback, billing change or deployment is performed by foundation code.

Do not use this app to execute imported repository install scripts, builds, tests, ESLint configs, TypeScript plugins or hooks. Running checks for CodeAtlas itself is trusted development work and is distinct from analyzing imported repositories.

## Release gate

This increment is a development foundation. Import isolation, complete abuse limits, worker lifecycle, live Auth/PostgREST verification, source sanitization and security end-to-end testing remain required before a public analysis release.
