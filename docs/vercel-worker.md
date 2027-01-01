# Vercel worker implementation and release gate

The Vercel worker integration is implemented locally. **It is not deployed and
the Vercel cloud verification has not passed:** no Vercel project/authentication
is configured yet. Keep the worker instance count at zero while completing the
project. The existing local Docker/process workflows remain available.

The final local image scan and website production build were completed on
2027-01-01. Image
`sha256:caa63536344d3d91eda29fee402535de91b8eece0aa935b9d1676358a34d17fc`
reports zero known vulnerabilities across 19 Alpine and 68 Node packages,
including TypeScript and the Sandbox SDK. The scan used refreshed advisories
(database timestamp 2026-12-31), included unfixed findings and all severities, and
ran with container networking disabled. The report's image ID matches the final
local worker tag. The offline packaging probe also passed for the non-root user,
SDK import, current parser assets, TypeScript notices and bundled CA certificate.

`npm run build` passed compilation, TypeScript checks and generation of all 16
static pages, using process-only placeholder public settings and an HTTPS
`APP_URL`. Its record is `coverage/website-build-verification.json`; worker scan
records are listed below. No source fix was required by these checks. The worker
instance count remains zero, and nothing was deployed. These local checks do not
replace the pending Vercel cloud verification.

## Architecture

Use two Vercel projects from the same repository:

| Project | Configuration | Secrets and purpose |
| --- | --- | --- |
| Website | `vercel.json` | Existing public Supabase settings and HTTPS `APP_URL`; optional public-read GitHub token |
| Worker only | `vercel.worker.json` | Restricted `WORKER_DATABASE_URL`; optional public-read GitHub token; Vercel-managed Sandbox authentication |

The separation keeps worker database credentials out of the website project.
The worker project has no public job endpoint. It uses a Daemon to poll the
existing Supabase leased queue, one job at a time, and creates an ephemeral
Sandbox for each parse. The laptop is unnecessary once the hosted worker is
enabled and verified. The worker does not need Redis or Groq. The web application
separately requires Redis REST/HMAC settings and migration 021 for
[production abuse protection](production-abuse-protection.md).

The existing heartbeat, attempt cap, deadline, cancellation, restricted login,
TLS validation, stale-lease fencing and atomic publication remain in use. A
provider quota/authentication/policy failure stops the worker; transient provider
unavailability uses the existing bounded job retry mechanism. Provider error
bodies, source and credentials are never printed by the adapter.

## Parser boundary

- Official `@vercel/sandbox` SDK 5.4.1, locked in `package-lock.json`.
- A fresh, nonpersistent Linux/amd64 microVM with one vCPU and 2 GiB of memory,
  `networkPolicy: deny-all`, no exposed ports, drives, repository clone, managed
  credential grants or inherited environment values.
- Only fixed trusted parser modules and the locked TypeScript package files are
  uploaded. Repository text is streamed over stdin as JSON, never interpolated
  into commands, installed as dependencies or executed as source files.
- Trusted uploaded assets are owned by root and made read-only before parsing.
  The parser runs as UID/GID 10001 with empty supplementary groups, cleared
  capabilities, no-new-privileges, a clean environment and Node permissions.
  It cannot write files or spawn repository processes.
- Node heap is capped at 256 MiB. Process/file-descriptor/core/file-size limits
  are set by `prlimit`. The parser has a 130-second command/watchdog timeout;
  the whole VM has an independent 180-second provider session lifetime.
- Input retains the current file/count/byte limits and 64 MiB escaped JSON cap.
  Combined parser output is limited to 8 MiB, then validated with the existing
  result schema before the worker can publish it.
- A specific session is used so SDK calls cannot silently resume a replacement
  VM. The startup smoke test validates policy metadata, actual non-root/network/
  capability/permission behavior and a real parser result, then pins subsequent
  jobs to the provider-resolved image digest. A reviewed digest can be configured
  through `VERCEL_SANDBOX_IMAGE` later.
- Completion, failure, cancellation and shutdown attempt stop and confirmed
  deletion using deadlines independent from the cancelled job. Cleanup uncertainty
  is fatal and prevents that worker loop from claiming another job. A lost create
  response is recovered using the worker-generated unique sandbox name; absence
  after a transport loss is treated as uncertain, not silently accepted.

This is a different boundary from local Docker: the VM filesystem itself is not
mounted read-only and its provider memory limit is 2 GiB rather than 512 MiB.
Filesystem write restrictions are enforced for the parser through Node
permissions and read-only assets. The cloud provider's isolation, command
timeouts, firewall and VM resource behavior must be verified in the real project.
Nonpersistent VM files are deleted; Vercel can still retain control-plane command
metadata/logs under its service policies. Do not claim zero provider retention.

See [Sandbox firewall](https://vercel.com/docs/sandbox/concepts/firewall),
[SDK reference](https://vercel.com/docs/sandbox/sdk/javascript) and
[Daemon configuration](https://vercel.com/docs/daemons/config-reference).

## Local verification

```sh
npm run worker:build-vercel
npm run worker:test-vercel-local
npm run worker:scan-vercel
```

The image bundles the orchestrator into JavaScript, includes only its runtime
dependencies and parser assets, and runs as non-root. It contains no environment
files, website code, Next.js dependency or package managers. Dockerfile-specific
ignore rules restrict the build context; environment values are never copied or
declared as build arguments in the Dockerfile.

Unit tests cover policy rejection, rejected/ambiguous creation, sanitized errors,
input and output limits, image pinning, late creation after cancellation, active
cancellation, cleanup failure and publication fencing. The local execution test
runs the actual adapter/parser commands behind an SDK-shaped Docker transport.
It verifies Linux execution and real source-linked flow results, but **does not
prove the behavior of Vercel's cloud service**. CI runs these local tests and the
image advisory gate without cloud credentials.

Reports are ignored local artifacts:

- `coverage/vercel-local-execution.json`: local execution checks, explicitly
  marked `providerVerified: false`.
- `coverage/vercel-worker-scan.json` and `coverage/vercel-worker-vulnerabilities.json`:
  worker image advisory status, image ID and inventory.
- `coverage/vercel-sandbox.json`: actual cloud verification status. Missing
  project authentication produces `blocked`, a nonzero exit, and no cloud calls.

## Later: create and test the worker project

Do this after the remaining product work, not as an automatic public launch.

1. Create a **separate** Vercel project such as `codeatlas-worker` using this
   repository. Link the local checkout to that worker project with the Vercel CLI.
   Keep the existing website project separate.
2. Set `WORKER_DATABASE_URL` to the existing restricted runner connection, and
   `WORKER_SANDBOX=vercel` in the worker project's Production environment. Optional:
   `GITHUB_TOKEN` and `VERCEL_SANDBOX_REGION=bom1`. Do not add website Supabase keys,
   service-role keys or an administrator database login.
3. Use Vercel's managed OIDC authentication on the Daemon. The SDK reads its
   rotating token file; tokens are not forwarded into the parser. For local cloud
   verification, supply a short-lived OIDC token through the existing private
   `.env.worker`, or use `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`.
   Never put credentials in chat or committed examples. Avoid overwriting the
   website's existing `.env.local` when pulling Vercel settings.
4. Run `npm run worker:verify-vercel`. This creates short-lived cloud sandboxes
   (usage is billable subject to plan quotas), checks policy/parser behavior,
   verifies source-linked flows, cancels an active parser and independently
   checks deletion. It never connects to Supabase or claims a database job.
5. Keep `vercel.worker.json` at `instances: { "bom1": 0 }` until the report passes.
   Validate the restricted database startup with `WORKER_SANDBOX=vercel` and
   `npm run worker:preflight` in the same private, authenticated environment.
6. When ready, set that instance count to one and use the worker configuration
   explicitly: `vercel --local-config vercel.worker.json --prod`. This is a later
   deployment action, not performed by the implementation task. Normal website
   Git deployments continue to use `vercel.json`; the worker needs its own
   configuration/deployment workflow rather than the website's default config.
7. Confirm the worker logs report ready, import one disposable public repository
   through the website, and inspect the resulting source-linked analysis. Test
   graceful restart, cancellation, cleanup and recovery. Then turn off the local
   worker and verify a new cloud job succeeds before claiming laptop independence.

Vercel may restart a failed Daemon, including after a fatal cleanup or quota
failure. Monitor safe failure codes and stop the Daemon from its dashboard if
cleanup/provider availability is uncertain; do not rely on systemd's exit-code
restart policy on this platform. Session lifetime bounds orphaned VM execution,
but provider metadata cleanup still requires inspection after an outage.

Daemons are in public beta. Hobby has CPU and provisioned-memory quotas, and
idle worker memory consumes quota; Sandbox has separate usage quotas. An always-on
deployment is not guaranteed to be free. Review [Daemon pricing](https://vercel.com/docs/daemons/limits)
and [Sandbox pricing](https://vercel.com/docs/sandbox/pricing) before enabling it.
