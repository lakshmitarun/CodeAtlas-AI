# Parser image vulnerability verification

The final Linux/amd64 parser image was scanned locally on 2027-01-01 with pinned
Trivy and its advisory database updated 2026-12-31. The report covers 27 Alpine
OS packages and TypeScript 5.9.3. It reports **zero critical, high, medium, low or
unknown vulnerabilities**. No ignore list, unfixed filter or severity suppression
was used. This is an advisory match result, not a guarantee of security.

Verified image: `sha256:a3fb558d862e51f8c7877e6a3b88e29ba13d1d49d2f6e1d4811e3c31784e766b`.
The Docker isolation report records the same image ID and six passing checks.
Production preflight also passed with the restricted login and zero jobs claimed.
Lint, TypeScript checks and 106 targeted parser/sandbox regression tests passed.

## Fixes

- The previous Debian 12 image reported one critical and 34 high package/advisory
  matches, including unused npm dependencies. Debian 13 still had 53 high matches
  with no listed fixes, so it was not accepted as the final runtime.
- The final runtime uses the official Node 24 Alpine 3.25 image pinned by digest.
  It removes the unnecessary Debian components and all bundled npm, npx, Yarn,
  pnpm and Corepack tooling. Only the trusted parser and locked TypeScript are
  copied from the dependency build stage; no native Node addons are copied.
- `apk upgrade --no-cache` applies available security patches within Alpine 3.25.
  The scan initially identified BusyBox-related fixes; the final build upgraded
  BusyBox, busybox-binsh and ssl_client from 1.38.0-r9 to 1.38.0-r13, alongside
  available musl and apk-tools updates. See the [Alpine BusyBox advisory tracker](https://security.alpinelinux.org/srcpkg/busybox).
- GNU coreutils retains the existing `timeout --signal=KILL` watchdog interface.
  Non-root execution, no network, read-only root, resource limits, OOM behavior,
  watchdog termination and cancellation cleanup were exercised again after the
  runtime change. Alpine uses musl instead of glibc; future native dependencies
  or other deployment architectures require their own compatibility verification.

The installed Node binary is 24.24.0, an upstream [Node 24 security release](https://nodejs.org/en/blog/release/v24.24.0).
The package scan does not claim comprehensive analysis of the compiled Node
binary, its embedded libraries, parser logic or the host kernel. Continue
monitoring upstream Node releases and patch the host/Docker runtime separately.

## Repeatable gate

```sh
npm run worker:build-sandbox
npm run worker:scan-image
npm run worker:verify-docker
```

`worker:scan-image` requires Docker and downloads its digest-pinned scanner and
public advisories. The database download container can access only the advisory
cache. A separate scanner reads an exported local image archive with Docker
networking disabled, no Docker socket, a read-only root, read-only image/database
mounts and telemetry disabled. It uses [Trivy's offline scan options](https://trivy.dev/docs/v0.57/guide/advanced/air-gap/).
The archive is removed afterward. Advisory cache and reports stay under ignored
`coverage/`; no image, SBOM or source is uploaded to a scanning service.

The gate resolves the local image tag once to an immutable ID, requires OS and
TypeScript inventories, rejects advisory databases older than 48 hours and fails
on scanner/download errors, an end-of-life OS, or **any high/critical finding,
including unfixed findings**. It writes:

- `coverage/parser-image-scan.json`: status, exact image/scanner IDs, database
  timestamps and all severity counts. Check this status before using a report.
- `coverage/parser-image-vulnerabilities.json`: full package inventory and scan
  results. A previous report can remain if a later scan fails before producing one.

The CI `docker-isolation` job runs this gate and uploads these reports with the
isolation report. The gate was observed rejecting both the Debian candidate and
the unpatched Alpine image, then passing the patched final image. Remote CI has
not been run by this local task.

Rebuild, scan and rerun isolation after any parser/base/runtime change. Base
digests are explicit update points. To refresh repository security patches when
Docker has cached the upgrade layer, rebuild without cache:

```sh
docker build --no-cache -f worker/parser/Dockerfile -t codeatlas-parser:local .
npm run worker:scan-image
npm run worker:verify-docker
```

Promote the exact tested image digest; do not rebuild an untested image during
deployment. This scan covers the final parser image, not the dependency build
stage or a deployed worker host. Target-host isolation, supervision and load
checks remain required. No environment file, SQL migration or application
snapshot needs changing for this increment.
