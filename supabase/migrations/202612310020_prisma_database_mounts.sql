-- Prisma schema inventory, configured database evidence and fluent router mounts.
-- Preserve owner/worker grants, quota customizations and existing snapshots.
begin;
do $upgrade$
declare definition text;
begin
  definition := pg_get_functiondef('public.import_repository(uuid,bigint,text,text,text,text)'::regprocedure);
  if position('js-ts-v16' in definition) > 0 and position('js-ts-v15' in definition) = 0 then return; end if;
  if position('js-ts-v16' in definition) > 0 or cardinality(string_to_array(definition, 'js-ts-v15')) <> 3 then
    raise exception 'EXPECTED_V15_IMPORTER_APPLY_MIGRATION_019_FIRST';
  end if;
  execute replace(definition, 'js-ts-v15', 'js-ts-v16');
end;
$upgrade$;
alter table public.repository_files drop constraint if exists repository_files_language_check;
alter table public.repository_files add constraint repository_files_language_check
  check (language in ('javascript','typescript','jsx','tsx','json','sql','other','prisma'));
commit;
