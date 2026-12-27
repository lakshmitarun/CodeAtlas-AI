# Finding code viewer

Open **Findings** and select a finding. Its card loads a read-only source window, highlights the reported lines and shows the meaning, file location and review steps. Use **Show more surrounding code** to expand context, **Copy reference** to copy the file/line and commit, or the existing GitHub link for the complete pinned file. A reported security pattern is a review prompt, not a confirmed vulnerability.

No new migration, analyzer scan, API provider or environment variable is required. Existing findings can use the viewer as long as the public repository and pinned commit remain accessible. Source request failures display an explanation and retry control. GitHub rate limits remain separate from the application's optional local import quota bypass.

## Source access

`GET /api/findings/[id]/source?context=15` requires a verified, non-anonymous session. The endpoint derives the snapshot, project, file and line range from the saved finding; it does not accept an arbitrary path or URL. Snapshot/file queries retain RLS and the project query independently checks the authenticated owner. Inaccessible findings and related objects return the same 404. Incomplete snapshots cannot be viewed.

The server rechecks repository public visibility, canonical owner/name and GitHub repository ID. It requests only the inventoried path at the snapshot's immutable commit, through the fixed GitHub API host with redirects disabled. It ignores GitHub download URLs. File requests deliberately omit the server token, so a visibility change cannot use token privileges to retrieve newly private source.

The [GitHub Contents API](https://docs.github.com/en/rest/repos/contents#get-repository-content) returns a base64 file payload. The viewer bounds the streamed JSON to 512 KiB and decoded source to the worker's 256 KiB file limit. It validates the file type/path, base64, byte count, UTF-8 and absence of binary NULs. After the same UTF-8 decoding as the worker (including BOM handling), its SHA-256 hash, decoded size and line count must match the stored analysis inventory. Mismatches return no code.

Only the bounded source window is returned: context is 1–60 lines on each side, with at most 200 lines overall. Large finding spans get an explicit clipping notice. Source is returned in private/no-store JSON, rendered only as React text, and never evaluated, rendered as repository HTML or stored in database results. Raw source and upstream diagnostics are not logged or sent to an AI provider.

## Validation

Tests cover cross-account/anonymous denial, missing and incomplete snapshots, file-to-snapshot binding, hostile paths and redirect targets, private/replaced repositories, size caps, invalid encoding, binary input, UTF-8 BOMs, hash mismatches, GitHub rate limits and exact line-window bounds. Browser verification used the owner's existing finding at `app/page.tsx:83–97`, including a 320px responsive viewport and expanding from lines 68–112 to lines 53–127.
