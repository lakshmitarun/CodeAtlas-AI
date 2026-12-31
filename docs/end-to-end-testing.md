# Browser journey validation

This pass combines manual browser checks against the development app and hosted
development database with automated regression tests. It is not a fully automated
browser suite and does not establish production readiness.

## Fixed in this pass

- Sign-in no longer applies the 12-character new-password policy to existing
  passwords. Auth still verifies the supplied password; signup and password reset
  retain their stronger new-password requirement. Email whitespace is normalized.
- Cancelled and failed repository cards offer a direct retry action.
- Active dashboard jobs poll their authenticated status endpoint, refresh when
  progress changes, and stop after completion or unmount. Requests do not overlap;
  hidden tabs defer polling and temporary errors back off with manual recovery.
- Prior completed results stay accessible while a newer scan is unfinished or
  unsuccessful. Explicit snapshot links remain pinned to their original scan.
- Failed/cancelled project pages explain their state and offer retry instead of
  presenting every unfinished result as pending work.
- The deletion confirmation is centered and focuses the keep action after opening.
- Unavailable/deleted links have routes back to the repository dashboard and home.

## Observed in the browser

| Journey | Result |
| --- | --- |
| Anonymous dashboard access | Redirected to login without exposing workspace data. |
| Existing signed-in workspace | Original repositories remained accessible. |
| Invalid import input | Safe validation message; input retained and submit recovered. |
| Public repository import | Imported a separate `gothinkster/node-express-realworld-example-app` project at commit `30b68e1`. |
| Queued cancellation | Cancelled cleanly with the worker stopped. |
| Direct retry and analysis | Retry queued successfully; the development worker published 45 analyzed files. |
| Automatic completion updates | Card changed to Analyzed and exposed results without manually refreshing. |
| Overview | Opened the completed snapshot and displayed source-linked backend evidence. |
| Architecture | Opened folder graph; view-right panned it and Fit map restored the view. |
| File explorer | Search narrowed to article.controller.ts; selecting it loaded verified source; line jump selected line 35 and updated the pinned URL. |
| MongoDB flow navigation | Portfolio route showed 11 operations and 6 source-connected calls; database step explained insertOne and opened verified lines 119–129. |
| Findings with no matches | Current C4GT snapshot correctly showed zero findings without claiming the code was safe. |
| Snapshot protection | Newest completed scan could not be selected for individual cleanup. |
| Deletion safeguards | Incorrect typed name kept deletion disabled; Escape dismissed without removing data; exact name enabled final action. |
| Repository deletion | Owner manually deleted the disposable project; dashboard returned to the original two repositories. |
| Removed snapshot link | Former results link displayed not-found instead of returning retained results. |

The current RealWorld default branch uses Prisma. This scan identified its declared
library but detected no supported database operations. MongoDB flow navigation was
therefore checked against the existing portfolio, not misrepresented as validated
Prisma detection.

## Automated regression coverage

`tests/auth.test.ts` checks existing-password login policy, stronger signup,
confirmation origin, mismatches and safe provider error handling.
`tests/job-watch.test.ts` covers polling, terminal states, stale responses, abort,
visibility, malformed/cross-job responses and recovery.
`tests/dashboard-journeys.test.ts` covers retry and access to prior completed results.
`tests/project-results-journeys.test.ts` covers fallback results, explicit snapshot
pinning, ownership-scoped queries and safe errors. Existing management/database,
source access and findings pagination tests remain part of the full suite.

## Remaining live checks

- Real signup, email confirmation, successful fresh login, reset-email delivery and
  successful password change need an owner-controlled test mailbox/account. These
  are not proved by mocked Auth tests or an already signed-in browser session.
- The follow-up below covers findings navigation, multiple pages and old-snapshot
  cleanup in an isolated browser fixture. Repeating these against a hosted test
  account remains useful for validating the Supabase HTTP integration.
- Mobile and keyboard checks are recorded in the follow-up linked below; physical
  devices and screen readers remain unverified.
- Docker process isolation remains unverified in this environment; the worker used
  development process mode, which is not an operating-system sandbox.

No new database migration or environment variable is needed for these journey fixes.

Final verification: 692 tests passed, 8 optional live tests skipped; ESLint,
TypeScript and the production build passed.

## Follow-up: findings and old-snapshot browser journeys

The retained hosted scans did not provide a multi-page findings set. A separate
loopback-only fixture now imports the actual application components and runs the
actual pagination and cleanup SQL in PGlite. Its synthetic source produces 137
findings with the real parser; it does not add fabricated results to Supabase.
See [fixture setup and checklist](../tests/browser-fixture/README.md).

Browser checks passed for page ranges 1–50, 51–100 and 101–137; searching for the
137th file from page three; combined severity/search yielding no matches; Reset;
out-of-range page recovery; finding expansion and fix guidance; inline reported
line 3; full-file navigation to that same snapshot/line; and browser Back retaining
the findings page and snapshot.

Two user-journey issues were fixed: enabled pagination links lacked the button
appearance of disabled controls, and navigating pages retained the bottom-of-page
position, skipping the first findings. Pagination links now use button styling;
verified result sets receive keyboard focus and scroll to their beginning,
including First and Reset recovery.

With explicit approval, the browser deleted only the fixture's old v13 snapshot.
The count changed from two scans to one, the newest v14 scan stayed protected and
its 137 findings remained readable. The deleted scan's API returned NOT_FOUND and
its browser link showed the recovery page. A first attempt exercised the recoverable
error dialog due to a fixture-only loopback-origin mismatch; the adapter was fixed
and the same approved deletion succeeded on retry. No hosted snapshots were deleted.

This follow-up is manual browser validation with a repeatable isolated fixture,
not a fully automated browser suite or proof of hosted email/auth integrations.

## Follow-up: mobile and keyboard

Phone layout, focus visibility, skip navigation, graph keyboard selection,
finding expansion, code-reader forms and non-destructive dialog navigation were
tested and improved. See [mobile and keyboard validation](mobile-keyboard-testing.md)
for exact viewport sizes, fixes, browser evidence and remaining device limits.
