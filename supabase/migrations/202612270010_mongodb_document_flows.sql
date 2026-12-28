-- Request fresh results for corrected MongoDB document provenance.
-- Preserve existing custom quotas, grants and all immutable completed snapshots.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v8' in definition) > 0 and position('js-ts-v7' in definition) = 0 then return; end if;
  if position('js-ts-v8' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v7')) <> 3 then
    raise exception 'EXPECTED_V7_IMPORTER_APPLY_MIGRATION_009_FIRST';
  end if;
  execute replace(definition, 'js-ts-v7', 'js-ts-v8');
end;
$upgrade$;
commit;
