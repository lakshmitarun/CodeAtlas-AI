-- Preserve query-fulfillment callback evidence in a fresh analyzer snapshot.
-- Keep installed quota customizations, grants and previous results unchanged.
begin;

do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v13' in definition) > 0 and position('js-ts-v12' in definition) = 0 then return; end if;
  if position('js-ts-v13' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v12')) <> 3 then
    raise exception 'EXPECTED_V12_IMPORTER_APPLY_MIGRATION_016_FIRST';
  end if;
  execute replace(definition, 'js-ts-v12', 'js-ts-v13');
end;
$upgrade$;
commit;
