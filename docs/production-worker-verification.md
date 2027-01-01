# Production worker verification

For the newly implemented Vercel Daemon/Sandbox backend, use the separate
[hosted worker runbook](vercel-worker.md). Its cloud release gate is still blocked
on project authentication. The Docker/systemd checks below describe the dedicated
Linux-host backend; they do not certify Vercel's microVM behavior.

The Docker isolation and independent PostgreSQL connection gates have now passed
locally on Docker Desktop's Linux engine with cgroup v2. The production preflight
also passed against the configured restricted database login with zero jobs
claimed. The final parser image vulnerability scan also passed locally. Target-host
isolation, supervision and load testing remain required before public deployment.

## Run the release checks

After Docker Desktop is installed and running in **Linux containers** mode:

```powershell
npm run worker:build-sandbox
npm run worker:scan-image
npm run worker:verify-docker
```

The verification writes `coverage/docker-isolation.json` and exits nonzero if
Docker is unavailable, any assertion fails, cancellation cannot be observed, or
cleanup is uncertain. A blocked run is not a pass. Keep the report for the exact
image ID being deployed. Rebuild and rerun after parser, runtime or image changes.

When the Docker checks pass, change the existing setting in `.env.worker` to
`WORKER_SANDBOX=docker`. Keep the existing restricted database URL and optional
GitHub token. No new API keys, SQL migration or application rescan are needed.
Then run:

```powershell
npm run worker:preflight
npm run worker
```

The preflight enforces production configuration, validates Docker startup, and
checks the restricted database login/TLS without claiming a job. An explicit
development process override cannot enable process mode when `NODE_ENV` is
`production`. Do not treat an idle development worker as a production release.

## What Docker verification checks

Only trusted, bounded probe programs are run. Downloaded repository text is
always parsed as data; repository install scripts, modules and configuration
are never executed.

- A Linux Docker engine and the expected image label, non-root user and timeout
  entrypoint; subsequent jobs use the inspected immutable image ID.
- UID 10001, empty effective capabilities, no-new-privileges and seccomp filtering.
- No external network interface or usable external route, no Docker socket,
  no host file mounts and no worker/GitHub/canary credentials in the parser.
- A read-only root filesystem and a writable 16 MiB temporary filesystem with
  noexec, nosuid and nodev; oversized temporary writes fail.
- Real cgroup v2 CPU/memory/PID settings, PID exhaustion within the container,
  and an OOM-terminated memory probe at the 512 MiB container boundary.
- A stuck process terminated by the trusted timeout command. Production uses
  a 130-second container watchdog independent of the 120-second worker deadline;
  the probe uses the same mechanism with a two-second limit.
- Hostile source treated as data, and cancellation removing its named container.

The runtime image includes the trusted parser and TypeScript, not the web app,
worker credentials or the full development dependency tree. Install scripts are
disabled while building dependencies. Startup fails closed if image validation
or a real parser smoke test fails. Docker runtime errors and parser stderr are
not copied into user-visible logs.

Containers share the host kernel. Use a patched, dedicated Linux host with
cgroup v2 and a reviewed rootless Docker configuration. Docker daemon access is
a trusted operational capability; never expose it to repository code or mount
the socket into the parser. Review/pin the base image digest and scan the final
image, including OS and TypeScript dependencies, before production deployment.

The policy follows [Docker runtime resource/security controls](https://docs.docker.com/reference/cli/docker/container/run/).
It does not claim protection from every kernel/runtime vulnerability.

## Reliability behavior

- Startup/idle database transport failures retry with exponential backoff capped
  at 30 seconds plus jitter. Credential, privilege, schema and malformed-claim
  failures stop rather than looping indefinitely. One-shot mode remains bounded.
- Jobs retain the existing leased queue, heartbeat, attempt cap, delayed retries,
  stale-token fencing and atomic result publication.
- Shutdown relinquishes a claim returned during shutdown instead of starting a
  download. Expired deadlines are rejected before work starts. Cancellation,
  timeout and lost heartbeat abort the parser and prevent publication.
- Heartbeats stop before atomic publication. Only an explicit `true` publication
  result is logged as success. Late lease loss or cancellation cannot produce a
  success log. A transport failure during publication leaves completion
  unconfirmed; lease fencing and recovery handle that case.
- A parser container that cannot be confirmed removed stops the worker. Do not
  restart blindly during a Docker outage. Inspect the named parser containers;
  the container watchdog bounds their lifetime even after the worker dies.
  Cleanup uncertainty exits with code 78; the service template prevents an
  automatic restart for that code so an operator can investigate.
- Source input is validated and streamed one file at a time. JSON-escaping
  expansion and output sizes are bounded before results can be accepted.
- Database login checks reject direct/elevated inherited administrative powers
  and ownership of application schemas, relations or functions. The dedicated
  login may belong only to its intended `codeatlas_worker` role, so additional
  predefined server-file/program/data privileges are rejected too. Hosted TLS
  certificate/hostname verification and restricted lifecycle functions remain
  required.

## Independent PostgreSQL connections

CI now provisions a disposable PostgreSQL 16 service and runs:

```sh
npm run worker:verify-postgres
```

This command requires `CI=true`, a loopback-only `WORKER_CI_DATABASE_URL`, the
exact database name `codeatlas_worker_ci`, and an empty database without the
application roles. Those are CI-only fixture settings, not `.env.worker` slots.
The command never connects to Supabase and must never receive application
credentials. It does not delete/reset existing databases or roles.

The gate applies all migrations, connects with a real restricted login, races
independent claimers while row locks remain open, verifies SKIP LOCKED behavior,
reclaims an expired lease, fences stale publication, checks rollback of invalid
results, and confirms cross-connection owner cancellation. It writes
`coverage/postgres-worker.json`. This remains separate from PGlite unit tests.

## Supervision and monitoring

`ops/codeatlas-worker.service` is a reviewable systemd example, not an installed
service. Adjust executable/install paths, service identity and rootless Docker
socket for the target host. Put production settings in a service-account-readable
`/etc/codeatlas/worker.env`, not in the image or repository. The template uses a
protected Docker config directory, process memory limit, startup preflight,
SIGTERM shutdown, a 45-second stop allowance and bounded restart bursts.

For rootless Docker, set `DOCKER_HOST` to that service account's existing socket
and arrange the daemon's lifecycle separately. Do not add broad daemon access as
a workaround for a failed preflight. No service, account or OS security setting
is installed or modified by this increment.

Alert on repeated `worker_database_retry`, `SANDBOX_CLEANUP_FAILED`, worker
restarts, aged queued jobs and expired running leases. Process liveness alone
does not prove database reachability. Safe logs contain event codes, job IDs,
counts and durations; not source, connection strings, tokens or raw provider
errors. Allocate headroom for the parent worker and bounded orphan containers,
and benchmark the largest supported repository on the actual deployment host.

## Release status

Local verification completed with **844 passing tests** and nine opt-in cases
skipped in the normal suite. This includes real permission-restricted parser
processes, PostgreSQL-engine role/catalog and queue tests, and fault-injection
tests for Docker startup, abort, output limits and cleanup. Those command-mocked
Docker tests are not substitutes for kernel/container execution. Lint,
TypeScript and the production build passed; no production dependency advisories
were reported. The build used a process-only HTTPS APP_URL and did not edit
environment files.

Require all three CI jobs (`checks`, `docker-isolation`, `postgres-worker`) in
branch protection before merging a production release. The workflow jobs and
artifact uploads are prepared; they have not been run remotely by this task.
No deployment, push or public release was performed.

The local Docker report is `coverage/docker-isolation.json` (six passed checks);
the local PostgreSQL report is `coverage/postgres-worker.json` (five passed
checks). The tested parser image ID is
`sha256:a3fb558d862e51f8c7877e6a3b88e29ba13d1d49d2f6e1d4811e3c31784e766b`.
Both reports record successful execution rather than mocked command assertions.
The disposable PostgreSQL containers and parser probes were removed afterward.
The production preflight used a process-only Docker setting; environment files
were unchanged and no analysis job was claimed.

Verification found and corrected an accidental `ch~` prefix before the opening
SQL comment in migration 020. The PostgreSQL verifier now reports a safe stage
and SQLSTATE/assertion code on failure without printing connection details.
All migrations then applied successfully to the fresh fixture database.

The final image scan now reports zero known vulnerabilities across 27 Alpine
packages and TypeScript. Unused package managers were removed; the runtime uses
a pinned Alpine Node image with available OS security patches. Both isolation
and restricted-login preflight passed again for this exact image. See the
[scan scope, remediation and repeatable gate](parser-image-security.md).

Remaining gates: rerun isolation checks on the actual deployment host and
complete the target-host supervision/load smoke test. Refresh vulnerability
advisories and scan the exact release image again before deployment.
