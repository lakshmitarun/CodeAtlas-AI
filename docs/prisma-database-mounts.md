# Prisma engine evidence and complete Express paths

Analyzer v16 identifies the database configured for a recognized Prisma client
and preserves fluent router identities when tracing an API's mount chain.

## What the user sees

The API/database view and repository overview show labels such as
**PostgreSQL (Prisma)** with pinned links to the schema provider and the
configuration that selected the schema. Operation journeys include those
configuration sources alongside the exact database call line.

Complete route paths include confirmed mount prefixes. The displayed path is
relative to the application; deployment hosts, reverse-proxy prefixes and
runtime branches are not inferred. A path remains explicitly unconfirmed when
its parent mounts or prefixes cannot be resolved.

## Database evidence rules

- Recognized `.prisma` files are included in the bounded inventory as Prisma
  text, not fed to the JavaScript parser. Their hashes and line counts support
  the same pinned code viewer as analyzed source files.
- The nearest package determines the client's schema/config scope. A schema
  elsewhere in a monorepo does not label every client in the repository.
- Supported selections include literal `prisma.schema` in `package.json`,
  `schema` in `prisma.config.*` / `.config/prisma.*`, schema folders, and the
  conventional `prisma/schema.prisma` or `schema.prisma` locations.
- Config is parsed as source data. Literal exported objects and imported
  `defineConfig` calls can be inspected; configuration modules, generators,
  scripts and environment values are never executed or loaded.
- Datasource providers identify PostgreSQL, MySQL, SQLite, SQL Server, MongoDB
  and CockroachDB. Generator providers, comments and string contents cannot
  masquerade as datasource declarations.
- A supported literal datasource URL in config can identify its configured
  protocol family without saving the URL, credentials, host or database name
  in flow metadata. A schema provider is more specific: CockroachDB can use a
  PostgreSQL URL. Environment variable names never identify an engine.
- Conflicting schemas/configs, duplicated selections, malformed declarations,
  spreads, dynamic selection and recognized direct mutations remain unknown.
  Known clients retain engine evidence through helpers and transactions;
  inconsistent client alternatives lose the engine label.

Engine identification describes repository configuration. No live database is
contacted, and a completed scan does not confirm deployment configuration.
Generated custom clients, arbitrary config alias mutation, opaque factories,
CLI schema overrides and adapter internals are not fully modeled.

The hidden-file exception is narrowly limited to `.config/prisma.*`; environment
files and other hidden files remain excluded. Existing archive, file, time and
parser resource caps also apply to schemas.

## Route mounting rules

Chained `Router().use(...)` calls retain the original router identity. Direct
mounts, source-known middleware before a router, inline router arrays, and
literal alternative-prefix arrays are supported. Mount evidence points to each
individual `use` method line and its call range, rather than the first line of
the entire fluent expression.

Unknown/computed prefixes, opaque router arrays, reassigned/shadowed identities
and overwritten methods do not establish complete addresses. Cycles and deep
mount trees remain bounded. Literal dot segments are preserved rather than
normalized into a different API address.

## Real repository verification

Pinned [RealWorld Express/Prisma source](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b):

| Measurement | v15 | v16 |
| --- | ---: | ---: |
| Inventory files | 45 | 46 |
| API routes | 20 | 20 |
| Routes with complete mount paths | 1 | 20 |
| Prisma operations | 30 | 30 |
| Source-connected route/operation pairs | 30 | 30 |
| Operations with identified configured engine | 0 | 30 |

`POST /users` is now **`POST /api/users`**, supported by mounts in
`src/main.ts:16`, `src/app/routes/routes.ts:13`, and that file's auth-router
mount at line 11. PostgreSQL is declared in `src/prisma/schema.prisma:2`;
`package.json:13` selects that schema. Handler/helper/query lines are unchanged.
`GET /` remains the only route without a database operation; it is a welcome
response. The historical Mongoose and Natours regressions retain their counts.

Refresh the ignored pinned fixture with:

```powershell
node --import tsx scripts/validate-prisma-flows.mts --refresh
$env:PRISMA_FLOWS_REPOSITORY_TEST='1'
npm test -- tests/prisma-repository.test.ts
```

## Rollout

Apply `202612310020_prisma_database_mounts.sql` after migration 019. It adds the
Prisma inventory language and advances fresh imports to v16, preserving grants,
customized quotas and existing snapshots. The optional local snapshot-limit
helper now targets v16. Restart the worker, then run updated analysis; stored
v15 snapshots retain their original unconfirmed engine and partial paths.
No environment variable or Prisma package installation is required.

Development rollout completed: migration 020 returned success in the signed-in
Supabase SQL editor. The updated restricted worker was restarted, and **Run
updated analysis** was used only on the retained Prisma test repository. Its
new snapshot completed with 46 files and zero findings. Browser verification
confirmed PostgreSQL labels, schema/config links and complete `/api` paths.
Opening `src/prisma/schema.prisma:2` showed the PostgreSQL provider in the code
viewer with a verified inventory hash. Existing portfolio/C4GT snapshots were
not reanalyzed or deleted.

Validation: 786 tests passed, with nine opt-in tests skipped in the normal
suite. The isolated pinned Prisma repository regression passed separately.
Archive and pinned-source tests cover schema/config inclusion, secret-file
exclusion and resource limits. PostgreSQL-engine tests cover schema inventory
publication, source evidence, migration repeatability, quotas and old results.
Lint, TypeScript, the production build and whitespace checks passed. The build
used a process-only HTTPS APP_URL; environment files were unchanged.
