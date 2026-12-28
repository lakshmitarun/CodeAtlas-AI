# Findings and fix guidance (v7)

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

`supabase/dev/local-snapshot-testing.sql` now targets v7 for fresh development
setup. Do not apply the v5 form after the upgrade, since it would replace the
versioned importer. Existing completed snapshots stay intact.
