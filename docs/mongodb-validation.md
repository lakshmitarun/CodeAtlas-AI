# Pinned MongoDB flow validation

Repository: `PalaniRahulDravid/C4GT-KIET-HUB`.
Commit: `10dd01e1b5e7efcd71551e64f52bbbd0f56ab598`.
Validation reads the bounded public archive as data. Repository modules, scripts,
configs, database connections and application servers are never executed.

| Measure | Before | After v8 |
| --- | ---: | ---: |
| Analyzed files | 91 | 91 |
| Registered API routes | 61 | 61 |
| Detected MongoDB operations | 319 | 343 |
| Route/operation connections from handler bodies or resolved calls | 319 | 339 |
| Previously traced connections lost | — | 0 |

Operation counts include scripts. Connections are route/operation pairs, so one
operation can belong to multiple routes. They are not counts of live queries.

## Reviewed gaps

The resolver previously rejected all reassigned bindings. It now follows local
lookups/new documents when all non-null assignments identify the same model,
including `const user = byEmail || byRoll` and helpers returning that model's
document. Nineteen previously missed controller `.save()` calls now have route
connections; five additional saves exist only in maintenance scripts.

Examples, with manually checked source lines:

| API route | Handler definition | Database operation |
| --- | --- | --- |
| POST `/api/auth/google` | `authController.js:79–165` · googleAuth | `User.save` · `authController.js:135` |
| PATCH `/api/admin/teams/:id` | `adminController.js:475` · updateTeam | `Team.save` · `adminController.js:507` |
| POST `/api/admin/teams/:id/members` | `adminController.js:702–896` · addTeamMember | `User.save` · `adminController.js:840,861` |
| POST `/api/student/heartbeat` | `studentController.js:481–520` · recordHeartbeat | `StudentActivity.save` · `studentController.js:506` |
| DELETE `/api/teamlead/members/:memberId` | `teamLeadController.js:362` · removeMember | `Team.save` · `teamLeadController.js:383` |

All controller paths above are under `backend/controllers/`. The app retains
the route registration, handler/helper definitions, call sites and operation
ranges at the pinned commit. `findLeadTeam` in `teamLeadController.js:16–29`
also retains its query paths and identifies the returned Team document.

The unused `backend/services/userStore.js` and `backend/scripts/*` are not
assigned to API handlers. `POST /api/auth/logout` clears a cookie. `GET
/api/health/` checks/reconnects the database. Neither contains a detected CRUD
operation; a missing CRUD connection must not be described as no database use.

## Reproduce

Run `node --import tsx scripts/validate-mongodb.mts`. It downloads the pinned
archive on first use, caches source **as JSON data** under the gitignored
`coverage/mongodb-audit/`, validates the analysis contract, and saves complete
result/report JSON. Use `--refresh` to recheck the remote archive and identity.
It does not read environment files or use database credentials.

For the real bounded parser regression, run in PowerShell:

```powershell
$env:MONGODB_FLOWS_LIVE_TEST='1'
npx vitest run tests/mongodb-flows-live.test.ts
Remove-Item Env:MONGODB_FLOWS_LIVE_TEST
```

Offline regression fixtures cover document/query distinctions, same-model
assignments and helper returns, exact lines, and uncertain patterns that must
remain excluded. Mutation, unknown/mixed return values, plain/lean objects,
unawaited query promises, metadata wrappers and array results are negative cases.

## Limits and rollout

Static connections do not prove which branches execute, request-data propagation,
authorization, query success or transaction order. Mongoose hooks, arbitrary
callbacks, injected clients, dynamic names and overwritten document methods
remain outside this change. Model names are shown without guessing pluralized
collection names or extracting connection strings.

Apply migration 010 and restart the worker before requesting a new v8 scan in
other environments. The validation script does not change hosted snapshots or
bypass quotas. Existing snapshots are immutable. The same file-viewer UI also
works for older traces.

Verification completed: 363 offline tests passed (five opt-in tests skipped),
the opt-in pinned MongoDB parser regression passed, and lint/production build
passed. Browser verification used the existing completed C4GT snapshot: its
`GET /api/admin/users → getUsers → User.find` journey opened the code viewer at
`adminController.js:27`, retaining the snapshot ID.

The owner then applied migration 010 in the development Supabase project. The
updated worker completed job `952f99ed-681b-4027-8ba4-9fe348b88dde` successfully,
publishing snapshot `c01f8485-2be2-4db3-aff7-cd2c1db36105`. The live UI shows 61
routes and 343 operations. `POST /api/auth/google` now has four connected calls,
including the previously missed `googleAuth → User.save` at
`backend/controllers/authController.js:135`, linked into that snapshot's code
viewer. Earlier completed snapshots remain available.

Mongoose behavior reference: [documents and persistence](https://mongoosejs.com/docs/documents.html).
