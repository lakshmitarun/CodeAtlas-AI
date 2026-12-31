-- Source-proven Prisma caches, model aliases and transaction callback traces.
-- Preserve installed quotas, grants and all existing snapshots.
begin;

do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v15' in definition) > 0 and position('js-ts-v14' in definition) = 0 then return; end if;
  if position('js-ts-v15' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v14')) <> 3 then
    raise exception 'EXPECTED_V14_IMPORTER_APPLY_MIGRATION_018_FIRST';
  end if;
  execute replace(definition, 'js-ts-v14', 'js-ts-v15');
end;
$upgrade$;
commit;
