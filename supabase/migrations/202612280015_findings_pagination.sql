-- Read-only, snapshot-wide filtering and stable 50-row pagination under RLS.
begin;
create or replace function public.snapshot_findings_page(p_snapshot uuid,p_search text default '',p_severity text default 'all',p_confidence text default 'all',p_sort text default 'severity',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare caller uuid:=auth.uid(); snapshot record; result jsonb; total integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'UNAUTHENTICATED'; end if;
  select s.id,s.commit_sha,s.status into snapshot from public.snapshots s join public.projects p on p.id=s.project_id where s.id=p_snapshot and p.user_id=caller;
  if snapshot.id is null then raise exception 'NOT_FOUND'; end if;
  if snapshot.status<>'succeeded' then raise exception 'ANALYSIS_NOT_COMPLETE'; end if;
  if p_search is null or char_length(p_search)>200 or p_search ~ '[[:cntrl:]]' or p_severity is null or p_severity not in ('all','critical','high','medium','low','info')
    or p_confidence is null or p_confidence not in ('all','high','medium','low') or p_sort is null or p_sort not in ('severity','file','rule')
    or p_offset is null or p_offset<0 or p_offset>4950 or p_offset%50<>0 then raise exception 'INVALID_FILTERS'; end if;
  p_search:=btrim(p_search);
  select count(*) into total from public.findings where snapshot_id=p_snapshot;
  if total>5000 then raise exception 'FINDINGS_LIMIT'; end if;
  with matching as materialized (
    select f.*,r.path from public.findings f join public.repository_files r on r.id=f.file_id and r.snapshot_id=f.snapshot_id
    where f.snapshot_id=p_snapshot and (p_severity='all' or f.severity=p_severity) and (p_confidence='all' or f.confidence=p_confidence)
      -- Literal, case-insensitive substring search. User input is not SQL,
      -- a regular expression, a LIKE wildcard or a PostgREST filter expression.
      and (p_search='' or strpos(lower(r.path||' '||f.rule_id||' '||f.message||' '||f.category),lower(p_search))>0)
  ), page as (
    select *,case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end as severity_order from matching
    order by case when p_sort='severity' then case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end else 0 end,
      (case when p_sort='rule' then rule_id else '' end) collate "C",path collate "C",line_start,id limit 50 offset p_offset
  )
  select jsonb_build_object('snapshotId',snapshot.id,'commitSha',snapshot.commit_sha,'total',(select count(*) from matching),'unfilteredTotal',total,'offset',p_offset,'pageSize',50,
    'hasMore',p_offset+(select count(*) from page)<(select count(*) from matching),
    'filters',jsonb_build_object('search',p_search,'severity',p_severity,'confidence',p_confidence,'sort',p_sort),
    'findings',coalesce((select jsonb_agg(jsonb_build_object('id',id,'fileId',file_id,'path',path,'ruleId',rule_id,'severity',severity,'confidence',confidence,'category',category,
      'lineStart',line_start,'lineEnd',line_end,'message',message,'remediation',remediation)
      order by case when p_sort='severity' then severity_order else 0 end,(case when p_sort='rule' then rule_id else '' end) collate "C",path collate "C",line_start,id) from page),'[]'::jsonb)) into result;
  return result;
end;
$$;
revoke all on function public.snapshot_findings_page(uuid,text,text,text,text,integer) from public,anon,authenticated,codeatlas_worker;
grant execute on function public.snapshot_findings_page(uuid,text,text,text,text,integer) to authenticated;
commit;
