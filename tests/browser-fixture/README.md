# Findings and snapshot browser fixture

Run from the repository root:

```powershell
npm run dev --prefix tests/browser-fixture
```

Open [the local fixture](http://127.0.0.1:3002/). This is a separate development
application, not a production route or an automated browser runner. Stop it with
Ctrl+C when finished. Restarting the process recreates both disposable snapshots.

The fixture imports the actual findings, source viewer, file explorer and snapshot
management components. The analyzer produces 137 raw-HTML findings from deliberately
unsafe synthetic TSX, which is parsed as data and never executed. An in-memory
PGlite database runs the real foundation, snapshot cleanup and global findings
pagination migrations under a simulated authenticated owner.

It does not load the main app's environment files, access Supabase, fetch GitHub
source, send email or create real users. Fixture source responses come from the
same in-memory strings analyzed during initialization; production source-download
and authentication boundaries remain covered by their separate tests. The fixture
HTTP adapter is not a replacement for testing GoTrue/PostgREST against Supabase.

Manual checks:

1. Browse findings: pages contain 1–50, 51–100 and 101–137. Next, Previous,
   First and Last preserve snapshot and filters. Each newly loaded result set
   starts at its count and first finding.
2. Expand a finding, read the explanation and fix guidance, and confirm reported
   line 3 appears in the inline reader. Open the full file; Back returns to the
   same findings URL and page.
3. Search for `case-137` from page three. The result is found globally and the page
   resets to one. Add severity `high` to get zero matches, then Reset filters.
4. Open a shareable `page=99` URL and use Go to first page.
5. Manage disposable snapshots: newest v14 is protected; Select removable chooses
   only old v13. Confirm its exact repository name and delete the old snapshot.
6. Verify one saved snapshot remains, newest findings still load, and the removed
   snapshot link is unavailable with a path back to the dashboard.

Because `next dev` normalizes its internal host, the fixture mutation adapter only
accepts the two fixed local origins on port 3002 and rejects cross-site requests.
It has no hosted credentials. The actual production API uses its existing
authenticated ownership and same-origin checks.

SQL resources are read from the launch working directory rather than dynamic
`new URL(..., import.meta.url)` expressions, avoiding a development bundle resource
resolution problem observed while preparing this harness.
