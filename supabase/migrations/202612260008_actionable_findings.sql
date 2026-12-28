-- Advances the analyzer tag without replacing existing quota customizations.
-- In particular, the optional allowlisted testing cap is preserved.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v6' in definition) > 0 and position('js-ts-v5' in definition) = 0 then return; end if;
  if position('js-ts-v6' in definition) > 0 or
    cardinality(string_to_array(definition, 'js-ts-v5')) <> 3 then
    raise exception 'EXPECTED_V5_IMPORTER_APPLY_MIGRATION_007_FIRST';
  end if;
  execute replace(definition, 'js-ts-v5', 'js-ts-v6');
end;
$upgrade$;
commit;
