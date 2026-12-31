# Mobile layout and keyboard validation

This pass used Chrome responsive emulation and native keyboard input. It is a
manual browser check, not a screen-reader audit or physical-device certification.

## Changes

- Phone repository navigation wraps into two columns, and repository tabs into
  three columns. All destinations are visible without horizontal navigation.
- Phone buttons and icon controls have a minimum 44-pixel height; import controls
  stack, search/status filters wrap, and code-reader forms fit narrow widths.
- Phone text fields and selects use 16-pixel text, including authentication forms.
  This also avoids the small-text trigger for input zoom on common mobile browsers;
  actual iOS behavior still needs physical-device verification.
- Keyboard focus has a clear outline, including inside clipped finding cards and
  code scroll regions. The main skip destination is focusable; navigation declares
  its current page.
- The architecture inspector follows the installed map library's iterable node
  and edge selection changes, including keyboard activation and Escape. Nodes and
  connections have descriptive labels. A skip link bypasses the graph to reach
  the inspector, and the reading guide explains keyboard controls.
- The phone map uses larger controls and a wrapping legend; its minimap is hidden
  to preserve canvas room. Pan, zoom and Fit map remain available.
- Long deletion dialogs initially focus their heading so the warning starts in
  view. Short dialogs focus Keep. Tab and Shift+Tab wrap inside the dialog, and
  dismissal explicitly returns focus to the recorded opener.

## Browser evidence

| Check | Observed result |
| --- | --- |
| 390 × 844 initial repository view | Checked responsive rendering before adjusting to a shorter phone screen. |
| 390 × 600 dashboard and repository map | Header, wrapped navigation, tabs and enlarged controls fit; all navigation destinations remain visible. |
| Skip to content → Enter → Tab | Skipped the navigation and reached the dashboard's New repository action. |
| Dashboard input focus | Originally lacked a clear ring; the shared focus rule restores one. |
| Graph Tab → Enter → Escape | Tab visibly focused a node, Enter opened its inspector, and Escape cleared it. Before the change, Escape did not update the inspector. |
| 320 × 600 filtered finding | Label and filters fit; Enter expanded the finding and loaded the exact reported source line. |
| Finding focus outline | Originally clipped to a thin edge; inset outline remains visible around the summary. |
| 320 × 600 code viewer | Line-jump input + Enter changed the URL to line 4; text search + Enter returned to matching line 3. Both retained visible focus. Code scrolled within its pane. |
| 320 × 600 cleanup dialog | Warning heading was visible on opening; Shift+Tab wrapped input to Keep, Tab wrapped Keep to input, Escape dismissed, and the opener regained visible focus. No deletion was performed. |
| 320 × 600 sign-in | Heading, email, password, visibility control and sign-in button fit the narrow form. No credentials were submitted. |
| 768 × 600 sign-in | Form rendered without visible clipping. |

The main authenticated workspace was used for the dashboard and architecture
checks. Findings, source forms and cleanup dialogs used the separate local fixture,
which imports actual application components and uses an in-memory database. No
Supabase data was changed. See the [fixture instructions](../tests/browser-fixture/README.md).

## Verification and remaining limits

Semantic regression tests check the focusable skip destination and active pinned
navigation. Selection tests use the installed `NodeChangeset` and `EdgeChangeset`
classes, ensuring keyboard changes do not rely on an obsolete array callback.
Browser verification covers the focus trap and focus restoration.

Final checks: 694 tests passed, 8 optional live tests skipped; ESLint, TypeScript,
the production build and whitespace validation passed. No SQL migration or new
environment variable is required.

Remaining checks: physical iOS/Android touch and virtual-keyboard behavior,
screen readers, full contrast measurement, and a broader tablet repository pass.
The shared browser received manual input near the end; additional tablet file-view
navigation was left under the owner's control rather than claimed as tested.
