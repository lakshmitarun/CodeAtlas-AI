-- Cached native MongoDB clients, returned stores and call-specific helper arguments.
-- Preserve installed quota customizations, grants and previous snapshots.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v11' in definition) > 0 and position('js-ts-v10' in definition) = 0 then return; end if;
  if position('js-ts-v11' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v10')) <> 3 then
    raise exception 'EXPECTED_V10_IMPORTER_APPLY_MIGRATION_012_FIRST';
  end if;
  execute replace(definition, 'js-ts-v10', 'js-ts-v11');
end;
$upgrade$;
commit;
