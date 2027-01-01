# GitHub CI and required secret scanning

Repository: `lakshmitarun/CodeAtlas-AI`. Default branch: `main`.

The previous published Foundation checks run passed at commit
`70761b600dda60ed347b20828711d363ce9c103b`, but it predates the new security and
worker checks. The current verification publishes the prepared code on the
separate `codex/ci-release-verification` branch. Nothing is merged into `main`
by this task.

## Deployment remains disabled

Both Vercel configuration files explicitly set `git.deploymentEnabled: false`.
The analysis daemon instance count stays zero. The Actions workflow builds and
tests locally on GitHub runners and contains no deployment step. Production
credentials in `.env.local`, `.env.worker` and `coverage/production-redis.env`
are ignored and excluded from the commit. CI uses synthetic public application
settings and disposable database credentials only.

When an actual deployment is later authorized, review and explicitly enable the
appropriate deployment path. A source push is not permission to deploy.

## Checks to verify

- `secret-scan`: pinned scanner integrity, synthetic scanner security tests,
  reachable history and tracked/non-ignored working tree scanning, value-free output.
- `checks`: lint, types, tests, production website build, isolated Redis atomic
  admission/expiry checks and production dependency audit.
- `docker-isolation`: actual offline parser policy and final parser image scan.
- `vercel-worker-package`: packaged Linux worker execution and worker image scan;
  it does not contact or start an actual Vercel daemon or Sandbox.
- `postgres-worker`: real PostgreSQL connections, migrations, restricted worker
  role, claims, fencing and transactional publication.

The required check is the stable `secret-scan` job from the GitHub Actions app.
The intended repository ruleset targets `main`, enforces that check with the
branch up to date and has no bypass actors. Read back the effective branch rules
after writing the requirement. Do not substitute an old successful run for the
current verification commit, and do not claim a local test is a GitHub run.

Hosted run URLs, exact commit and enforcement verification will be recorded after
the remote checks finish. No hosted production secrets are used for this task.
