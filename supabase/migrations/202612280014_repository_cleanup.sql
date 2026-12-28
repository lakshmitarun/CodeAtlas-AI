-- Explicit owner-confirmed deletion. Never grant direct table DELETE to web roles.
begin;

create or replace function public.project_snapshot_history(p_project uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare caller uuid:=auth.uid(); latest uuid; total integer; items jsonb;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from public.projects where id=p_project and user_id=caller) then raise exception 'NOT_FOUND'; end if;
  if p_offset is null or p_offset<0 or p_offset>10000 or p_offset%50<>0 then raise exception 'INVALID_INPUT'; end if;
  select id into latest from public.snapshots where project_id=p_project and status='succeeded' order by created_at desc,id desc limit 1;
  select count(*) into total from public.snapshots where project_id=p_project;
  select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]'::jsonb) into items from (
    select s.id,s.created_at,jsonb_build_object('id',s.id,'commitSha',s.commit_sha,'analyzerVersion',s.analyzer_version,'status',s.status,
      'createdAt',s.created_at,'files',case when s.coverage->>'eligible_files' ~ '^[0-9]{1,4}$' then (s.coverage->>'eligible_files')::integer else 0 end,
      'activeJobId',(select j.id from public.analysis_jobs j where j.snapshot_id=s.id and j.status in ('queued','running') order by j.created_at desc,j.id desc limit 1),
      'isLatestCompleted',coalesce(s.id=latest,false),
      'canDelete',s.status in ('succeeded','failed','cancelled') and s.id is distinct from latest and not exists(select 1 from public.analysis_jobs j where j.snapshot_id=s.id and j.status in ('queued','running'))) as row_data
    from public.snapshots s where s.project_id=p_project order by s.created_at desc,s.id desc limit 50 offset p_offset
  ) rows;
  return jsonb_build_object('projectId',p_project,'total',total,'offset',p_offset,'hasMore',p_offset+50<total,'latestCompletedId',latest,'snapshots',items);
end;
$$;

create or replace function public.delete_project_snapshots(p_project uuid,p_snapshots uuid[],p_confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); repository record; latest uuid; removed integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'UNAUTHENTICATED'; end if;
  -- Same owner mutex as import_repository: quota counts and cleanup serialize.
  perform pg_advisory_xact_lock(hashtextextended(caller::text,74012002));
  select owner,repo into repository from public.projects where id=p_project and user_id=caller for update;
  if repository.owner is null then raise exception 'NOT_FOUND'; end if;
  if p_confirmation is distinct from repository.owner||'/'||repository.repo then raise exception 'CONFIRMATION_REQUIRED'; end if;
  if p_snapshots is null or cardinality(p_snapshots) not between 1 and 50 or array_position(p_snapshots,null) is not null
    or cardinality(p_snapshots)<>(select count(distinct value) from unnest(p_snapshots) value) then raise exception 'INVALID_SELECTION'; end if;
  -- Workers lock jobs before publishing snapshots. Take the same job-first order
  -- before checking current status; a completed/claimed job cannot race deletion.
  perform j.id from public.analysis_jobs j join public.snapshots s on s.id=j.snapshot_id where s.project_id=p_project order by j.id for update of j;
  if (select count(*) from public.snapshots where project_id=p_project and id=any(p_snapshots))<>cardinality(p_snapshots) then raise exception 'NOT_FOUND'; end if;
  if exists(select 1 from public.snapshots s where s.project_id=p_project and s.id=any(p_snapshots) and
      (s.status in ('queued','running') or exists(select 1 from public.analysis_jobs j where j.snapshot_id=s.id and j.status in ('queued','running')))) then raise exception 'SNAPSHOT_BUSY'; end if;
  select id into latest from public.snapshots where project_id=p_project and status='succeeded' order by created_at desc,id desc limit 1;
  if latest=any(p_snapshots) then raise exception 'LATEST_SNAPSHOT_PROTECTED'; end if;
  delete from public.snapshots where project_id=p_project and id=any(p_snapshots);
  get diagnostics removed=row_count;
  return jsonb_build_object('projectId',p_project,'deletedCount',removed,'remainingCount',(select count(*) from public.snapshots where project_id=p_project));
end;
$$;

create or replace function public.delete_repository_project(p_project uuid,p_confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); repository record; total integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'UNAUTHENTICATED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text,74012002));
  select owner,repo into repository from public.projects where id=p_project and user_id=caller for update;
  if repository.owner is null then raise exception 'NOT_FOUND'; end if;
  if p_confirmation is distinct from repository.owner||'/'||repository.repo then raise exception 'CONFIRMATION_REQUIRED'; end if;
  perform j.id from public.analysis_jobs j join public.snapshots s on s.id=j.snapshot_id where s.project_id=p_project order by j.id for update of j;
  select count(*) into total from public.snapshots where project_id=p_project;
  -- Fence old capabilities before cascading. A late heartbeat/publication sees
  -- LEASE_LOST, and finish_analysis_job cannot recreate a removed job or snapshot.
  update public.analysis_jobs j set status='cancelled',cancel_requested=true,lease_token=null,lease_until=null,deadline_at=null,finished_at=now()
    from public.snapshots s where s.id=j.snapshot_id and s.project_id=p_project and j.status in ('queued','running');
  delete from public.projects where id=p_project and user_id=caller;
  return jsonb_build_object('projectId',p_project,'deleted',true,'deletedSnapshots',total);
end;
$$;

revoke all on function public.project_snapshot_history(uuid,integer),public.delete_project_snapshots(uuid,uuid[],text),public.delete_repository_project(uuid,text) from public,anon,authenticated,codeatlas_worker;
grant execute on function public.project_snapshot_history(uuid,integer),public.delete_project_snapshots(uuid,uuid[],text),public.delete_repository_project(uuid,text) to authenticated;
commit;
