> Current quota policy: migration 021 retires all local hourly/snapshot exceptions.
> Do not apply historical development overrides described below.
> See [production protection](production-abuse-protection.md).

# Findings and fix guidance (v9)

## Global browsing

The Findings view now searches and filters the complete pinned snapshot, with
50 findings per page, exact counts, severity/confidence filters and stable sorts.
Migration 015 enables this for existing results without a new analysis. See
[pagination behavior and validation](findings-pagination.md).

## Accuracy update

Migration `202612270011_finding_accuracy.sql` follows 010 and requests v9 scans.
Restart the worker (rebuild the image in Docker mode), then request updated
analysis. Old snapshots and their findings remain immutable; earlier findings
can still need rescanning. The migration preserves the installed quota and
ownership/queue logic. No extra credentials or AI service are required.

The UI now puts the actual source observation and a **Before you change the
code** decision ahead of conditional impact, investigation, fix examples and
verification. Intentional-use context is available there, rather than only
after the fix steps. Syntax diagnostics still require comparison with the
repository's own compiler. Nothing is automatically edited.

V9 excludes these narrow recognized patterns from the corresponding warnings:

- Fixed text or supported attribute-free tags such as `<p>` and `<strong>` in
  supported native React HTML containers. Empty content clears are included.
- The same inert patterns in statically known HTML DOM contexts: document body
  or documentElement, literal supported `createElement` containers, or simple
  literal tag/class/ID selectors for those containers. Unknown element contexts,
  script/style targets and `+=` appends remain review candidates.
- Direct default imports or CommonJS bindings for external `dompurify` and
  `isomorphic-dompurify`, including bounded unchanged constant aliases. The call
  must use the default options or exactly `{USE_PROFILES:{html:true}}`; output
  must remain unchanged. Configuration/hooks, overwritten methods, detected
  object escapes, declared local package aliases, arbitrary options, spreads
  and unsupported wrappers prevent recognition. Relevant local imports are
  checked; unimported test-module configuration does not invalidate application
  code. Runtime mutations and external library/version behavior are not proven.
- `eval` with definite numeric/bigint/boolean/null/undefined/empty-string operands,
  or no operand, and empty/no-argument Function construction. Non-empty or dynamic
  code strings still warrant review. Callback timers and shadowed names retain
  their existing exclusions.

Inert constants and sanitizer observations are recorded as bounded source ranges
in `coverage.recognized_html`, validated against the analyzed inventory and shown
under **HTML handling recognized**, separately from potential findings. No input
values are copied into these observations. Recognized handling is not a statement
that the whole file or application is safe. Escaped JSON-LD remains separately
recorded and is not confused with HTML sanitization.

Global API mutation scope is now limited to the current module, known local
imports and shared scripts; an unrelated test module cannot hide a real eval
finding in application code. This is binding/pattern analysis, not arbitrary
taint tracking or proof of runtime behavior. Unsupported safe helpers may still
need review; a warning alone is not a reason to rewrite working code.

References: [DOMPurify usage and configuration](https://github.com/cure53/DOMPurify)
and [eval operand behavior](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/eval).

Validation: 444 automated tests passed (five opt-in tests skipped in the full
suite), and the two pinned public-repository regressions passed separately.
The portfolio retains its escaped JSON-LD recognition with no raw-HTML warning;
the C4GT MongoDB route/operation assertions remain intact. Lint and production
build passed. These checks do not apply migration 011 or replace hosted results.

Findings are investigation prompts. Security rules detect a code pattern, not
attacker control, runtime execution or a confirmed vulnerability. Parser syntax
issues are labeled separately; they should be compared with the repository's
own toolchain before editing valid source.

Every supported rule has a plain-language explanation, conditional impact,
investigation steps, rule-specific verification steps and context for intentional
uses. Examples are illustrative and never automatically applied. The code viewer
still verifies its pinned source window and highlights the reported range.

## Supported checks

- JavaScript/TypeScript parser syntax diagnostics (no full typecheck).
- JSX `dangerouslySetInnerHTML`, with narrow escaped JSON-LD recognition.
- Global `eval` calls and global `Function(...)` / `new Function(...)` calls.
- DOM `innerHTML` / `outerHTML` assignments and `insertAdjacentHTML` on a known
  global document's body/head/documentElement or a direct query/create result,
  including bounded constant aliases.
- Global `setTimeout` / `setInterval` with a literal or template string argument.
  Browser evaluation and rejection by other runtimes are explained separately.

Global APIs are checked with the trusted in-memory TypeScript binder. Lexically
shadowed names and detected reassigned bindings are not treated as known globals.
Unrelated objects with similarly named properties are not treated as DOM nodes.
These are bounded patterns: arbitrary aliases, injected DOM references, indirect
evaluation, sanitizer semantics and external runtime mutations are not modeled.
The source is parsed as data and is never executed. Finding messages do not copy
argument values or diagnostic identifiers from repository source.

New snapshots record the checks that ran in `coverage.checks`. The UI shows that
scope even when the scan has zero findings. Legacy snapshots remain readable but
do not claim to have run the new checks or to prove the code is error-free.

## Rollout

Apply migration `202612260008_actionable_findings.sql` after 007 and restart the
worker (rebuild the parser image in Docker mode). Request updated analysis to
create a v6 snapshot. No additional environment variables or AI provider are
needed. The migration changes only the known analyzer tag in the existing import
function, preserving grants, queue checks and optional test-account quota logic.
It is idempotent for v6 and rejects an unexpected older importer. Follow it with
`202612270009_json_ld_scope.sql` for v7, which corrects whole-repository JSON-LD
false positives from unimported test modules. The correction checks known local
imports reachable from the rendering file and conservatively checks global
scripts; external runtime mutations remain outside this model. Constant aliases
used for unrelated global caches are allowed, while traced builtin writes or
unknown escapes in relevant code keep the warning. Both upgrades preserve quota
customizations and completed snapshots.

the retired local snapshot override now targets v11 for fresh development
setup after migration 013. Do not apply an older form after the upgrade, since it would replace the
versioned importer. Existing completed snapshots stay intact.
