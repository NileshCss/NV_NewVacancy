-- Job source allowlist for the admin configured public feed importer.
begin;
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
commit;
