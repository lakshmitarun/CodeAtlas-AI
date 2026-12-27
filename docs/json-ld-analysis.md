# JSON-LD raw HTML analysis (js-ts-v4)

The raw HTML rule recognizes native `script` elements with the literal type
`application/ld+json` and an inline `__html` expression that serializes with
standard `JSON.stringify(value)`, then replaces every `<` with the six-character
JSON escape `\u003c`. Supported forms are `.replace(/</g, "\\u003c")`, the
Unicode global regex variant, and `.replaceAll("<", "\\u003c")`.

Recognized blocks are recorded in `coverage.escaped_json_ld` with file and line
evidence. They do not contribute to the potential issue count. Findings shows
their protection and pinned source links separately.

Unescaped JSON-LD, a decoded `<` replacement, non-global replacement, ordinary
HTML, JSX spreads, overridden `__html`, shadowed JSON, detected builtin mutation,
and unsupported transformations continue to produce `security/raw-html`.
Aliases and custom sanitizers remain review candidates. Recognition assumes the
standard builtins have not been modified by external runtime code; this is a
bounded static check, not a proof of application safety. Repository code is never
executed.

Apply `supabase/migrations/202612260006_json_ld_accuracy.sql` after migration 005,
restart the worker (rebuild its image if using Docker), and run updated analysis.
This creates a v4 snapshot; completed older snapshots remain unchanged. Existing
snapshot and queue limits still apply.
