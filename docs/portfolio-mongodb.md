# Portfolio MongoDB validation (v11)

Pinned public repository: `lakshmitarun/tarun-3d-portfolio`, commit
`c755db55899d7beb079af7fe44b727f5766266bf`. Downloaded source is parsed as data;
none of its code, tests or scripts is imported or executed.

The previous scan recognized the contact route but no database operations.
The client is returned through a cached connection promise with a rethrow-only
catch handler. The store factory returns a record of database and collection
bindings, and a separate helper receives the database as a call argument.
The API's store variable is assigned inside a try block rather than initialized
in its declaration. These combined patterns hid the real driver provenance.

V11 follows bounded source assignments on cache/record fields, native connection
promises, single returned store records, local consistent assignments and
call-specific helper argument bindings. Database identity is never inferred from
a parameter's type annotation or a variable name. Route-specific environments
are separate; contextual identities do not enter the global node cache.
Conflicting/unknown writes, dynamic property writes, deletes, promise recovery
that returns another value and unawaited connection promises remain unsupported.
Resolution and context growth fail at explicit resource limits.

This is source provenance, not proof of execution, authorization or absence of
external runtime mutation. It is not a complete JavaScript effect analysis.
Computed collection names, arbitrary promise transforms, injected unknown
clients and unsupported call shapes can remain outside detection.

## Reviewed source evidence

| Operation | Collection | Source | API connection |
| --- | --- | --- | --- |
| insertOne | contact_messages | app/api/contact/route.ts:119–129 | POST handler at 57–210 |
| updateOne | contact_messages | app/api/contact/route.ts:177–194 | POST handler at 57–210 |
| findOneAndUpdate | rate_limits | lib/contact-store.ts:70–75 | POST call at 111 → consumeContactLimit at 54–99 |
| findOneAndUpdate | rate_limits | lib/contact-store.ts:81–89 | POST call at 111 → consumeContactLimit at 54–99 |
| createIndex | rate_limits | lib/mongodb.ts:69–72 | POST call at 109 → getContactStore at 45 → ensureContactIndexes at 62 |
| createIndex | contact_messages | lib/mongodb.ts:75–78 | Same helper chain |

There are 11 recognized operations total and six source-connected API operations.
The other five operations belong to maintenance/test scripts and are not assigned
to the route. Index creation, reading and removal have separate plain-language
explanations; creating an index is not described as inserting a document.
The maintenance script's database-level `command({ping:1})` is retained as a
coverage gap at `scripts/check-contact-db.ts:24`; it is not assigned an invented
collection name or described as a traced collection operation.

## Reproduction and rollout

Run `node --import tsx scripts/validate-portfolio-mongodb.mts --full` for a bounded
audit report. The script caches pinned source and generated results under the
gitignored `coverage/portfolio-mongodb/` directory. Use `--source` only when you
need line-numbered source for the three relevant modules.

Set `PORTFOLIO_MONGODB_LIVE_TEST=1` and run
`npx vitest run tests/portfolio-mongodb-live.test.ts` to re-download the exact
public commit and verify six operation locations, the handler/helper trace,
script isolation and retained JSON-LD recognition in the restricted parser.

Apply only migration `202612270013_mongodb_cached_flows.sql` after migrations
001–012, restart the worker, then run updated analysis. The migration requests
`js-ts-v11` while preserving quota customizations, grants and all prior results.
It is idempotent. The optional local snapshot helper now targets v11 after 013.
No new credentials, API keys or environment variables are required.

Migration 013 is applied in the development project. The fresh hosted portfolio
snapshot `35fce745-3717-4ad8-89e6-cbaffb387838` completed with 39 files, 11 operations,
six source-connected API operations and zero findings. The browser verified the
native driver label, the six-call route summary, the consumeContactLimit journey
and its exact hash-checked code window at lines 70–75. Old snapshots and the local
20-snapshot allowance remain intact. The updated worker remains running.

470 tests passed with six opt-in tests skipped. Three pinned live regressions
passed separately, including C4GT's unchanged 343 operations and 339 established
route links. ESLint and the production build passed.
