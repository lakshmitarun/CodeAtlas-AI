-- Fresh scans use the refined findings rules; retain quotas and old results.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v9' in definition) > 0 and position('js-ts-v8' in definition) = 0 then return; end if;
  if position('js-ts-v9' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v8')) <> 3 then
    raise exception 'EXPECTED_V8_IMPORTER_APPLY_MIGRATION_010_FIRST';
  end if;
  execute replace(definition, 'js-ts-v8', 'js-ts-v9');
end;
$upgrade$;
commit;
