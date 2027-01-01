# Source display redaction

The authenticated source loader checks repository identity/public access and verifies
original UTF-8 content against the scan's SHA-256 hash, byte size and line count.
Only after verification does it mask supported credential patterns. A modified
credential still fails verification even when it would produce identical masked text.
The displayed, redacted content is intentionally not hashed against the stored hash.

Every masked UTF-16 code unit becomes `*`, except CR and LF which remain unchanged.
Line numbers, per-line positions, highlighting and paging therefore refer to the
original source. Original byte-size metadata still describes the original file;
masked non-ASCII text can have a different UTF-8 byte size. Display text may no
longer be valid executable code. No repository code or configuration is executed.
The trusted TypeScript parser is a server-only production dependency.

Both full-file and finding source APIs use this loader. Whole-file redaction occurs
before a finding window is sliced, so a private key cannot leak when the opening
marker falls outside that window or on an earlier code page. Responses remain
private/no-store. Redaction metadata contains only a version and a whole-file count
of merged masked regions; it contains no credentials, offsets or original text.
Clients reject responses without this metadata. There is no unmask request option.
External GitHub links open the original, unmasked public file and say so.

## Supported detection

- Literal password/token/secret/API-key fields and assignments, including common
  prefixed/suffixed names, quoted/computed property names and escaped literal names.
- Literal JSX credential attributes, common header setters and password/token setters.
- Literal concatenations, conditional/default branches and templates with static
  credential pieces in sensitive assignments. Environment-variable references and
  fully dynamic credential templates remain readable.
- Recognized GitHub, Groq, OpenAI, npm, Supabase secret, Stripe-style, Slack, Google,
  AWS access-key-ID, SendGrid and JWT-shaped strings, regardless of variable names.
- URI user information, Bearer/Basic values, credential URL query parameters and
  PEM private keys, including comments and malformed source. Known formats inside
  escaped string literals are also masked.
- Explicit placeholder-only values, ordinary labels, public-key blocks and safe
  references are left readable where supported.

Detection is deliberately bounded to the existing 256 KiB source limit, 100,000
AST nodes per traversal and 16,384 candidate spans. Parsing/redaction failure
returns the existing safe unavailable response, with no raw fallback or exception
text. Redaction does not log source, send it to a provider, test credentials or
attempt to recover encoded values.

## Limits and release status

Pattern-based detection can miss unfamiliar names, indirect/computed credentials,
encodings and unknown token formats. It can also hide innocuous literals with
credential-like names. A zero count does not certify secret-free code. Source
strings are rendered as React text independently of redaction to prevent HTML
execution. The redaction notice describes original-hash verification and limits.

This change protects source-viewer responses, not every stored analysis field,
repository history, provider logs, future AI context or generated documentation.
Repository/history/CI scanning is implemented separately; see [scanner scope and limits](secret-scanning.md). No migration or
new environment variable is needed. Nothing has been deployed.

Tests: `tests/source-redaction.test.ts` and `tests/source-redaction-api.test.ts`,
plus existing source loader, ownership, viewer and overview suites. The integration
suite uses synthetic fixtures with real verification/redaction/API code; it does
not fetch real credentials or alter hosted data.

Local verification for this change: 919 tests passed, 12 opt-in tests skipped;
production website build and TypeScript checks passed. Production dependency audit
reported zero known vulnerabilities. These checks did not deploy or validate a
hosted Vercel worker. Existing snapshots use redaction on the next source request;
no reanalysis, database migration or environment change is required.
