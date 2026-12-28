-- NewVacancy | AI automation | Supabase SQL Editor
-- Fresh installation of migrations 031, 032 and 033. Run the entire file once.
-- Verify a database backup first. Do not also run the three individual migrations.
-- No API keys are required here. No content is published and no existing jobs are deleted.
-- This revokes DELETE on jobs for public, anon and authenticated roles.
begin;
set local lock_timeout = '5s';

-- Check the existing app schema before installing. Fail without partial changes.
do $preflight$
declare missing text;
begin
  if to_regclass('public.automation_settings') is not null
     or to_regclass('public.automation_sources') is not null then
    raise exception 'Automation is already installed or partially installed. Check installed migrations before proceeding.';
  end if;
  select string_agg(req.tbl || '.' || col.name, ', ' order by req.tbl,col.name)
  into missing
  from (values
    ('profiles','id'),
    ('jobs','id slug title organization category location salary_range last_date apply_url source_url source_name job_description status is_active employment_type work_mode experience_min experience_max updated_at apply_deadline'),
    ('news','id title summary category source_url source_name is_active'),
    ('affiliates','id name description category redirect_url is_active updated_at')
  ) as req(tbl,cols)
  cross join lateral unnest(string_to_array(req.cols,' ')) as col(name)
  where not exists (
    select 1 from information_schema.columns c
    where c.table_schema='public' and c.table_name=req.tbl and c.column_name=col.name
  );
  if missing is not null then
    raise exception 'Missing required NewVacancy columns: %', missing;
  end if;
end $preflight$;

-- 031_ai_automation.sql
-- Apply once, only after verifying a backup. No changes to existing rows.
create table public.automation_settings (
  id int primary key default 1 check (id = 1),
  provider text not null default 'groq' check (provider in ('groq','ollama')),
  model text not null default 'openai/gpt-oss-120b' check (length(model) between 1 and 100),
  daily_cap int not null default 50 check (daily_cap between 0 and 10000),
  paused boolean not null default true,
  auto_publish_jobs boolean not null default false,
  auto_publish_news boolean not null default false,
  auto_publish_offers boolean not null default false
);
insert into public.automation_settings default values;
create table public.automation_usage (
  day date primary key, calls int not null default 0
);
create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  task text not null check (task in ('import','expire')),
  state text not null default 'queued' check (state in ('queued','running','done','failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result jsonb
);
create unique index automation_pending on public.automation_runs(task) where finished_at is null;
create table public.automation_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  task text not null, code text not null, source text
);
-- Keep drafts out of public tables, views, search, alerts and digests.
create table public.automation_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('jobs','news','offers')),
  source text not null,
  source_url text not null,
  fingerprint text not null,
  payload jsonb not null,
  status text not null default 'draft' check (status in ('draft','published','rejected')),
  created_at timestamptz not null default now(),
  revision int not null default 1,
  reviewed_by uuid, reviewed_at timestamptz, published_id uuid,
  unique(kind,source_url), unique(kind,fingerprint)
);
create index automation_review on public.automation_items(status,created_at);
do $$
declare t text;
begin
  foreach t in array array['automation_settings','automation_usage','automation_items','automation_runs','automation_errors'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select,insert,update on public.%I to service_role',t);
  end loop;
end $$;
alter table public.jobs add column if not exists last_link_checked_at timestamptz,
  add column if not exists deactivated_reason text;
revoke delete on public.jobs from public,anon,authenticated;
alter table public.news add column if not exists ai_generated boolean default false;
alter table public.affiliates add column if not exists source_url text,
  add column if not exists checked_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists is_free_tool boolean default false;

-- Count attempts including retries across restarts and simultaneous requests.
create function public.reserve_automation_call(expected_provider text, expected_model text)
returns boolean language plpgsql security invoker set search_path = public as $$
declare s automation_settings;
begin
  select * into strict s from automation_settings where id=1 for update;
  if s.paused or s.daily_cap=0 or s.provider<>expected_provider or s.model<>expected_model then return false; end if;
  insert into automation_usage(day,calls) values ((now() at time zone 'Asia/Kolkata')::date,1)
  on conflict(day) do update set calls=automation_usage.calls+1 where automation_usage.calls<s.daily_cap;
  return found;
end $$;
revoke execute on function public.reserve_automation_call(text,text) from public,anon,authenticated;
grant execute on function public.reserve_automation_call(text,text) to service_role;

-- Lock the revision being reviewed and insert the published row in one transaction.
create function public.review_automation_item(item_id uuid, expected_revision int, decision text,
  body jsonb, reviewer uuid, new_fingerprint text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare i automation_items; s automation_settings; target uuid;
begin
  select * into strict i from automation_items where id=item_id for update;
  if i.status<>'draft' or i.revision<>expected_revision or decision not in ('publish','reject','save') then
    raise exception 'Stale review' using errcode='40001';
  end if;
  if reviewer is null then
    select * into strict s from automation_settings where id=1 for share;
    if s.paused or decision<>'publish' or i.revision<>1 or i.payload<>body or
       not (case i.kind when 'jobs' then s.auto_publish_jobs when 'news' then s.auto_publish_news else s.auto_publish_offers end)
    then raise exception 'Automatic publishing disabled'; end if;
  end if;
  if decision='publish' then
    if i.kind='jobs' then
      if (body->>'last_date')::date < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Expired'; end if;
      if exists(select 1 from jobs where source_url=i.source_url or apply_url=i.source_url or
          (lower(title)=lower(body->>'title') and lower(organization)=lower(body->>'organization') and is_active))
      then raise unique_violation; end if;
      insert into jobs(slug,title,organization,category,location,salary_range,last_date,apply_url,source_url,
        source_name,job_description,status,is_active,employment_type,work_mode,experience_min,experience_max)
      values('job-' || i.id::text,body->>'title',body->>'organization',body->>'category',body->>'location',body->>'salary_range',
        (body->>'last_date')::date,i.source_url,i.source_url,i.source,body->>'job_description',
        'published',true,null,null,null,null) returning id into target;
    elsif i.kind='news' then
      if exists(select 1 from news where source_url=i.source_url or lower(title)=lower(body->>'title'))
      then raise unique_violation; end if;
      insert into news(title,summary,category,source_url,source_name,ai_generated,is_active)
      values(body->>'title',body->>'summary',body->>'category',i.source_url,i.source,true,true) returning id into target;
    else
      if (body->>'expires_at')::timestamptz <= now() then raise exception 'Expired'; end if;
      if exists(select 1 from affiliates where redirect_url=i.source_url or source_url=i.source_url)
      then raise unique_violation; end if;
      insert into affiliates(name,description,category,source_url,redirect_url,checked_at,expires_at,is_free_tool,is_active)
      values(body->>'name',body->>'description',body->>'category',i.source_url,i.source_url,
        (body->>'checked_at')::timestamptz,(body->>'expires_at')::timestamptz,(body->>'is_free_tool')::boolean,true)
      returning id into target;
    end if;
  end if;
  update automation_items set payload=body, fingerprint=new_fingerprint, revision=revision+1,
    status=case decision when 'publish' then 'published' when 'reject' then 'rejected' else 'draft' end,
    reviewed_by=reviewer, reviewed_at=now(), published_id=target where id=item_id;
  return target;
end $$;
revoke execute on function public.review_automation_item(uuid,int,text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.review_automation_item(uuid,int,text,jsonb,uuid,text) to service_role;

-- 032_openrouter_free.sql
-- Apply after 031. Preserve intentional overrides, pause, publishing flags and quotas.
alter table public.automation_settings
  drop constraint automation_settings_provider_check,
  alter column provider set default 'openrouter',
  alter column model set default 'prime-intellect/intellect-4:free',
  add constraint automation_settings_provider_check check (provider in ('openrouter','groq','ollama')),
  add constraint automation_openrouter_free check (
    provider <> 'openrouter' or model ~ '^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+:free$'
  );
update public.automation_settings
set provider = default, model = default
where id = 1 and provider = 'groq' and model = 'openai/gpt-oss-120b';

-- 033_automation_job_sources.sql
-- Job source allowlist for the admin configured public feed importer.
create table public.automation_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  category text not null check (category in ('private','govt')),
  format text not null check (format in ('rss','json','greenhouse','lever')),
  url text not null check (length(url) between 10 and 2000),
  terms text not null check (length(terms) between 10 and 2000),
  hosts text[] not null check (cardinality(hosts) between 1 and 10),
  organization text check (organization is null or length(organization) between 1 and 160),
  official boolean not null default false,
  reuse_allowed boolean not null default false,
  enabled boolean not null default false,
  last_checked_at timestamptz,
  last_count int,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(url)
);
alter table public.automation_sources enable row level security;
revoke all on public.automation_sources from public,anon,authenticated;
grant select,insert,update on public.automation_sources to service_role;

-- Reload the Supabase REST schema cache when the transaction commits.
notify pgrst, 'reload schema';
commit;

-- Expected: openrouter, prime-intellect/intellect-4:free, 50, true, three false flags, 6 and 2.
select provider, model, daily_cap, paused,
       auto_publish_jobs, auto_publish_news, auto_publish_offers,
       (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relkind='r' and c.relrowsecurity
           and c.relname in ('automation_settings','automation_usage','automation_runs',
                             'automation_items','automation_errors','automation_sources')) as protected_tables,
       (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname in ('reserve_automation_call','review_automation_item')
           and has_function_privilege('service_role',p.oid,'execute')
           and not has_function_privilege('anon',p.oid,'execute')
           and not has_function_privilege('authenticated',p.oid,'execute')) as restricted_functions
from public.automation_settings where id=1;
