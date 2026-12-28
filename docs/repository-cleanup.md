# Repository deletion and snapshot cleanup

The dashboard and every repository sidebar link to **Manage snapshots**. This
page works for completed, failed, active and empty repositories. It lists 50
snapshots per page, including commit, analyzer version, status and creation time.
Completed snapshots can be opened by their pinned ID.

## User actions

- Select individual removable snapshots or all removable snapshots on the page.
  A confirmation lists the exact scans and requires the full `owner/repository`
  name before enabling permanent deletion. Each removed snapshot frees one slot.
- The newest completed snapshot is kept. Active snapshots cannot be cleaned up;
  cancel their jobs on the dashboard, wait for a terminal status and refresh.
- Deleting a repository requires a separate full-name confirmation. It removes
  all its CodeAtlas snapshots, results, related suggestions and chat records.
  Active analysis capabilities are revoked before records are removed. A worker
  may need its next heartbeat to stop processing, but cannot publish late results.
- The GitHub repository is unchanged. Removed result links return unavailable;
  there is no undo. Reimport is allowed but creates new IDs and results.
- Cleanup does not reset hourly import budgets, retry limits on retained scans,
  queue caps or analysis resource limits. Existing snapshot allowances remain.

## Database and HTTP contract

Apply `supabase/migrations/202612280014_repository_cleanup.sql` after 001–013.
There is no analyzer-version bump, worker restart or new credential requirement.
The migration creates only owner-scoped RPCs and their grants; applying it does
not delete any existing user data or change the importer.

Migration 014 is applied in the development project. The live history and all
three confirmation paths (single snapshot, bulk cleanup, repository deletion)
were verified. The portfolio still has seven snapshots; selection includes six
older scans while the newest completed result remains disabled. Exact-name
confirmation enabled the action as expected, then cancellation preserved all
data. Escape also dismissed the repository dialog. No hosted deletion was run.

`GET /api/projects/:id/snapshots?offset=0` returns a validated private history page
through `project_snapshot_history`. Offset is a nonnegative multiple of 50.
No worker lease tokens or arbitrary snapshot coverage data are returned.

`DELETE /api/projects/:id/snapshots` accepts strict JSON:
`{"confirmation":"owner/repository","snapshotIds":["snapshot-uuid"]}`.
Selections must contain 1–50 distinct existing IDs belonging to that project.
`delete_project_snapshots` rechecks activity and newest-completed protection at
mutation time. A mixed, stale, active or protected selection fails atomically.

`DELETE /api/projects/:id` accepts strict JSON:
`{"confirmation":"owner/repository"}` and calls `delete_repository_project`.
Project deletion fences queued/running jobs then relies on existing cascade
foreign keys for all descendants. An old heartbeat or publication fails with
`LEASE_LOST`; job completion cannot recreate missing records.

Every endpoint verifies a non-anonymous user. Mutations enforce same-origin
browser requests, bounded streamed JSON and explicit confirmation. The RPCs
independently verify `auth.uid()` and ownership. Web roles receive no direct
DELETE privileges; anonymous and worker roles cannot execute management RPCs.
Private failures are mapped to fixed error codes.

Both mutation RPCs take the existing owner import advisory lock, then the
project row, then its jobs in ID order. Worker operations take job locks before
writing snapshot results. This serializes quota changes/imports and fences
publication before deletion. Read history can become stale; mutation-time checks
remain authoritative. Real multi-connection hosted contention is a release
check, separate from the PostgreSQL-engine lifecycle tests.

## Verification

PGlite executes the actual migrations and checks tenant isolation, confirmation,
atomic mixed selections, active jobs, newest-result protection, cascades, real
snapshot-slot recovery, preserved import budgets, reimport, pagination and late
worker fencing. API tests cover authentication, cross-origin requests, bounded
input, response validation and sanitized errors. UI checks cover accessible
confirmation copy, disabled initial submit and management access for failed
projects. No existing hosted repositories or snapshots are removed by tests.

500 tests passed (six opt-in tests skipped). ESLint and the production build
passed. The PostgreSQL tests actually remove disposable local fixtures, verify
cascades and reopen a snapshot quota slot; browser checks stop at confirmation.
