# Prisma source connections

Analyzer v15 fixes the development-client cache used by the pinned public
[RealWorld Express/Prisma example](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b).
All downloaded files are parsed as data. Repository modules, Prisma generators,
scripts and configuration are never executed or installed.

## User-visible behavior

The API/database view uses the existing numbered journey and pinned code viewer:
API registration → handler → called helper(s) → Prisma model operation.
Each helper has its call-site and definition range; each operation points to its
method line and full call range. An import candidate still appears as low
confidence and cannot substitute for a recorded call path.

Prisma identifies the access library, not the database engine. PostgreSQL,
MongoDB or another engine is not guessed from model names or from Prisma alone.
The source paths describe static reachability; they do not prove runtime
execution, authorization, successful writes or transaction completion.

## Supported additions

- A `new PrismaClient()` resolved from `@prisma/client`, including import aliases,
  namespace/CommonJS imports and source-defined client factories.
- `global.client || new PrismaClient()` / `globalThis.client ?? new PrismaClient()`
  and typed local aliases of these global objects. A matching source assignment
  must initialize that exact cache slot from the same fallback or a known client.
  Every visible direct write is checked. Unknown, computed, deleted or reassigned
  cache identities prevent recognition. Types and property names alone never
  establish a database client.
- Literal model keys, renamed object destructuring and model/client arguments
  passed to resolved helpers. Dynamic keys, rest/default/array destructuring
  remain unsupported.
- Interactive `$transaction` callbacks, inline or named, with a scoped first
  client parameter. The callback and helpers appear in the recorded trace.
  Sequential transaction arrays retain their individual recognized operations.
- `createManyAndReturn` and `updateManyAndReturn`, with explanations that mention
  both the write and the returned records.

Shadowed constructors/globals, unknown callbacks, reassigned parameters, unused
nested helpers and unsupported nested transaction clients have negative tests.
Raw SQL remains a coverage gap and does not expose query text in diagnostics.

Custom generated client paths, `$extends`, arbitrary object mutation APIs,
dynamic model/method selection, transaction promises passed through opaque
wrappers, nested relation writes and raw SQL target resolution remain limits.
The parser retains its existing recursion, file, result and resolution caps.

## Pinned repository evidence

| Measurement | Before | After |
| --- | ---: | ---: |
| Eligible files | 45 | 45 |
| API routes | 20 | 20 |
| Prisma operations | 0 | 30 |
| Source-connected route/operation pairs | 0 | 30 |
| Routes with a recorded database operation | 0 | 19 |

`GET /` is a welcome response with no database call. All 30 detected operations
have a source-connected route. A concrete registration path is:

1. `POST /users`: `src/app/routes/auth/auth.controller.ts:14`.
2. Handler calls `createUser` at controller line 16; its definition is in
   `src/app/routes/auth/auth.service.ts:38–82`.
3. `createUser` calls `checkUserUniqueness` at service line 56; its definition
   spans service lines 9–36.
4. `user.findUnique` starts at service line 10 and ends at line 17. The second
   uniqueness read and the create operation have their own recorded ranges.

Run `node --import tsx scripts/validate-prisma-flows.mts` to download/cache the
pinned source and write ignored `coverage/prisma-flows/` reports. `--baseline`
captures a baseline; `--full` prints unlinked operations. The downloader enforces
the normal archive/file/time/size limits. Run the isolated pinned regression with:

```powershell
$env:PRISMA_FLOWS_REPOSITORY_TEST='1'
npm test -- tests/prisma-repository.test.ts
```

## Rollout

Validation: 732 tests passed and nine opt-in cases were skipped in the normal
suite. The pinned Prisma repository regression passed separately through the
isolated process parser. PostgreSQL-engine tests verify trace publication,
owner-only reads, migration repeatability and quota/old-result preservation.
The cached historical Mongoose and Natours examples retain their counts.
Lint and TypeScript checks passed. The production build passed with a
process-only HTTPS APP_URL; local environment files were unchanged. A stale
sandbox loader error required moving the ignored Turbopack build cache aside.

Migration `202612280019_prisma_flows.sql` advances the importer from v14 to v15.
It preserves grants, quota customizations and old snapshots, and is repeatable.
The worker accepts v15 claims while retaining support for existing queued jobs.
The optional local snapshot-cap helper also selects v15.

Apply migration 019 after 018 in the Supabase SQL editor, restart the worker,
then choose **Run updated analysis**. Existing snapshots are not rewritten.
No environment variables, database credentials or Prisma packages are required
for this change.

Development follow-up: the owner applied migration 019, the updated worker was
restarted, and the Prisma test repository was imported through the signed-in
dashboard. The hosted snapshot completed at commit `30b68e1` with 45 files,
20 routes and 30 Prisma operations. The coverage page confirms `js-ts-v15`,
19 routes with source-connected operations and zero operations without a
source-connected route. The test import was retained as requested.
