# Repository overview

Completed projects now open on **Overview**. It explains the project description,
interface/server/database structure, API areas, representative request paths and
data targets, with snapshot-pinned source links. Architecture, flows, findings
and files remain separate tabs.

## Evidence and wording

- Purpose is quoted from an analyzed `package.json` description and attributed
  to that package, rather than inferred from the repository name. Missing or
  unavailable descriptions are explicit; no business purpose is invented.
- Frontend evidence uses JSX/TSX files and, separately, frontend folder hints.
  File format and folder names suggest organization; they do not prove where a
  component renders or runs.
- Backend evidence uses stored API registrations, mount locations and handler
  definitions. Backend folder hints are labeled when registrations are absent.
- Database identity comes from detected operations. Package declarations are
  separate, including development dependencies; installing a driver is not
  reported as using that engine. Prisma's underlying engine stays unknown.
- API areas are grouped by literal mounted URL prefixes. They are source
  organization, not a claim of business behavior.
- Up to four representative mounted API-to-database examples are chosen across
  different API areas when possible. Only handler-body/resolved-call connections
  qualify; import-only candidates never become overview flows. These examples
  are not traffic measurements or proof of runtime branch execution.

Every sample includes its registered address, recorded handler/helper definitions
when available, and operation source lines. Choosing **Inspect this route** opens
only that route in API & database, with a **Show all routes** link. Unknown route
IDs do not silently broaden the filter. All links preserve the snapshot ID;
source links open the existing verified code viewer, with pinned GitHub links
also available. Manifest references open the whole source file, without claiming
an exact declaration line that the overview did not parse.

## Reading manifests

The overview uses the existing owner-authorized `/api/files/:id/source` endpoint.
It fetches up to four shallow analyzed manifests, omitting tests, fixtures,
examples, scripts and vendor directories, and shows when other manifests exist.
The existing source loader checks repository identity, pinned SHA, content hash,
byte count and line count. The overview independently checks response file ID,
snapshot ID, SHA, path and line count before parsing JSON as data. Package
scripts, configs, plugins, URLs and instructions are never executed or followed.
Project text is rendered as escaped React text, without HTML or Markdown parsing.

Requests are aborted on unmount/snapshot changes. A failed or unavailable manifest
does not hide stored structure/flows, nor become a zero count; partial results
and a retry action are shown. Descriptions/declarations remain in page memory.
GitHub availability/rate limits can affect these extra source reads. No AI
provider calls, new credentials, SQL migration or fresh scan is required.

Older snapshots without flow metadata explicitly report unavailable route and
database analysis; counts are not fabricated as zeros. The overview covers the
analyzed inventory only. It does not inspect README files that were excluded by
the existing archive filter, measure real traffic, connect browser requests to
API URLs, or infer deployment topology.

Tests cover provenance, older/empty scans, provider-vs-declaration distinctions,
bounded manifest selection, response identity mismatches, partial failures,
escaping, exact source ranges and snapshot-pinned route navigation.

Live verification on C4GT snapshot `c01f8485-2be2-4db3-aff7-cd2c1db36105`
displayed its backend package's learning/performance management description,
38 JSX/TSX files, 61 API routes and 343 database operations. The first example
showed `GET /api/admin/batches → getBatches → Batch.find`, with handler and
operation source ranges. **Inspect this route** opened only `route-15` in the
flow viewer and preserved that snapshot; **Show all routes** retained the same
snapshot URL. The full suite passed 379 tests (five opt-in tests skipped), and
lint/production build passed.
