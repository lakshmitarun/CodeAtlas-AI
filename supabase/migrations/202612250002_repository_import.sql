-- Run once AFTER 202612250001_foundation.sql. Does not recreate existing tables.
begin;

create schema codeatlas_private;
revoke all on schema codeatlas_private from public, anon, authenticated, codeatlas_worker;
create table codeatlas_private.import_budgets (
  bucket text primary key,
  started_at timestamptz not null,
  attempts integer not null
);
create table codeatlas_private.import_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '10 minutes')
);
create index import_ticket_expiry on codeatlas_private.import_tickets(expires_at);
revoke all on all tables in schema codeatlas_private from public, anon, authenticated, codeatlas_worker;

alter table public.analysis_jobs add column user_id uuid references auth.users(id) on delete cascade;
update public.analysis_jobs j set user_id = p.user_id from public.snapshots s join public.projects p on p.id = s.project_id where s.id = j.snapshot_id;
alter table public.analysis_jobs alter column user_id set not null;
create unique index one_active_job_per_user on public.analysis_jobs(user_id) where status in ('queued','running');
create index jobs_snapshot on public.analysis_jobs(snapshot_id, created_at desc);

create function public.set_job_owner() returns trigger language plpgsql set search_path = '' as $$
begin
  select p.user_id into new.user_id from public.snapshots s join public.projects p on p.id = s.project_id where s.id = new.snapshot_id;
  if new.user_id is null then raise exception 'INVALID_SNAPSHOT'; end if;
  return new;
end;
$$;
revoke all on function public.set_job_owner() from public, anon, authenticated;
create trigger set_job_owner before insert or update of snapshot_id, user_id on public.analysis_jobs for each row execute function public.set_job_owner();

create function public.reserve_repository_import() returns uuid
language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); ticket uuid; user_count integer; global_count integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then raise exception 'UNAUTHENTICATED'; end if;
  -- Serializes only the short quota transaction, never GitHub network work.
  perform pg_advisory_xact_lock(74012001);
  delete from codeatlas_private.import_tickets where expires_at < now();
  delete from codeatlas_private.import_budgets where started_at < now() - interval '2 hours';
  select attempts into user_count from codeatlas_private.import_budgets where bucket = caller::text and started_at > now() - interval '1 hour';
  select attempts into global_count from codeatlas_private.import_budgets where bucket = 'global' and started_at > now() - interval '1 hour';
  if coalesce(user_count,0) >= 5 or coalesce(global_count,0) >= 20 then raise exception 'IMPORT_RATE_LIMIT'; end if;
  insert into codeatlas_private.import_budgets(bucket, started_at, attempts) values (caller::text, now(), 1), ('global', now(), 1)
    on conflict (bucket) do update set attempts = case when codeatlas_private.import_budgets.started_at <= now() - interval '1 hour' then 1 else codeatlas_private.import_budgets.attempts + 1 end,
      started_at = case when codeatlas_private.import_budgets.started_at <= now() - interval '1 hour' then now() else codeatlas_private.import_budgets.started_at end;
  insert into codeatlas_private.import_tickets(user_id) values (caller) returning id into ticket;
  return ticket;
end;
$$;

-- A queue request is NOT trusted scan evidence. Direct RPC callers can supply
-- metadata; a future worker MUST revalidate visibility, repo ID and pinned SHA
-- before downloading. This RPC can only enqueue caller-owned, bounded work.
create function public.import_repository(p_ticket uuid, p_github_repo_id bigint, p_owner text, p_repo text, p_default_branch text, p_commit_sha text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); project uuid; snapshot uuid; job uuid; snapshot_status text; ticket_user uuid;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then raise exception 'UNAUTHENTICATED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 74012002));
  delete from codeatlas_private.import_tickets where id = p_ticket and user_id = caller and expires_at >= now() returning user_id into ticket_user;
  if ticket_user is null then raise exception 'INVALID_IMPORT_TICKET'; end if;
  if p_github_repo_id is null or p_github_repo_id <= 0 or p_github_repo_id > 9007199254740991
    or p_owner is null or p_owner !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'
    or p_repo is null or p_repo !~ '^[A-Za-z0-9_.-]{1,100}$' or p_repo in ('.','..')
    or p_default_branch is null or char_length(p_default_branch) not between 1 and 255
    or p_commit_sha is null or p_commit_sha !~ '^[a-f0-9]{40}$' then raise exception 'INVALID_REPOSITORY'; end if;

  select id into project from public.projects where user_id = caller and github_repo_id = p_github_repo_id;
  if project is not null then
    select id, status into snapshot, snapshot_status from public.snapshots where project_id = project and commit_sha = p_commit_sha and analyzer_version = 'js-ts-v1';
    if snapshot is not null and snapshot_status in ('queued','running','succeeded') then
      select id into job from public.analysis_jobs where snapshot_id = snapshot order by created_at desc, id limit 1;
      if job is not null then return jsonb_build_object('projectId',project,'snapshotId',snapshot,'jobId',job,'status',snapshot_status,'reused',true); end if;
    end if;
  end if;
  if exists(select 1 from public.analysis_jobs where user_id = caller and status in ('queued','running')) then raise exception 'ACTIVE_JOB_EXISTS'; end if;
  if project is null and (select count(*) from public.projects where user_id = caller) >= 20 then raise exception 'PROJECT_LIMIT'; end if;
  if project is not null and snapshot is null and (select count(*) from public.snapshots where project_id = project) >= 3 then raise exception 'SNAPSHOT_LIMIT'; end if;
  if snapshot is not null and (select count(*) from public.analysis_jobs where snapshot_id = snapshot) >= 3 then raise exception 'RETRY_LIMIT'; end if;
  if (select count(*) from public.analysis_jobs where status in ('queued','running')) >= 50 then raise exception 'GLOBAL_JOB_LIMIT'; end if;

  insert into public.projects(user_id,github_repo_id,owner,repo,default_branch) values(caller,p_github_repo_id,p_owner,p_repo,p_default_branch)
    on conflict (user_id,github_repo_id) do update set owner=excluded.owner,repo=excluded.repo,default_branch=excluded.default_branch returning id into project;
  insert into public.snapshots(project_id,commit_sha,analyzer_version) values(project,p_commit_sha,'js-ts-v1')
    on conflict (project_id,commit_sha,analyzer_version) do update set status='queued',coverage='{}'::jsonb returning id into snapshot;
  insert into public.analysis_jobs(snapshot_id) values(snapshot) returning id into job;
  return jsonb_build_object('projectId',project,'snapshotId',snapshot,'jobId',job,'status','queued','reused',false);
end;
$$;

create function public.cancel_analysis_job(p_job_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); job_status text; snapshot uuid;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then raise exception 'UNAUTHENTICATED'; end if;
  select j.status,j.snapshot_id into job_status,snapshot from public.analysis_jobs j
    join public.snapshots s on s.id=j.snapshot_id join public.projects p on p.id=s.project_id
    where j.id=p_job_id and p.user_id=caller for update of j;
  if job_status is null then return false; end if;
  if job_status = 'queued' then
    update public.analysis_jobs set status='cancelled',cancel_requested=true where id=p_job_id;
    update public.snapshots set status='cancelled' where id=snapshot and status='queued';
  elsif job_status = 'running' then
    update public.analysis_jobs set cancel_requested=true where id=p_job_id;
  end if;
  return true;
end;
$$;

revoke all on function public.reserve_repository_import(), public.import_repository(uuid,bigint,text,text,text,text), public.cancel_analysis_job(uuid) from public, anon;
grant execute on function public.reserve_repository_import(), public.import_repository(uuid,bigint,text,text,text,text), public.cancel_analysis_job(uuid) to authenticated;
commit;
