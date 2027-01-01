> Current quota policy: migration 021 retires all local hourly/snapshot exceptions.
> Do not apply historical development overrides described below.
> See [production protection](production-abuse-protection.md).

# Analysis coverage (v10)

The Coverage tab describes the pinned scan without presenting unsupported code
as checked or missing links as proof that no database work occurs.

- Every included file links to the snapshot-pinned file viewer. Source files
  receive parsing and supported rules; configuration files are read as data.
- Excluded archive files retain an aggregate count. Individual excluded paths
  and reasons were not captured; the UI explains the archive selection policy.
- Unresolved local/alias imports and computed import paths record source ranges
  and a fixed reason. External package and asset imports remain separate.
- Calls on recognized database bindings record fixed gap reasons for unresolved
  targets, unsupported model methods, Supabase RPCs and Prisma raw queries.
  This does not discover every unsupported driver, injected client or runtime call.
- Routes without source-connected operations and operations without established
  handler paths are derived from stored flow evidence. Import reachability does
  not count as an established call. Background/script work may remain unlinked.

Each diagnostic sample is capped at 500 locations, with complete counters retained
and truncation disclosed. Lists support search and 20-row pagination. No import
operands, query strings, database credentials or input values are copied into gap
diagnostics. Source paths and line ranges are validated in the worker result and
again by the owner-checked graph loader. Snapshot RLS is unchanged.

Older snapshots still show their complete included-file inventory and derived
connection gaps. Missing diagnostic metadata is labeled unavailable, with a
request for updated analysis; it is never represented as a zero-gap result.

## Rollout

After migrations 001–011, apply only
`supabase/migrations/202612270012_analysis_coverage.sql`, restart the worker and
run updated analysis. Migration 012 requests `js-ts-v10` while preserving existing
quotas (including the optional allowlisted 20-snapshot allowance), grants and old
results. It is idempotent and rejects an unexpected importer version. Fresh
development setup now uses the retired local snapshot override after 013
to retain the latest v11 MongoDB analyzer.
No new API keys or environment variables are needed.

Migration 012 is applied in the development project and both existing repositories
have completed V10 scans. C4GT shows 89 source files, two configuration files,
14 excluded files and 282 distinct operations with established API handler paths.
The portfolio shows 37 source files, two configuration files, 37 exclusions and
two unresolved imports at `next-env.d.ts:3–4`. Those imports target generated
`.next` files outside the archive policy. Exact source navigation was verified
in the browser. All old snapshots remain intact.

## Verification

454 tests passed (five opt-in tests skipped), with focused coverage for exact
locations, privacy, bounded samples, forged evidence, restricted parser execution,
legacy UI and owner-only publication. The updated publication test passed
separately. Both opt-in pinned GitHub regressions passed: C4GT retained 61 routes,
343 operations and 339 source-connected links; the portfolio retained escaped
JSON-LD recognition. ESLint and the production build passed. A cached CSS worker
loopback error from the restricted build was resolved by preserving the failed
generated cache under another name and rebuilding with local networking.
