-- Settings Phase 2: Authoritative profile columns, notification preference columns,
-- and privileged optional-table physical existence RPC.
-- Safe, additive, idempotent migration. Does not silently subscribe legacy users.

-- 1. Profile identity columns (owner-editable; Community public projection remains controlled separately)
alter table public.profiles
  add column if not exists "current_role" text,
  add column if not exists headline text,
  add column if not exists career_level text,
  add column if not exists career_goal text;

-- 2. Notification preference columns (preserve legacy email_alerts, job_recommendations, interview_reminders)
alter table public.notification_preferences
  add column if not exists job_alerts boolean not null default false,
  add column if not exists learning_reminders boolean not null default false,
  add column if not exists product_updates boolean not null default false,
  add column if not exists email_frequency text not null default 'weekly';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'notification_preferences_email_frequency_check'
  ) then
    alter table public.notification_preferences
      add constraint notification_preferences_email_frequency_check
      check (email_frequency in ('never', 'daily', 'weekly'));
  end if;
end $$;

-- 3. Service-role-only authoritative physical table existence check for optional deletion tables.
create or replace function public.settings_check_optional_table_exists(p_table text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_table not in (
    'ats_source_revisions',
    'job_discovery_preferences',
    'interview_plans',
    'interview_assessments',
    'account_operations'
  ) then
    raise exception 'disallowed_optional_table: %', coalesce(p_table, '<null>');
  end if;
  return pg_catalog.to_regclass('public.' || p_table) is not null;
end;
$$;

revoke all on function public.settings_check_optional_table_exists(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.settings_check_optional_table_exists(text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.settings_check_optional_table_exists(text) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.settings_check_optional_table_exists(text) to service_role';
  end if;
end $$;
