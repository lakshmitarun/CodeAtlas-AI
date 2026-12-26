-- Run once after the foundation and repository-import migrations.
begin;
alter table public.analysis_jobs add column lease_token uuid;
alter table public.analysis_jobs add column deadline_at timestamptz;
alter table public.analysis_jobs add column next_attempt_at timestamptz not null default now();
alter table public.analysis_jobs add column finished_at timestamptz;
create index jobs_ready on public.analysis_jobs(status,next_attempt_at,created_at);
-- The lease capability is worker-only, even for the project's owner.
revoke select on public.analysis_jobs from authenticated;
grant select(id,snapshot_id,user_id,status,attempts,lease_until,heartbeat_at,progress,
  cancel_requested,error_code,created_at,next_attempt_at,finished_at) on public.analysis_jobs to authenticated;

-- No password is generated or stored in source. Enable this restricted login
-- separately with a generated password; see docs/analysis-worker.md.
create role codeatlas_runner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant codeatlas_worker to codeatlas_runner;
do $$ begin execute format('grant connect on database %I to codeatlas_runner',current_database()); end $$;

-- Workers now write exclusively through lease-checked functions.
revoke insert,update,delete on public.snapshots,public.analysis_jobs,public.repository_files,
  public.code_symbols,public.dependencies,public.findings,public.fix_suggestions from codeatlas_worker;

create function public.claim_analysis_job() returns jsonb
language plpgsql security definer set search_path='' as $$
declare item record; claimed record; token uuid := gen_random_uuid();
begin
  for item in select id,snapshot_id,attempts,cancel_requested from public.analysis_jobs
    where status='running' and (lease_until <= now() or deadline_at <= now()) for update skip locked limit 50 loop
    update public.analysis_jobs set status=case when item.cancel_requested then 'cancelled' when item.attempts < 3 then 'queued' else 'failed' end,
      error_code=case when item.cancel_requested then null else 'LEASE_EXPIRED' end,
      lease_token=null,lease_until=null,deadline_at=null,
      next_attempt_at=now()+interval '15 seconds',finished_at=case when item.cancel_requested or item.attempts >= 3 then now() else null end
      where id=item.id;
    update public.snapshots set status=case when item.cancel_requested then 'cancelled' when item.attempts < 3 then 'queued' else 'failed' end
      where id=item.snapshot_id and status <> 'succeeded';
  end loop;
  select j.id,j.snapshot_id,s.commit_sha,s.analyzer_version,p.owner,p.repo,p.github_repo_id into claimed
    from public.analysis_jobs j join public.snapshots s on s.id=j.snapshot_id join public.projects p on p.id=s.project_id
    where j.status='queued' and not j.cancel_requested and j.attempts < 3 and j.next_attempt_at <= now() and s.status <> 'succeeded'
    order by j.created_at,j.id for update of j skip locked limit 1;
  if claimed.id is null then return null; end if;
  update public.analysis_jobs set status='running',attempts=attempts+1,progress=1,error_code=null,
    lease_token=token,lease_until=now()+interval '30 seconds',heartbeat_at=now(),deadline_at=now()+interval '120 seconds',finished_at=null where id=claimed.id;
  update public.snapshots set status='running' where id=claimed.snapshot_id and status <> 'succeeded';
  return jsonb_build_object('jobId',claimed.id,'snapshotId',claimed.snapshot_id,'leaseToken',token,
    'owner',claimed.owner,'repo',claimed.repo,'githubRepoId',claimed.github_repo_id::text,'commitSha',claimed.commit_sha,
    'analyzerVersion',claimed.analyzer_version,'deadlineAt',now()+interval '120 seconds');
end;
$$;

create function public.heartbeat_analysis_job(p_job uuid,p_token uuid,p_progress integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare cancelled boolean;
begin
  update public.analysis_jobs set heartbeat_at=now(),lease_until=least(deadline_at,now()+interval '30 seconds'),
    progress=greatest(progress,least(99,greatest(1,p_progress)))
    where id=p_job and lease_token=p_token and status='running' and lease_until > now() and deadline_at > now()
    returning cancel_requested into cancelled;
  if cancelled is null then raise exception 'LEASE_LOST'; end if;
  return jsonb_build_object('cancelRequested',cancelled);
end;
$$;

create function public.finish_analysis_job(p_job uuid,p_token uuid,p_error text,p_retryable boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare item record; final_status text;
begin
  select * into item from public.analysis_jobs where id=p_job and lease_token=p_token and status='running' for update;
  if item.id is null then return false; end if;
  if p_error is null or p_error !~ '^[A-Z0-9_]{1,64}$' then raise exception 'INVALID_ERROR_CODE'; end if;
  final_status := case when item.cancel_requested then 'cancelled' when p_retryable and item.attempts < 3 then 'queued' else 'failed' end;
  update public.analysis_jobs set status=final_status,error_code=case when item.cancel_requested then null else p_error end,
    lease_token=null,lease_until=null,deadline_at=null,
    next_attempt_at=now()+make_interval(secs => least(300,15*power(2,item.attempts)::integer)+(random()*5)::integer),
    finished_at=case when final_status='queued' then null else now() end where id=p_job;
  update public.snapshots set status=final_status where id=item.snapshot_id and status <> 'succeeded';
  return true;
end;
$$;

create function public.publish_analysis_result(p_job uuid,p_token uuid,p_result jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare item record; entry jsonb; file_id uuid; target_id uuid;
begin
  select * into item from public.analysis_jobs where id=p_job and lease_token=p_token and status='running'
    and lease_until > now() and deadline_at > now() for update;
  if item.id is null then raise exception 'LEASE_LOST'; end if;
  if item.cancel_requested then raise exception 'CANCEL_REQUESTED'; end if;
  if exists(select 1 from public.snapshots where id=item.snapshot_id and status='succeeded') then raise exception 'SNAPSHOT_ALREADY_COMPLETE'; end if;
  if p_result is null or octet_length(p_result::text) > 8388608
    or jsonb_typeof(p_result->'files') is distinct from 'array' or jsonb_typeof(p_result->'symbols') is distinct from 'array'
    or jsonb_typeof(p_result->'dependencies') is distinct from 'array' or jsonb_typeof(p_result->'findings') is distinct from 'array'
    or jsonb_typeof(p_result->'coverage') is distinct from 'object' then raise exception 'INVALID_RESULT'; end if;
  if jsonb_array_length(p_result->'files') not between 1 and 1000 or jsonb_array_length(p_result->'symbols') > 20000
    or jsonb_array_length(p_result->'dependencies') > 20000 or jsonb_array_length(p_result->'findings') > 5000 then raise exception 'INVALID_RESULT'; end if;
  -- No source text is stored. Every row belongs to this leased snapshot.
  delete from public.repository_files where snapshot_id=item.snapshot_id;
  for entry in select value from jsonb_array_elements(p_result->'files') loop
    insert into public.repository_files(snapshot_id,path,language,content_hash,size_bytes,line_count)
      values(item.snapshot_id,entry->>'path',entry->>'language',entry->>'content_hash',(entry->>'size_bytes')::integer,(entry->>'line_count')::integer);
  end loop;
  for entry in select value from jsonb_array_elements(p_result->'symbols') loop
    select id into file_id from public.repository_files where snapshot_id=item.snapshot_id and path=entry->>'path';
    insert into public.code_symbols(file_id,kind,name,start_line,end_line)
      values(file_id,entry->>'kind',entry->>'name',(entry->>'start_line')::integer,(entry->>'end_line')::integer);
  end loop;
  for entry in select value from jsonb_array_elements(p_result->'dependencies') loop
    select id into file_id from public.repository_files where snapshot_id=item.snapshot_id and path=entry->>'source_path';
    select id into target_id from public.repository_files where snapshot_id=item.snapshot_id and path=entry->>'target_path';
    insert into public.dependencies(snapshot_id,source_file_id,target_file_id,kind,confidence,evidence_path,evidence_line)
      values(item.snapshot_id,file_id,target_id,entry->>'kind',entry->>'confidence',entry->>'source_path',(entry->>'evidence_line')::integer);
  end loop;
  for entry in select value from jsonb_array_elements(p_result->'findings') loop
    select id into file_id from public.repository_files where snapshot_id=item.snapshot_id and path=entry->>'path';
    insert into public.findings(snapshot_id,file_id,rule_id,severity,confidence,category,line_start,line_end,message,remediation,analyzer_version)
      values(item.snapshot_id,file_id,entry->>'rule_id',entry->>'severity',entry->>'confidence',entry->>'category',
        (entry->>'line_start')::integer,(entry->>'line_end')::integer,entry->>'message',entry->>'remediation','js-ts-v1');
  end loop;
  update public.snapshots set status='succeeded',coverage=p_result->'coverage' where id=item.snapshot_id;
  update public.analysis_jobs set status='succeeded',progress=100,error_code=null,lease_token=null,lease_until=null,deadline_at=null,finished_at=now() where id=p_job;
  return true;
end;
$$;

revoke all on function public.claim_analysis_job(),public.heartbeat_analysis_job(uuid,uuid,integer),
  public.finish_analysis_job(uuid,uuid,text,boolean),public.publish_analysis_result(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_analysis_job(),public.heartbeat_analysis_job(uuid,uuid,integer),
  public.finish_analysis_job(uuid,uuid,text,boolean),public.publish_analysis_result(uuid,uuid,jsonb) to codeatlas_worker;
commit;
