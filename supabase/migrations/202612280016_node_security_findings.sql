-- Add binding-aware Node.js shell/TLS findings in a fresh analyzer snapshot.
-- Preserve installed quotas, grants, cleanup behavior and previous results.
begin;

do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v12' in definition) > 0 and position('js-ts-v11' in definition) = 0 then return; end if;
  if position('js-ts-v12' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v11')) <> 3 then
    raise exception 'EXPECTED_V11_IMPORTER_APPLY_MIGRATION_013_FIRST';
  end if;
  execute replace(definition, 'js-ts-v11', 'js-ts-v12');
end;
$upgrade$;
commit;
