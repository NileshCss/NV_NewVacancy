-- Apply after 031. Preserve intentional overrides, pause, publishing flags and quotas.
begin;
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
commit;
