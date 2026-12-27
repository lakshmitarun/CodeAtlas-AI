-- Run once after migration 003. Existing completed snapshots remain unchanged.
-- Reimport the repository to create a v2 snapshot for the same commit.
begin;
create or replace function public.import_repository(p_ticket uuid, p_github_repo_id bigint, p_owner text, p_repo text, p_default_branch text, p_commit_sha text)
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
    select id, status into snapshot, snapshot_status from public.snapshots where project_id = project and commit_sha = p_commit_sha and analyzer_version = 'js-ts-v2';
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
  insert into public.snapshots(project_id,commit_sha,analyzer_version) values(project,p_commit_sha,'js-ts-v2')
    on conflict (project_id,commit_sha,analyzer_version) do update set status='queued',coverage='{}'::jsonb returning id into snapshot;
  insert into public.analysis_jobs(snapshot_id) values(snapshot) returning id into job;
  return jsonb_build_object('projectId',project,'snapshotId',snapshot,'jobId',job,'status','queued','reused',false);
end;
$$;

create or replace function public.publish_analysis_result(p_job uuid,p_token uuid,p_result jsonb) returns boolean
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
        (entry->>'line_start')::integer,(entry->>'line_end')::integer,entry->>'message',entry->>'remediation',(select analyzer_version from public.snapshots where id=item.snapshot_id));
  end loop;
  update public.snapshots set status='succeeded',coverage=p_result->'coverage' where id=item.snapshot_id;
  update public.analysis_jobs set status='succeeded',progress=100,error_code=null,lease_token=null,lease_until=null,deadline_at=null,finished_at=now() where id=p_job;
  return true;
end;
$$;


commit;
