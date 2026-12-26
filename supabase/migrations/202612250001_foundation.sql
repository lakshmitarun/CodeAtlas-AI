-- Apply to a Supabase database. Auth roles/schema are supplied by Supabase.
begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 100),
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  github_repo_id bigint not null check (github_repo_id > 0),
  owner text not null check (owner ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  repo text not null check (repo ~ '^[A-Za-z0-9_.-]{1,100}$' and repo not in ('.', '..')),
  default_branch text not null check (char_length(default_branch) between 1 and 255),
  created_at timestamptz not null default now(),
  unique (user_id, github_repo_id)
);

create table public.snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  commit_sha text not null check (commit_sha ~ '^[a-f0-9]{40}$'),
  analyzer_version text not null check (char_length(analyzer_version) between 1 and 100),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
  coverage jsonb not null default '{}'::jsonb check (jsonb_typeof(coverage) = 'object'),
  created_at timestamptz not null default now(),
  unique (project_id, commit_sha, analyzer_version)
);

create table public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  lease_until timestamptz,
  heartbeat_at timestamptz,
  cancel_requested boolean not null default false,
  progress integer not null default 0 check (progress between 0 and 100),
  error_code text check (error_code ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz not null default now(),
  check (status <> 'running' or lease_until is not null)
);
create unique index one_active_job_per_snapshot on public.analysis_jobs(snapshot_id) where status in ('queued','running');
create index jobs_claim on public.analysis_jobs(status, lease_until, created_at);

create table public.repository_files (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  path text not null check (char_length(path) between 1 and 1024 and path !~ '(^/|\\|(^|/)\.\.(/|$)|^[A-Za-z]:)'),
  language text not null check (language in ('javascript','typescript','jsx','tsx','json','sql','other')),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  size_bytes integer not null check (size_bytes between 0 and 262144),
  line_count integer not null check (line_count >= 0),
  unique (snapshot_id, path),
  unique (id, snapshot_id)
);

create table public.code_symbols (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.repository_files(id) on delete cascade,
  kind text not null,
  name text not null check (char_length(name) between 1 and 1024),
  start_line integer not null check (start_line > 0),
  end_line integer not null check (end_line >= start_line)
);
create index symbols_file on public.code_symbols(file_id);

create table public.dependencies (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  source_file_id uuid not null,
  target_file_id uuid not null,
  kind text not null,
  confidence text not null check (confidence in ('high','medium','low')),
  evidence_path text not null,
  evidence_line integer not null check (evidence_line > 0),
  foreign key (source_file_id, snapshot_id) references public.repository_files(id, snapshot_id) on delete cascade,
  foreign key (target_file_id, snapshot_id) references public.repository_files(id, snapshot_id) on delete cascade
);
create index dependencies_source on public.dependencies(snapshot_id, source_file_id);
create index dependencies_target on public.dependencies(snapshot_id, target_file_id);

create table public.findings (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  file_id uuid not null,
  rule_id text not null,
  severity text not null check (severity in ('info','low','medium','high','critical')),
  confidence text not null check (confidence in ('high','medium','low')),
  category text not null,
  line_start integer not null check (line_start > 0),
  line_end integer not null check (line_end >= line_start),
  message text not null,
  remediation text not null,
  analyzer_version text not null,
  foreign key (file_id, snapshot_id) references public.repository_files(id, snapshot_id) on delete cascade,
  unique (id, snapshot_id)
);
create index findings_snapshot_severity on public.findings(snapshot_id, severity);

create table public.fix_suggestions (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null,
  snapshot_id uuid not null references public.snapshots(id) on delete cascade,
  patch text not null check (octet_length(patch) <= 65536),
  explanation text not null,
  status text not null default 'proposed' check (status in ('proposed','reviewed','dismissed')),
  created_at timestamptz not null default now(),
  foreign key (finding_id, snapshot_id) references public.findings(id, snapshot_id) on delete cascade
);
create index fixes_finding on public.fix_suggestions(finding_id);
create index fixes_snapshot on public.fix_suggestions(snapshot_id);

create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index chats_project on public.chat_sessions(project_id);
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null check (octet_length(content) <= 32768),
  citations jsonb not null default '[]'::jsonb check (jsonb_typeof(citations) = 'array'),
  created_at timestamptz not null default now()
);
create index messages_session on public.chat_messages(session_id, created_at);

-- Worker login provisioning is deliberately separate. Grant this NOLOGIN role
-- to a dedicated connection; never grant it to authenticator/anon/authenticated.
create role codeatlas_worker nologin noinherit nobypassrls;
grant usage on schema public to codeatlas_worker;

-- Remove Supabase default grants from every new application table.
revoke all on table public.profiles, public.projects, public.snapshots,
  public.analysis_jobs, public.repository_files, public.code_symbols,
  public.dependencies, public.findings, public.fix_suggestions,
  public.chat_sessions, public.chat_messages from public, anon, authenticated;

grant select on public.profiles, public.projects, public.snapshots,
  public.analysis_jobs, public.repository_files, public.code_symbols,
  public.dependencies, public.findings, public.fix_suggestions,
  public.chat_sessions, public.chat_messages to authenticated;
grant update (display_name) on public.profiles to authenticated;
-- Project creation, job enqueue, deletion/cancellation and AI writes are not
-- granted yet. Phase 2 must introduce validated, narrowly scoped server RPCs.
grant select on public.projects to codeatlas_worker;
grant select, insert, update, delete on public.snapshots, public.analysis_jobs,
  public.repository_files, public.code_symbols, public.dependencies,
  public.findings, public.fix_suggestions to codeatlas_worker;

alter table public.profiles enable row level security;
create policy own_profile on public.profiles to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
alter table public.projects enable row level security;
create policy own_project on public.projects for select to authenticated using (user_id = (select auth.uid()));
create policy worker_projects on public.projects for select to codeatlas_worker using (true);

-- Every descendant derives ownership from its authoritative parent.
alter table public.snapshots enable row level security;
create policy own_snapshot on public.snapshots for select to authenticated using (
  exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
);
alter table public.chat_sessions enable row level security;
create policy own_chat on public.chat_sessions for select to authenticated using (
  exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
);
alter table public.chat_messages enable row level security;
create policy own_message on public.chat_messages for select to authenticated using (
  exists (select 1 from public.chat_sessions s where s.id = session_id)
);
alter table public.code_symbols enable row level security;
create policy own_symbol on public.code_symbols for select to authenticated using (
  exists (select 1 from public.repository_files f where f.id = file_id)
);

do $$
declare target text;
begin
  foreach target in array array['analysis_jobs','repository_files','dependencies','findings','fix_suggestions'] loop
    execute format('alter table public.%I enable row level security', target);
    execute format('create policy owned_snapshot_read on public.%I for select to authenticated using (exists (select 1 from public.snapshots s where s.id = snapshot_id))', target);
  end loop;
  foreach target in array array['snapshots','analysis_jobs','repository_files','code_symbols','dependencies','findings','fix_suggestions'] loop
    execute format('create policy worker_access on public.%I to codeatlas_worker using (true) with check (true)', target);
  end loop;
  foreach target in array array['profiles','projects','snapshots','analysis_jobs','repository_files','code_symbols','dependencies','findings','fix_suggestions','chat_sessions','chat_messages'] loop
    execute format('create policy deny_anonymous_accounts on public.%I as restrictive to authenticated using (coalesce((select auth.jwt()) ->> ''is_anonymous'', ''false'') <> ''true'')', target);
  end loop;
end $$;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id) values (new.id);
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
-- Include accounts created before this migration.
insert into public.profiles(id) select id from auth.users on conflict (id) do nothing;

commit;
