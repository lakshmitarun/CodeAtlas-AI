# Repository and CI secret scanning

This protects CodeAtlas's own Git repository before release. It is separate from
source-viewer redaction and from analysis of repositories imported by users.
Nothing in this implementation deploys, pushes, rewrites history or changes live
credentials.

## Run locally

Use Node 24, Git and the system `tar` command (available on current Windows,
Ubuntu and macOS). Docker, a provider account and API keys are not required.

```sh
npm run secrets:install
npm run secrets:test
npm run secrets:scan
```

The install command downloads official Gitleaks **8.30.1** for the current
supported Windows x64, Linux x64/arm64 or macOS x64/arm64 platform. SHA-256 digests
are pinned in `scripts/secrets/runtime.mjs`. Downloads and extraction are bounded.
Every scan rechecks the cached archive against its pinned digest and extracts
only the scanner executable into a private temporary directory. Scans use the
local executable; repository contents are not uploaded. The install command is
the only command that needs internet access. Failed downloads or integrity checks
fail closed. Cache and output are under ignored `coverage/`.

## What is scanned

- Full, non-shallow file-content history reachable from all locally available Git
  refs, including removed files and merge diffs. External diff/textconv helpers
  are disabled. Unfetched remote branches, dangling objects, reflogs and commit
  messages are outside this scope.
- Tracked working-tree files, including staged or force-tracked environment files,
  plus non-ignored untracked files. Deleted current files remain covered in history.
- Gitleaks built-in rules, plus database credential URI and Groq token rules in
  `.gitleaks.toml`. Generic passwords/API keys use the built-in pattern/entropy
  rules; arbitrary weak, indirect, split or encoded secrets are not guaranteed to
  match. The scanner's built-in media/dependency-lock/config exclusions remain.

Ignored local `.env.local`, `.env.worker`, dependencies and generated files are
not traversed for working-tree scanning. If such a file was committed, its
reachable Git history is still scanned subject to the scanner's rule filters.
Symlinks, linked parent directories and submodule entries fail the check instead
of following them into private files or claiming complete coverage. File count,
working-copy byte size, report size and execution time are bounded; exceeding a
limit yields an incomplete result. Submodule owners must arrange separate scans.

## Output safety

The wrapper always uses `--redact=100`, suppresses scanner stdout/stderr and
replaces child exceptions with fixed error codes. It passes a minimal environment
without database/provider credentials or inherited scanner configuration. Git
hooks, filesystem monitors, external diffs and text conversion are disabled.
Inline `gitleaks:allow` comments are ignored. A root `.gitleaksignore` file makes
the scan fail as incomplete: Gitleaks reads that file even when an alternate
ignore path is supplied, so the wrapper refuses it rather than allowing hidden
fingerprint exemptions. Use reviewed rule/path/value policy exceptions instead.

Raw scanner reports exist only inside a private temporary directory and are
removed in `finally`, including on failures. They are never uploaded as artifacts.
Only validated, allowlisted report fields reach the console or
`coverage/secret-scan.json`: scope, rule ID, relative file path, line range and
history commit ID. Source excerpts, matches, secret values, descriptions, authors,
emails, messages, tags and fingerprints are dropped. Control-character or unsafe
paths fail validation; recognizable credential-like filenames are hidden. File
locations themselves remain repository metadata, so keep this report private.

Exit codes: **0** means no candidates found in the stated scope, **1** means
findings require review, and **2** means the scan is incomplete or failed. A stale
successful report is overwritten before scanning starts. A zero finding count is
not proof that the repository contains no secrets.

## Fixture exceptions and review

The policy includes narrow **rule + exact path + known synthetic value** exceptions
for existing database unit fixtures and the disposable CI PostgreSQL service.
Tests and history are not broadly excluded. Private-key viewer tests assemble
synthetic PEM delimiters at runtime instead of storing apparent keys in source.
A real-scanner test verifies that a different credential in an exempted test file
still fails. Do not add a baseline, suppress an entire directory or exempt a real
credential merely to turn the job green.

For an unexpected finding, open the reported location privately. If it is real,
revoke/rotate it first, replace committed material with an environment reference
and review history cleanup separately. Removing a value from the newest file
alone does not remove it from history. This tool never rotates credentials or
rewrites Git history automatically.

## CI

The `secret-scan` job in `.github/workflows/ci.yml` runs on pushes and pull
requests. It checks out full history with persisted checkout credentials disabled,
installs the checksum-pinned scanner, runs its synthetic security tests and scans
the checkout/history. It needs no npm dependencies or live application secrets.
There is no deployment step. The workflow must be committed/pushed before GitHub
can run it. Add `secret-scan` as a required branch-protection check when preparing
the hosted release; repository branch protection is not changed locally.

Local scanner tests cover report minimization, error-output suppression, archive
integrity, environment isolation, deleted-history detection, staged ignored files,
inline ignore overrides and fingerprint-ignore rejection, narrow exception behavior, clean repositories,
bad config, shallow history and directory-link rejection. Actual hosted CI still
needs its first run after the owner chooses to push.

Sources: [official Gitleaks usage](https://github.com/gitleaks/gitleaks/blob/v8.30.1/README.md)
and [pinned release](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1).
