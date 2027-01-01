> Current quota policy: migration 021 retires all local hourly/snapshot exceptions.
> Do not apply historical development overrides described below.
> See [production protection](production-abuse-protection.md).

# API and database flows

## Cached native MongoDB and argument provenance (v11)

The portfolio contact API now has exact native MongoDB evidence through cached
connections, returned stores and helper arguments. The pinned source audit finds
11 operations, six connected to POST /api/contact, with scripts kept separate.
Apply migration 013 after 012 for fresh scans. See [validation and rollout](portfolio-mongodb.md).

## MongoDB validation and document provenance (v8)

After migrations 001–009, apply **only**
`supabase/migrations/202612270010_mongodb_document_flows.sql`, restart the worker
(rebuild its parser image in Docker mode), and run updated analysis. Migration
010 updates the analyzer version while preserving the installed quota logic,
grants and existing snapshots. The optional development snapshot-cap helper now
targets v11 and must be applied after 013 if needed; do not reapply it just to
upgrade the analyzer. No new credentials or environment variables are required.

V8 follows local same-model Mongoose document assignments, document alternatives
and helper return values. Awaited queries and actual documents are distinguished;
lean results, metadata result wrappers, arrays, unknown assignments, mixed models
and closure mutations cannot become document-save evidence. Resolution is bounded
and successful identities are memoized; expensive inputs fail explicitly at the
existing resource-limit boundary. This is model provenance, not full control-flow
or request-data analysis.

The UI displays **API → handler → helper (when present) → database operation**.
Each file/line reference opens the snapshot-pinned code viewer, with a separate
GitHub link. Exact call-site steps remain available in an expandable section.
Import-only candidates remain separate and hidden by default.

Read-only validation against the pinned C4GT repository found 24 additional
operations (19 controller saves and five maintenance-script saves), plus 20
additional route connections with none of the prior connections lost. Scripts
and the unused user service remain unconnected to routes. See the
[validation record and reproduction steps](mongodb-validation.md). This check
does not publish or replace hosted analysis results; a new v8 scan is needed.

## Current update: database traces (v5)

After migrations 001–006, apply `202612260007_database_traces.sql`, restart the
worker (rebuild its image in Docker mode), and select **Run updated analysis**.
No extra database credentials or APIs are needed. The importer requests v5;
old snapshots stay immutable and all existing queue/snapshot limits remain.

The optional the retired local snapshot override is prepared separately,
and is not applied automatically. It permits 20 snapshots only for accounts
already enabled by an administrator in `local_import_testers`; all other
accounts retain three. It requires the existing local-testing setup. This is a
development-project extension, not a production migration or a browser-enforced
loopback restriction. It does not delete old results or change active-job,
retry, global queue or analysis resource caps.

V5 adds native `mongodb` clients (`new MongoClient`, `MongoClient.connect`,
client `db` and literal `collection`), more Mongoose model operations, and
Supabase SSR client factories with statically traced client returns. It never
uses connection strings, executes source, or guesses a database from a variable
name. Dynamic collections remain unresolved. Prisma identifies the access
library; its underlying database engine is still unknown.

Handlers now include function names and line ranges. Each resolved connection
contains an ordered trace: handler definition, helper call site, helper
definition, and database operation. Operation locations point at the method
name, including multiline query chains. Imported-file candidates have no call
trace and remain hidden by default. Search also matches connected models,
collections, operations, helper names and files.

Supabase writes with returning `.select()` produce one write operation with a
returning-rows flag, rather than a separate read. Ordinary selects remain reads.
Reassigned bindings, object members overridden by spreads, and unknown query
transformations are treated conservatively.

This is structural call evidence, not runtime reachability or request-data
taint tracking. Conditional branches, injected clients, callbacks, higher-order
wrappers, class methods, raw SQL and unsupported clients may remain unmapped.
One bounded shortest discovered call path is recorded per route/operation;
the view does not enumerate every possible execution path.

## Original rollout (v2)

## Enable the update

1. Apply **only** `supabase/migrations/202612260004_analysis_flows.sql` in Supabase SQL Editor after migrations 001–003. It replaces the versioned import and publication functions while preserving their existing grants and queue/owner checks. It does not delete completed snapshots.
2. Restart `npm run worker` so it loads the updated parser. Docker mode also needs `npm run worker:build-sandbox` to rebuild the parser image.
3. In a completed repository, open **API & database** and select **Run updated analysis**. Alternatively, import the repository again. The same commit now gets a `js-ts-v2` snapshot rather than reusing its v1 result. Existing active-job, rate and three-snapshot quotas still apply.
4. Wait for analysis to complete, then open **API & database**. No additional environment variables, credentials, Redis or AI provider are required.

This migration has been exercised in the isolated PostgreSQL test engine; applying it to the hosted project remains a separate setup step.

### MongoDB detection correction (v3)

After migration 004, apply **only** `202612260005_mongodb_detection.sql`, restart the worker (and rebuild its parser image if using Docker), then request updated analysis. The importer now creates `js-ts-v3` snapshots so completed v2 results with missing MongoDB detections are not reused. Completed v1/v2 results and the three-snapshot quota are preserved.

V3 follows traced Mongoose cached models such as `mongoose.models.User || mongoose.model("User", schema)` and matching nullish fallbacks, including literal registry keys. Both branches must identify the same model; mismatched or arbitrary fallback bindings remain unsupported. It also recognizes writes on documents created with `new Model(...)` or returned by supported single-document queries, including common select/populate/exec chains. Array queries and `lean()` results are not treated as writable Mongoose documents.

A read-only validation of the owner's pinned public repository changed detection from zero to 328 MongoDB operations across 10 models and 323 handler-linked connections. This was a parser validation, not publication into the hosted database; the new scan is required to display the corrected results.

## What is detected

- Relative literal imports, directory indexes, JS specifiers pointing to TS source, and declared `baseUrl`/`paths` aliases from the nearest JSONC tsconfig/jsconfig. Relative config inheritance is bounded to eight levels. Config data is read from the bounded archive; scripts, Vite/Webpack plugins and package export maps are never loaded or executed.
- External package imports and excluded asset imports have separate counts. Missing relative/declared alias imports and dynamic expressions remain unresolved. These counters are import-record counts, not unique packages.
- Express application/router verb registrations, literal mounts across files, `route()` verb chains, ESM aliases and common CommonJS exports. Unmounted router fragments stay explicitly unmounted; computed route paths remain unresolved.
- Next.js App Router named HTTP handlers in `app/**/route.[cm]?[jt]s` or `src/app/**/route.[cm]?[jt]s`, including route groups and dynamic segments. Interception/parallel routes are excluded. Pages Router, Fastify and NestJS routing are not inferred yet.
- Prisma model operations on a traced `PrismaClient`, Mongoose model operations on a traced `mongoose.model`, and Supabase literal table operations on a traced `createClient`. Import aliases and local exported clients/models are followed. Binding identity comes from the trusted TypeScript compiler's in-memory binder, avoiding unrelated or shadowed lookalike names.

## Confidence and evidence

The **API & database** view separates the route inventory, database operation inventory and connections:

- **Handler body**: the operation belongs to the registered handler's own function body.
- **Resolved call**: a static function call connects the handler to a resolved local/imported helper, bounded to six calls.
- **Import reachability**: a database operation exists in a file reachable through local imports, bounded to six edges. These are **low confidence candidates**, hidden by default. Importing a module does not establish that a handler executes every function in it.

Every route, mount, call and database operation has a file/line reference; source links use the pinned commit. Unused nested functions do not become direct handler-body evidence. No connection proves that a branch runs, that authorization is sufficient, or that a database query succeeds. Computed clients/tables, arbitrary SQL, dependency injection, reflection and higher-order wrappers can remain undetected. V3 recognizes supported Mongoose document `save` calls; v5 counts returning Supabase writes once.

Flow metadata is stored inside the existing snapshot `coverage` JSON in the same lease-checked publication transaction as the inventory. It inherits snapshot RLS and is returned only by the owner-checked graph endpoint. Both the worker contract and graph loader validate flow identifiers, source paths and line bounds. Old snapshots without flow metadata show an upgrade prompt instead of a misleading zero count.

Bounds are 2,000 routes, 4,000 database operations and 8,000 connections, plus the existing 8 MiB parser/publication limit. Limit overflow fails the scan explicitly rather than silently publishing truncated flows. The view paginates routes/operations and limits expanded connection rendering; JSON export retains all stored flow metadata.
