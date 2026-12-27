-- Opt-in development setup only. Not part of production migrations.
-- An administrator must explicitly allow a test user after running this.
begin;
create table if not exists codeatlas_private.local_import_testers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false
);
alter table codeatlas_private.local_import_testers enable row level security;
revoke all on codeatlas_private.local_import_testers from public,anon,authenticated,codeatlas_worker;
create or replace function public.reserve_repository_import_local() returns uuid
language plpgsql security definer set search_path='' as $$
declare caller uuid := auth.uid(); ticket uuid;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from codeatlas_private.local_import_testers where user_id=caller and enabled) then raise exception 'LOCAL_TESTING_NOT_ENABLED'; end if;
  delete from codeatlas_private.import_tickets where expires_at<now();
  insert into codeatlas_private.import_tickets(user_id) values(caller) returning id into ticket;
  return ticket;
end;
$$;
revoke all on function public.reserve_repository_import_local() from public,anon,authenticated,codeatlas_worker;
grant execute on function public.reserve_repository_import_local() to authenticated;
commit;
-- Enable your test account as database administrator:
-- insert into codeatlas_private.local_import_testers(user_id,enabled)
-- values ('YOUR_AUTH_USER_UUID',true)
-- on conflict(user_id) do update set enabled=true;
-- Disable with enabled=false, or unset LOCAL_DISABLE_IMPORT_HOURLY_LIMIT.
