-- Fresh scans record bounded source evidence for unresolved imports/database calls.
-- Preserve installed quotas, grants and immutable older snapshots.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v10' in definition) > 0 and position('js-ts-v9' in definition) = 0 then return; end if;
  if position('js-ts-v10' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v9')) <> 3 then
    raise exception 'EXPECTED_V9_IMPORTER_APPLY_MIGRATION_011_FIRST';
  end if;
  execute replace(definition, 'js-ts-v9', 'js-ts-v10');
end;
$upgrade$;
commit;
