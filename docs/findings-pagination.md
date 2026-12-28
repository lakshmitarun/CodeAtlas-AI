# Global findings pagination

The repository Findings view queries all stored findings in the selected snapshot.
It no longer downloads the first 100 findings and filters only that subset.
The project page reads an unfiltered count with a HEAD request; each findings
request returns at most 50 records and exact matching/unfiltered counts.

## Browse and filter

- Search file paths, rule IDs, messages and categories using literal,
  case-insensitive substring matching. Percent signs, underscores and SQL-like
  punctuation are ordinary search data, not wildcards or query expressions.
- Combine severity and confidence filters. Apply filters resets to page one.
- Sort by highest severity, file/line, or rule/file. All orders end with path,
  source line and unique finding ID, so ties do not skip or duplicate rows.
- First, Previous, Next and Last links preserve the snapshot and filters. Query
  parameters support shared links and browser Back/Forward. Reset clears drafts
  even when the current URL already represents the default filters.
- Counts distinguish zero findings, zero matching findings, and a requested page
  beyond the matching results. Loading and errors are never shown as a zero count.
- Each record includes its owned file ID, so the exact pinned code-viewer link
  does not depend on the architecture graph finishing its load. Existing source
  windows and guidance remain lazy and unchanged.

The supported analyzer caps publication at 5,000 findings. Pagination covers all
100 possible pages within that existing bound. A malformed larger result set
fails explicitly instead of being silently truncated.

## Contract and rollout

Apply `supabase/migrations/202612280015_findings_pagination.sql` after 001–014.
The migration adds only a stable, read-only `SECURITY INVOKER` RPC. Snapshot,
project, file and finding RLS remain in force. Only authenticated users can call
it, with an additional verified owner check and anonymous-account rejection.
It neither updates analysis data nor changes quotas or analyzer versions.
No worker restart, new analysis, API key or environment variable is required.

Migration 015 is applied in the development project. The browser verified search
and severity submission, a snapshot-pinned filter URL, Back/Forward restoration,
Reset for applied filters and unapplied drafts, and correct zero-result paging.
The current portfolio snapshot has zero findings; larger positive result sets
were tested in local PostgreSQL fixtures rather than added to user data.

`GET /api/snapshots/:id/findings` accepts optional query parameters:

| Parameter | Values |
| --- | --- |
| q | Literal search, up to 200 characters |
| severity | all, critical, high, medium, low, info |
| confidence | all, high, medium, low |
| sort | severity, file, rule |
| page | Integer 1–100 |

The API verifies the user before calling the RPC. Both layers validate inputs.
Results use private/no-store caching and omit raw database error details. The
client also verifies the returned snapshot, commit, page and echoed filters;
aborted requests cannot replace a newer query's results. Deleted snapshots
return unavailable instead of switching silently to another result.

## Verification

533 tests passed with six opt-in tests skipped. PostgreSQL-engine tests exercise
137 tied findings across multiple pages, global search beyond 100, combined
filters, literal punctuation, tenant isolation, read-only permissions and the
last page at 5,000 findings. API tests cover malformed/duplicate filters, bounded
pages, validated response identities, private caching and sanitized errors. UI
checks cover preserved URL filters, distinct empty states and exact file links.
ESLint and the production build passed. No user findings were created, changed
or deleted for tests.
