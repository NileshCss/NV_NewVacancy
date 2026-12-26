-- Additive, service-only pilot. No production seed data or subscription writes.
begin;
create table public.career_students (
  user_id uuid primary key references auth.users(id) on delete cascade,
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  started_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid()
);

create table public.career_zips (
  zip text primary key check (zip ~ '^[0-9]{5}$'),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180)
);

-- Each source must explicitly permit listing. This is never submission permission.
create table public.career_openings (
  id uuid primary key default gen_random_uuid(),
  url text unique not null check (url ~ '^https://[^/[:space:]]+/'),
  company text not null,
  title text not null,
  role text not null,
  city text not null,
  mode text not null check (mode in ('Remote','Hybrid','On-site')),
  zip text references public.career_zips(zip),
  degrees text[] not null default '{}',
  skills text[] not null check (cardinality(skills) between 1 and 50),
  start_date date,
  closes_at timestamptz not null,
  active boolean not null default false,
  permitted boolean not null default false,
  revision uuid not null default gen_random_uuid(),
  check (mode = 'Remote' or zip is not null)
);
create index career_openings_visible on public.career_openings(closes_at, id) where active and permitted;

create table public.career_decisions (
  user_id uuid references public.career_students(user_id) on delete cascade,
  job_id uuid references public.career_openings(id) on delete cascade,
  profile_revision uuid not null,
  job_revision uuid not null,
  decision text not null check (decision in ('ready','skipped')),
  decided_at timestamptz not null default now(),
  primary key (user_id, job_id)
);

alter table public.career_students enable row level security;
alter table public.career_zips enable row level security;
alter table public.career_openings enable row level security;
alter table public.career_decisions enable row level security;
revoke all on public.career_students, public.career_zips, public.career_openings,
  public.career_decisions from public, anon, authenticated, service_role;
grant select on public.career_students, public.career_zips, public.career_openings,
  public.career_decisions to service_role;

create function public.career_new_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := gen_random_uuid();
  return new;
end $$;
create trigger career_opening_changed before update on public.career_openings
  for each row execute function public.career_new_revision();

-- Editing or re-registering cannot set or restart the clock.
create function public.career_register(candidate uuid, details jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.career_students as s (user_id, profile) values (candidate, details)
  on conflict (user_id) do update set profile = excluded.profile, revision = gen_random_uuid()
  where s.profile is distinct from excluded.profile;
$$;

-- Serialize against edits. A stale or expired review cannot approve a changed packet.
create function public.career_review(candidate uuid, opening uuid, student_version uuid,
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
     clock_timestamp() < started or clock_timestamp() >= started + interval '168 hours' then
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
revoke execute on function public.career_register(uuid,jsonb), public.career_review(uuid,uuid,uuid,uuid,text),
  public.career_new_revision() from public, anon, authenticated;
grant execute on function public.career_register(uuid,jsonb), public.career_review(uuid,uuid,uuid,uuid,text)
  to service_role;
commit;
