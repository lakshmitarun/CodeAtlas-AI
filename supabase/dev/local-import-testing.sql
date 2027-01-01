-- Retired: production quotas apply to every account.
-- Apply migrations through 202701010021_production_abuse.sql to remove installed exceptions.
do $$ begin raise exception 'LOCAL_QUOTA_EXCEPTIONS_REMOVED'; end $$;
