# Local testing quotas

The hourly import and 20-snapshot testing exceptions are retired. Local and
production imports always use `reserve_repository_import` with standard quotas.
The old flag is ignored. The old development SQL scripts now raise an explicit
retired-feature error instead of installing a bypass.

Apply `supabase/migrations/202701010021_production_abuse.sql` before releasing an
existing database to remove installed test RPCs/allowlists, invalidate pending
tickets and restore the three-snapshot cap. It has not been applied remotely.
Existing results are preserved; use normal snapshot/repository cleanup to free
capacity. See [production request protection](production-abuse-protection.md)
for shared per-IP limits and setup.
