-- Apply once, only after verifying a backup. No changes to existing rows.
begin;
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
commit;
