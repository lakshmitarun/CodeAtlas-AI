# Array callbacks and local handler wrappers

Analyzer `js-ts-v14` follows source-defined returned handlers and supported array
callbacks. It retains wrapper, callback/helper and database source ranges without
executing repository code or resolving behavior from a wrapper's name alone.

## Real source evidence

The regression fixture pins
`jonasschmedtmann/complete-node-bootcamp` at
`2764ef033720e0935c6994a175ebdf366829984e`, scoped to
`4-natours/after-section-14/`. Only 23 selected JavaScript/package files are
analyzed; this is not an audit of the full course repository or its assets.

| Measured in that same fixture | Before v14 | v14 |
| --- | ---: | ---: |
| HTTP routes | 47 | 47 |
| Recognized database operations | 27 | 46 |
| Source-connected route/operation pairs | 5 | 59 |

The additional operations include model-specific invocations of shared CRUD
factories. They are separate source contexts, not 19 newly discovered source
lines. User and Tour invocations of the same factory stay separate.

Reviewed source:

- [Local catchAsync wrapper, lines 1–5](https://github.com/jonasschmedtmann/complete-node-bootcamp/blob/2764ef033720e0935c6994a175ebdf366829984e/4-natours/after-section-14/utils/catchAsync.js#L1-L5): returns a function that explicitly invokes the supplied callback.
- [Shared update factory, lines 19–36](https://github.com/jonasschmedtmann/complete-node-bootcamp/blob/2764ef033720e0935c6994a175ebdf366829984e/4-natours/after-section-14/controllers/handlerFactory.js#L19-L36): model binding is captured by the returned handler; the database call occupies lines 21–24.
- [Wrapped request handler and array transformation, lines 58–70](https://github.com/jonasschmedtmann/complete-node-bootcamp/blob/2764ef033720e0935c6994a175ebdf366829984e/4-natours/after-section-14/controllers/viewsController.js#L58-L70): Booking.find at line 60 and Tour.find at line 64 are connected through the wrapper. The map at line 63 does not contain a database operation and gets no invented database edge.

Array unit regressions also adapt the find → forEach → save shape in this
[published Mongoose example](https://gist.github.com/ovasylenko/3a8ed5f74d6d9d3bebec532e1ac5e581).
API-adapted fixtures test the wrapper → handler → array callback → imported helper
→ save path with exact ranges; they are not presented as additional Natours calls.

## Recognition and limits

- Local factories can return a directly resolved function through a supported
  unconditional return. Lexical callback/model bindings travel with the returned
  function. Unknown callbacks, discarded callbacks, async/generator factories
  and unresolved external wrappers do not become registered handlers by name.
- Map, forEach and filter are followed on recognized literal arrays or hydrated/
  plain Mongoose find-result arrays. A fulfilled query or awaited exec result
  preserves the array shape. Only source-proven hydrated documents get instance
  operations such as save; lean and transformed records do not.
- Filter retains a supported element identity; map output elements are unknown.
  Known-empty arrays do not produce callback-to-database connections. Startup
  iteration can contribute source inventory while staying unlinked to APIs.
- Recognized array mutations, method overrides, unsafe helper argument uses and
  opaque escapes constrain inference. These are bounded static guards, not
  complete alias analysis or a runtime safety proof. Native prototype monkey
  patching and arbitrary cross-module mutation are not fully modeled.
- Apply/bind forwarding, opaque package wrappers, request-body/schema field
  array inference, arbitrary promise propagation and callback completion remain
  limits. In particular, following async forEach source does not establish that
  a caller waits for it to finish.

Local named export aliases now resolve through their actual symbol, which keeps
model/handler provenance when a module uses a separate export list. Resolution
cycle guards and scoped array checks retain the existing analysis resource caps.

## Validation and rollout

674 tests passed, with eight opt-in tests skipped in the normal suite. Thirty-four
new focused cases cover exact traces, model/caller separation, empty/unknown/
mutated arrays, unsupported wrappers, nested wrappers and parser isolation. All
five pinned live-source regressions passed separately. Lint, TypeScript and the
production build passed. Quota preservation and repeatable migration application
were verified in PostgreSQL-engine tests. Portfolio, C4GT and the earlier
RealWorld example retain their expected counts.

Run `node --import tsx scripts/validate-natours-flows.mts` for the reproducible
scoped audit. `--refresh` fetches the pinned files again; downloads are capped
per file, total size, file count and time. No package is installed or imported.
Ignored artifacts are stored under `coverage/natours-flows/`.

Migration `202612280018_array_wrapped_flows.sql` is applied in development. It
advances the importer from v13 to v14 while preserving grants, quota
customizations and old snapshots. The local snapshot helper now requires 018.
The older development worker was stopped and the updated worker is running in
its existing local-process mode. Other environments need the migration, updated
worker and fresh analysis; stored results are not silently rewritten.

Development portfolio snapshot `ae5a8ef6-d61f-49b9-abb4-3f77fdbf7df7`
completed with 39 files and zero findings. Its coverage page confirms
`js-ts-v14`; existing source-connected database counts remain unchanged.
