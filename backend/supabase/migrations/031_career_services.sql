-- Apply after 030. Service-only tables. No subscriptions, partner permissions or opt-ins are seeded.
begin;
alter table public.career_openings
  add column board text,
  add column external_id text,
  add column source_updated timestamptz,
  add column submission_allowed boolean not null default false,
  add constraint unique_board_job unique(board, external_id);

create table public.career_billing (
  user_id uuid primary key references public.career_students on delete cascade,
  customer text unique,
  subscription text unique,
  plan text check (plan in ('week','month','year')),
  status text not null default 'none',
  paid_until timestamptz,
  cancel_at_end boolean not null default false,
  checkout_id uuid,
  checkout_plan text,
  checkout_until timestamptz,
  consent_at timestamptz,
  revision uuid not null default gen_random_uuid()
);
create table public.career_stripe_events (
  event_id text primary key,
  processed_at timestamptz not null default now()
);
create table public.career_preferences (
  user_id uuid primary key references public.career_students on delete cascade,
  mode text not null default 'off' check (mode in ('off','review','auto')),
  board text,
  first_name text,
  last_name text,
  approved_email text,
  email_alerts boolean not null default false,
  student_version uuid not null,
  revision uuid not null default gen_random_uuid(),
  approved_at timestamptz
);
-- Never replay a send with an unknown outcome. Account + partner opening is unique.
create table public.career_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.career_students on delete cascade,
  job_id uuid not null references public.career_openings,
  student_version uuid not null,
  opening_version uuid not null,
  consent_version uuid not null,
  status text not null check (status in ('sending','submitted','uncertain')),
  created_at timestamptz not null default now(),
  receipt text,
  unique(user_id,job_id)
);
create table public.career_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.career_students on delete cascade,
  event_key text not null,
  message text not null,
  job_id uuid references public.career_openings on delete set null,
  created_at timestamptz not null default now(),
  unique(user_id,event_key)
);
create index career_events_recent on public.career_events(user_id,created_at desc);
alter table public.career_billing enable row level security;
alter table public.career_stripe_events enable row level security;
alter table public.career_preferences enable row level security;
alter table public.career_attempts enable row level security;
alter table public.career_events enable row level security;
revoke all on public.career_billing, public.career_stripe_events, public.career_preferences,
  public.career_attempts, public.career_events from public, anon, authenticated, service_role;
grant select on public.career_billing, public.career_stripe_events, public.career_preferences,
  public.career_attempts, public.career_events to service_role;
grant insert,update on public.career_events,public.career_openings,public.career_zips to service_role;
grant update(status,receipt) on public.career_attempts to service_role;

create function public.career_access(candidate uuid) returns boolean
language sql security definer set search_path = '' as $$
  select exists(select 1 from public.career_students s left join public.career_billing b using(user_id)
    where s.user_id=candidate and ((clock_timestamp() >= s.started_at and
      clock_timestamp() < s.started_at + interval '168 hours') or
      (b.status='active' and b.paid_until > clock_timestamp())));
$$;

-- A no-op source refresh must not replace the version that was reviewed.
create or replace function public.career_new_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new is distinct from old then new.revision := gen_random_uuid(); end if;
  return new;
end $$;

create function public.career_configure(candidate uuid, student_version uuid, settings jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  selected text := settings->>'mode';
  consent uuid := gen_random_uuid();
begin
  perform 1 from public.career_students where user_id=candidate and revision=student_version for update;
  if not found then return false; end if;
  if selected <> 'off' and (not public.career_access(candidate) or
    coalesce((settings->>'approved')::boolean,false) is not true or
    nullif(settings->>'email','') is null or nullif(settings->>'board','') is null or
    nullif(settings->>'first','') is null or nullif(settings->>'last','') is null) then return false; end if;
  insert into public.career_preferences(user_id,mode,board,first_name,last_name,approved_email,
    email_alerts,student_version,revision,approved_at)
  values (candidate,selected,settings->>'board',settings->>'first',settings->>'last',settings->>'email',
    coalesce((settings->>'alerts')::boolean,false),student_version,consent,
    case when selected<>'off' then now() end)
  on conflict (user_id) do update set mode=excluded.mode,board=excluded.board,first_name=excluded.first_name,
    last_name=excluded.last_name,approved_email=excluded.approved_email,email_alerts=excluded.email_alerts,
    student_version=excluded.student_version,revision=excluded.revision,approved_at=excluded.approved_at;
  insert into public.career_events(user_id,event_key,message) values(candidate,consent::text,
    case selected when 'off' then 'AutoApply paused' when 'review' then 'Per-job approval enabled for '
    else 'AutoApply enabled for exact matches at ' end || coalesce(settings->>'board',''));
  return true;
end $$;

-- The checkout lock prevents two tabs starting concurrent subscriptions or changing price mid-session.
create function public.career_checkout(candidate uuid, chosen text, customer_id text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare b public.career_billing;
begin
  if chosen not in ('week','month','year') then return null; end if;
  insert into public.career_billing(user_id,customer) values(candidate,customer_id)
    on conflict (user_id) do nothing;
  select * into b from public.career_billing where user_id=candidate for update;
  if b.customer <> customer_id or b.status not in ('none','canceled','incomplete_expired') then return null; end if;
  if b.checkout_until>now() then
    if b.checkout_plan=chosen then return b.checkout_id; end if;
    return null;
  end if;
  update public.career_billing set checkout_id=gen_random_uuid(),checkout_plan=chosen,
    checkout_until=now()+interval '65 minutes',consent_at=now(),revision=gen_random_uuid()
    where user_id=candidate returning checkout_id into b.checkout_id;
  return b.checkout_id;
end $$;

-- The handler fetches a fresh subscription from Stripe and retries a racing snapshot.
create function public.career_reconcile(event_key text,candidate uuid,expected uuid,snapshot jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare b public.career_billing;
begin
  select * into b from public.career_billing where user_id=candidate for update;
  if not found or b.customer is distinct from snapshot->>'customer' then return false; end if;
  if exists(select 1 from public.career_stripe_events where event_id=event_key) then return true; end if;
  if expected<>b.revision then return false; end if;
  if b.checkout_id::text is distinct from snapshot->>'checkout' then return true; end if;
  if b.checkout_plan is distinct from snapshot->>'plan' then return false; end if;
  update public.career_billing set subscription=snapshot->>'subscription', plan=snapshot->>'plan',
    status=snapshot->>'status',paid_until=(snapshot->>'until')::timestamptz,
    cancel_at_end=(snapshot->>'cancel')::boolean,revision=gen_random_uuid(),checkout_until=null
    where user_id=candidate;
  insert into public.career_stripe_events(event_id) values(event_key);
  insert into public.career_events(user_id,event_key,message)
    values(candidate,'stripe:'||event_key,'Subscription '||(snapshot->>'status')||
      case when (snapshot->>'cancel')::boolean then ' · renewal canceled' else '' end);
  return true;
end $$;

create or replace function public.career_review(candidate uuid, opening uuid, student_version uuid,
    opening_version uuid, choice text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  started timestamptz;
  deadline timestamptz;
begin
  select started_at into started from public.career_students
    where user_id = candidate and revision = student_version for update;
  select closes_at into deadline from public.career_openings
    where id = opening and revision = opening_version and active and permitted for share;
  if started is null or deadline is null or clock_timestamp() >= deadline or
     not public.career_access(candidate) then
    return false;
  end if;
  if choice = 'review' then
    delete from public.career_decisions where user_id = candidate and job_id = opening;
  else
    insert into public.career_decisions (user_id,job_id,profile_revision,job_revision,decision)
      values (candidate,opening,student_version,opening_version,choice)
      on conflict (user_id,job_id) do update set profile_revision = excluded.profile_revision,
        job_revision = excluded.job_revision, decision = excluded.decision, decided_at = now();
  end if;
  return true;
end $$;
-- The worker calls this immediately before the network POST, after checking matching and form fields.
create function public.career_claim(candidate uuid,opening uuid,student_version uuid,
    opening_version uuid,consent_version uuid,manual boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  pref public.career_preferences;
  job public.career_openings;
  token uuid;
begin
  perform 1 from public.career_students s where s.user_id=candidate and s.revision=student_version for update;
  if not found or not public.career_access(candidate) then return null; end if;
  select * into pref from public.career_preferences p where p.user_id=candidate
    and p.student_version=career_claim.student_version and p.revision=consent_version for share;
  if not found or pref.mode='off' or (not manual and pref.mode<>'auto') then return null; end if;
  perform 1 from auth.users u join public.profiles p on p.id=u.id where u.id=candidate
    and u.email=pref.approved_email and u.email_confirmed_at is not null and p.is_blocked is false;
  if not found then return null; end if;
  select * into job from public.career_openings j where j.id=opening and j.revision=opening_version
    and j.active and j.permitted and j.submission_allowed and j.board=pref.board
    and j.closes_at>clock_timestamp() for share;
  if not found or exists(select 1 from public.career_decisions d where d.user_id=candidate
    and d.job_id=opening and d.profile_revision=student_version and d.job_revision=opening_version
    and (d.decision='skipped' or not manual)) then return null; end if;
  insert into public.career_attempts(user_id,job_id,student_version,opening_version,consent_version,status)
    values(candidate,opening,student_version,opening_version,consent_version,'sending')
    on conflict(user_id,job_id) do nothing returning id into token;
  if token is not null then
    insert into public.career_events(user_id,event_key,job_id,message)
      values(candidate,token::text,opening,case when manual then 'Approved send · ' else 'AutoApply · ' end ||job.title);
  end if;
  return token;
end $$;

revoke execute on function public.career_access(uuid),public.career_configure(uuid,uuid,jsonb),
  public.career_checkout(uuid,text,text),public.career_reconcile(text,uuid,uuid,jsonb),
  public.career_claim(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.career_access(uuid),public.career_configure(uuid,uuid,jsonb),
  public.career_checkout(uuid,text,text),public.career_reconcile(text,uuid,uuid,jsonb),
  public.career_claim(uuid,uuid,uuid,uuid,uuid,boolean) to service_role;
commit;
