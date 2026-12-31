# Node.js security findings

Analyzer `js-ts-v12` adds two source-linked review rules. Findings retain the
pinned path and exact call range, with a specific explanation, confirmation
steps, conditional impact, suggested changes and verification guidance.
High confidence describes recognition of the pattern, not exploitability.

| Rule | Recognized pattern | Supported exclusions |
| --- | --- | --- |
| `security/shell-command` | Nonconstant commands in Node.js `exec`/`execSync`; nonconstant executable/arguments in `spawn`, `spawnSync`, `execFile`, `execFileSync` with explicit shell enabled | Recognized constant command strings; shell-free calls; constant literal argument arrays; shadowed or unrelated functions |
| `security/tls-verification` | Explicit `rejectUnauthorized: false` options in HTTPS request/get, `new https.Agent`, or TLS connect | Default verification, explicit true, custom CA with verification enabled, unrelated clients or server APIs |

Named, namespace and default imports, unshadowed CommonJS require/destructuring,
and unchanged constant aliases are recognized. Local path aliases cannot
masquerade as external builtins. Known reachable namespace mutations invalidate
API recognition without suppressing findings in unrelated modules. Option
inspection respects explicit overrides and object spread order. Uncertain
object mutations or calls into unknown code prevent definite option recognition.
Malformed source is left to parser diagnostics rather than interpreting uncertain
security syntax. Diagnostic messages do not copy commands, URLs or input values.

These are narrow static checks. They do not prove attacker control, runtime
execution or that excluded code is safe. Arbitrary wrappers, promisified APIs,
cross-file option objects, dynamic imports/configuration, environment-based TLS
overrides and all possible mutations are not traced. Array aliases are not
evaluated as constant argv; a shell-enabled call with such arguments can require
manual review. There is no automatic rewrite. Intentional isolated tests and
trusted dynamic commands require context before changing behavior.

The implementation follows the documented behavior of Node's
[child-process APIs](https://nodejs.org/api/child_process.html) and
[TLS client options](https://nodejs.org/api/tls.html#tlsconnectoptions-callback).
Downloaded repository source remains data and is never executed by these checks.

## Rollout and validation

Migration `202612280016_node_security_findings.sql` advances the installed v11
importer while preserving its quota customizations and grants. It is repeatable
and preserves existing snapshots. Restart old worker processes with the updated
code before queuing v12. The optional local snapshot helper now requires migration
016 and continues to allow 20 snapshots only for allowlisted local testers.

Migration 016 was applied to the development Supabase project. The updated local
process worker completed portfolio snapshot
`66b88986-4e14-4fd6-89ef-b04bdc90a9ae`, pinned to
`c755db55899d7beb079af7fe44b727f5766266bf`: 39 files, zero findings. Browser
verification confirmed `js-ts-v12` and both check labels in coverage. The worker
remains running; process mode still lacks Docker's OS network isolation.

Validation: 597 tests passed, six opt-in tests skipped in the normal suite;
all three pinned live repository regressions then passed separately. The new
64-case suite covers recognized calls, supported safe patterns, spoofed imports,
shadowing, mutations, spread overrides, exact line ranges and guidance. Quota
preservation and repeatable migrations were verified in PostgreSQL-engine tests.
Lint, TypeScript and production build passed.

Cached source comparisons retained portfolio's 11 MongoDB operations and C4GT's
61 API routes / 343 operations, with zero findings in both fixtures. No existing
snapshot was deleted or changed, and no synthetic findings were added to user
data for testing.
