-- Source-defined returned handlers and verified array callback provenance.
-- Preserve installed quotas, grants and all existing snapshots.
begin;

do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v14' in definition) > 0 and position('js-ts-v13' in definition) = 0 then return; end if;
  if position('js-ts-v14' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v13')) <> 3 then
    raise exception 'EXPECTED_V13_IMPORTER_APPLY_MIGRATION_017_FIRST';
  end if;
  execute replace(definition, 'js-ts-v13', 'js-ts-v14');
end;
$upgrade$;
commit;
