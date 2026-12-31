# Visual API and database journeys

The API & database screen now presents each traced connection as selectable,
numbered steps: route → handler/middleware → recorded helpers → database call.
Selecting a step shows a short explanation and its snapshot-pinned source links.
Previous/Next controls also move through the steps; native buttons support
keyboard access, the current step is marked, and the counter announces changes.
The layout shows steps beside the explanation on desktop and stacks at narrow
widths. Operation summaries include source ranges to distinguish repeated calls.

Adjacent call-site and function-definition records are paired into one helper
step, retaining both exact ranges. Multiple helpers stay in recorded order.
Direct handler calls have three steps and explain that no separate helper was
traced. The UI does not infer business logic from a function name or assume that
conditions, errors or runtime behavior allow the database call to execute.

Each route's database calls are collapsible; the first traced call opens by
default. A single or overview-focused route opens automatically. The database
operations view links back to source-connected routes and expands the selected
operation there. Show all routes clears local focus. Import-only candidates do
not receive a traced journey or reverse source-connected route link. Unlinked
operations explain that a script or unsupported pattern may be involved.

Older snapshots without call-path evidence show an unavailable-path message and
retain the original database source link. Inconsistent endpoint evidence does
not produce a visual path. Unconfirmed router addresses remain labelled as
possible URL fragments. Existing full-source/evidence disclosures remain
available alongside the simplified view.

## Validation and availability

This is a presentation update: no migration, environment changes, new provider
or rescan is required for snapshots that already include traces.

611 tests passed, with six opt-in tests skipped; lint, TypeScript and production
build passed. Fourteen new tests cover ordered multiple helpers, paired exact
call/definition ranges, direct writes with returning rows, candidate isolation,
missing/inconsistent trace fallback, mount evidence, unmatched call records,
accessible panel markup and escaped names. Existing explorer tests verify pinned
file-viewer links and the GitHub alternative.

Live browser verification used the portfolio snapshot
`66b88986-4e14-4fd6-89ef-b04bdc90a9ae`:

- Direct insert: selectable route/handler/database steps and bounded Previous/Next.
- Database source opened `app/api/contact/route.ts:119–129` in the hash-verified viewer.
- Helper: `consumeContactLimit` pairs call `app/api/contact/route.ts:111` with
  definition `lib/contact-store.ts:54–99`; operation source is lines 70–75.
- Database-to-route navigation expands that exact operation and clears the search;
  Show all routes resets local focus.
- Script operations show the absence of a traced API route.
- A 320-pixel responsive viewport keeps steps, names and source links within the
  stacked layout. The normal browser size and closed developer tools were restored.

No repository code was executed and no stored analysis result was changed.
