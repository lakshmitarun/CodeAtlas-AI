# File explorer

Use **Hide code** to browse files across the full available width. File selections
keep the reader closed until **Show code** is chosen. The URL's `code=hide`
parameter preserves this choice on reload and browser Back/Forward. Hiding the
reader unmounts both source and related findings panels and cancels their pending
requests. Existing file links still open the split reader by default.

Open **Files** and select an inventory file. The reader fetches the exact stored
commit and verifies the decoded UTF-8 content hash, byte size and line count using
the existing pinned-source loader. It rechecks that the GitHub repository is
public and retains its canonical identity. File content is never executed or
rendered as HTML, and is not stored in the database or browser persistent storage.

The complete supported file (up to the existing 256 KiB analysis limit) is fetched
once per selection. The viewer renders at most 200 lines, with previous/next
pages, line/range navigation, case-insensitive literal text search and copyable
links. An invalid range is explicitly reported. Code appears as escaped text;
there is no editable buffer or automatic fix application.

The related panel fetches findings for this file and snapshot in stable 50-row
pages, separately from GitHub source access. Findings include their normal review
guidance and a jump action that highlights the reported range in the file. A
failure to retrieve findings is not presented as zero findings. Import and
imported-by lists use the complete stored graph, retain exact evidence lines,
and open connected files or import locations in the reader. Known database
operation locations are also available as line jumps. Import relationships do
not prove runtime execution.

File URLs contain project, snapshot and inventory file IDs, plus optional line
and end parameters. Explicit snapshot requests are constrained to the owned
project; old links stay on that snapshot when a later scan finishes. Browser
Back/Forward uses Next's documented native History API integration. Repository
tabs, the sidebar, finding links and architecture inspector preserve the snapshot.

## API and access

- `GET /api/files/:id/source` authorizes the user, resolves the inventory file to
  its snapshot and owned project, requires completed analysis and uses only stored
  repository/path/hash metadata for the GitHub request. Query parameters cannot
  choose another path, commit or repository. Responses are private and no-store.
- `GET /api/files/:id/findings?offset=0` applies the same ownership/completion
  checks, filters on both file and snapshot, and returns 50 findings with an exact
  total and further-page indicator. Offsets are bounded multiples of 50.

Neither API uses a service-role credential. Existing snapshot RLS applies.
Visibility changes, missing source, hash mismatches, timeouts and rate limits fail
closed with safe retry guidance. Related findings/connections remain available
when source retrieval fails. Hidden/environment files and unsupported formats
stay excluded by the existing loader, even if invalid inventory is supplied.

No migration, analysis rerun or extra environment variables are required for this
feature. It works with existing completed snapshots.

Validation includes API ownership and snapshot binding, safe provider failures,
findings beyond the first response page, source text escaping, last-line and
200-line window boundaries, literal search, bidirectional import evidence and
live browser file/line/history navigation. The full suite passed 310 tests with
four opt-in live tests skipped; lint, typecheck and production build passed.
