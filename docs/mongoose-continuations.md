# Mongoose fulfillment flow accuracy

Analyzer `js-ts-v13` follows supported single-document Mongoose query/promise
fulfillment callbacks and their resolved helpers. It preserves call-site,
callback/function-definition and database-operation source ranges. Repository
code, configuration and dependencies are parsed as data and are never executed.

## Confirmed miss and regression corpus

The existing portfolio and C4GT source audits did not reveal a missing supported
API connection. Their unlinked script/startup/unused-service operations remain
unlinked. A third public example supplied a concrete missing flow:

[RealWorld Express/Mongoose users route at the pinned commit](https://github.com/gothinkster/node-express-realworld-example-app/blob/abccafadaa7a288b6ca675b2e283d18c4358dc98/routes/api/users.js#L15-L40).
This is a historical Mongoose commit, not the repository's newer Prisma-based
master. The source is cached only in ignored local audit artifacts.

| Evidence | Pinned source |
| --- | --- |
| PUT /api/user handler | routes/api/users.js:15–40 |
| Query fulfillment registration | routes/api/users.js:16 |
| Fulfillment callback | routes/api/users.js:16–39 |
| User.save operation | routes/api/users.js:36 |

Previously the scan recognized the read but missed `user.save()` inside the
fulfillment callback. The same nine-file commit now has five recognized
operations instead of four and four source-connected route/operation pairs
instead of three. It still has four API routes. The Passport login strategy
dispatch remains unresolved; its separate query is not assigned to login by
import reachability or function-name guessing.

The other pinned regressions retain their results:

| Repository | Files | API routes | Database operations | Source-connected pairs |
| --- | ---: | ---: | ---: | ---: |
| Portfolio at c755db55899d7beb079af7fe44b727f5766266bf | 39 | 1 | 11 | 6 |
| C4GT at 10dd01e1b5e7efcd71551e64f52bbbd0f56ab598 | 91 | 61 | 343 | 339 |

## Recognition boundaries

- A known single-document query, recognized query `.exec()` result, document
  `save()` promise, supported single-document `create()` promise or consistently
  resolved factory return can supply the first fulfillment parameter.
- Inline/named callbacks and imported helper calls preserve invocation-specific
  document bindings. A shared helper used for two models or an unknown caller
  does not reuse another route's binding.
- Query identities and document promises are distinct: query methods cannot be
  attached to a plain promise to manufacture a document identity.
- Rejection callbacks, arbitrary thenables, lean/metadata results, array results,
  changed/default/rest parameters and unknown transformed promise chains do not
  receive an assumed document identity.
- Source operations in startup callbacks may be inventoried without assigning
  them to an API. Existing recursion, result, trace and resolution caps still
  apply. Runtime success, callback execution, non-null results and authorization
  are not established by a source connection.

The recognition follows Mongoose's documented
[query result shapes](https://mongoosejs.com/docs/queries.html) and
[document save behavior](https://mongoosejs.com/docs/api/document.html#Document.prototype.save()).
Array iteration, general Promise propagation, Passport strategy dispatch and
other unsupported callbacks remain coverage limits, now listed in fresh scans.

## Reproduce and roll out

`node --import tsx scripts/validate-realworld-flows.mts` analyzes the pinned source
and writes ignored result/report JSON under `coverage/realworld-flows/`. Its first
run requires public GitHub access. `--full` includes the unlinked operation list.
No downloaded package is installed or imported.

The normal suite passed 640 tests, with seven opt-in tests skipped. Twenty-nine
new continuation cases cover positive paths, exact ranges, unsupported shapes,
caller separation and the restricted parser process. All four pinned live
repository regressions passed separately. Lint, TypeScript/production build and
PostgreSQL-engine upgrade/quota tests passed.

Migration `202612280017_mongoose_continuations.sql` is applied in the development
Supabase project. It advances v12 to v13 and preserves installed quotas, grants
and all previous snapshots. The optional local snapshot helper now requires
migration 017 and retains the allowlisted 20-snapshot cap. Other environments
need the migration and updated worker before requesting fresh analysis; old
stored results are preserved rather than rewritten.

The v13 local process worker is running. Development portfolio snapshot
`80d225b6-0dbe-4372-b7c6-975b2504b70c` completed with 39 files and zero findings;
the app's coverage view confirms `js-ts-v13`. Process mode retains its existing
lack of Docker OS network isolation. No project or snapshot was deleted.
