-- Re-scan with the scoped JSON-LD correction. Existing quota logic is retained.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v7' in definition) > 0 and position('js-ts-v6' in definition) = 0 then return; end if;
  if position('js-ts-v7' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v6')) <> 3 then
    raise exception 'EXPECTED_V6_IMPORTER_APPLY_MIGRATION_008_FIRST';
  end if;
  execute replace(definition, 'js-ts-v6', 'js-ts-v7');
end;
$upgrade$;
commit;
