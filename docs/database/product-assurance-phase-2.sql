-- Product Assurance Phase 2.1
-- Owner-scoped replay ledger for interview commits and learning-path commits.
-- Additive and reapplicable. Does not rewrite historical phase SQL.
--
-- A deleted operation keeps only the owning account, the operation kind, and the
-- operation key. Questions, answers, assessments, resume evidence, learning content,
-- candidate context, payload fingerprints, and result ids are not kept on a deleted row.
--
-- Limitation: an operation deleted before this table existed cannot be reconstructed.
-- This migration does not invent tombstones for rows that are already gone.

begin;

create table if not exists public.account_operations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  operation_kind text not null,
  operation_key text not null,
  state text not null,
  fingerprint text,
  resource_id uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.account_operations drop constraint if exists account_operations_user_id_fkey;
alter table public.account_operations
  add constraint account_operations_user_id_fkey
  foreign key (user_id) references public.users(id) on delete cascade;

alter table public.account_operations drop constraint if exists account_operations_kind_check;
alter table public.account_operations
  add constraint account_operations_kind_check
  check (operation_kind in ('interview', 'learning_path'));

alter table public.account_operations drop constraint if exists account_operations_state_check;
alter table public.account_operations
  add constraint account_operations_state_check
  check (state in ('active', 'deleted'));

alter table public.account_operations drop constraint if exists account_operations_key_check;
alter table public.account_operations
  add constraint account_operations_key_check
  check (char_length(operation_key) between 1 and 128);

alter table public.account_operations drop constraint if exists account_operations_deleted_cleared;
alter table public.account_operations
  add constraint account_operations_deleted_cleared
  check (
    (state = 'active' and deleted_at is null)
    or (
      state = 'deleted'
      and fingerprint is null
      and resource_id is null
      and deleted_at is not null
    )
  );

alter table public.account_operations drop constraint if exists account_operations_owner_key;
alter table public.account_operations
  add constraint account_operations_owner_key
  unique (user_id, operation_kind, operation_key);

comment on table public.account_operations is
  'Minimum owner-scoped metadata that makes a deleted interview or learning-path operation non-replayable for the life of the owning account. Deleted rows store no payload fingerprint and no resource id. Operations deleted before this ledger was installed are not reconstructed.';

alter table public.account_operations enable row level security;
alter table public.account_operations force row level security;

revoke all on table public.account_operations from public;
revoke all on table public.account_operations from anon;
revoke all on table public.account_operations from authenticated;
grant select, insert, update, delete on table public.account_operations to service_role;

create or replace function public.account_operation_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid;
  v_kind text;
  v_key text;
  v_fingerprint text;
  v_state text;
begin
  -- The function owner writes the ledger even when forced RLS has no policies.
  perform set_config('row_security', 'off', true);

  if tg_table_name = 'interview_sessions' then
    v_kind := 'interview';
    if tg_op = 'DELETE' then
      v_user := old.user_id;
      v_key := old.operation_id::text;
      v_fingerprint := null;
    else
      v_user := new.user_id;
      v_key := new.operation_id::text;
      v_fingerprint := new.operation_fingerprint;
    end if;
  elsif tg_table_name = 'learning_paths' then
    v_kind := 'learning_path';
    if tg_op = 'DELETE' then
      v_user := old.user_id;
      v_key := nullif(btrim(old.idempotency_key), '');
      v_fingerprint := null;
    else
      v_user := new.user_id;
      v_key := nullif(btrim(new.idempotency_key), '');
      v_fingerprint := new.request_fingerprint;
    end if;
  else
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  -- Drafts and shells have no replay key. They are not ledger operations.
  if v_user is null or v_key is null or v_key = '' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if char_length(v_key) > 128 then
    raise exception 'operation_retired' using errcode = 'P0001';
  end if;

  -- Same lock order for commit, deletion, and account erasure:
  -- owner row, then the operation advisory lock.
  -- If the owner row is already invisible, this delete is part of account
  -- erasure. Do not insert a ledger row that would reference a departing user.
  perform 1 from public.users where id = v_user for update;
  if not found then
    if tg_op = 'DELETE' then
      return old;
    end if;
    raise exception 'operation_retired' using errcode = 'P0001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user::text || '|' || v_kind || '|' || v_key, 0)
  );

  if tg_op = 'INSERT' and tg_when = 'BEFORE' then
    select state into v_state
      from public.account_operations
     where user_id = v_user
       and operation_kind = v_kind
       and operation_key = v_key;
    if v_state = 'deleted' then
      raise exception 'operation_retired' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' and tg_when = 'AFTER' then
    insert into public.account_operations (
      user_id, operation_kind, operation_key, state, fingerprint, resource_id, deleted_at
    ) values (
      v_user, v_kind, v_key, 'active', v_fingerprint, new.id, null
    )
    on conflict (user_id, operation_kind, operation_key) do update
      set state = 'active',
          fingerprint = excluded.fingerprint,
          resource_id = excluded.resource_id,
          deleted_at = null
      where public.account_operations.state is distinct from 'deleted';
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.account_operations (
      user_id, operation_kind, operation_key, state, fingerprint, resource_id, deleted_at
    ) values (
      v_user, v_kind, v_key, 'deleted', null, null, now()
    )
    on conflict (user_id, operation_kind, operation_key) do update
      set state = 'deleted',
          fingerprint = null,
          resource_id = null,
          deleted_at = now();
    return old;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.account_operation_guard() from public;
revoke all on function public.account_operation_guard() from anon;
revoke all on function public.account_operation_guard() from authenticated;
grant execute on function public.account_operation_guard() to service_role;

drop trigger if exists account_operation_interview_before_insert on public.interview_sessions;
create trigger account_operation_interview_before_insert
  before insert on public.interview_sessions
  for each row execute function public.account_operation_guard();

drop trigger if exists account_operation_interview_after_insert on public.interview_sessions;
create trigger account_operation_interview_after_insert
  after insert on public.interview_sessions
  for each row execute function public.account_operation_guard();

drop trigger if exists account_operation_interview_before_delete on public.interview_sessions;
create trigger account_operation_interview_before_delete
  before delete on public.interview_sessions
  for each row execute function public.account_operation_guard();

drop trigger if exists account_operation_learning_before_insert on public.learning_paths;
create trigger account_operation_learning_before_insert
  before insert on public.learning_paths
  for each row execute function public.account_operation_guard();

drop trigger if exists account_operation_learning_after_insert on public.learning_paths;
create trigger account_operation_learning_after_insert
  after insert on public.learning_paths
  for each row execute function public.account_operation_guard();

drop trigger if exists account_operation_learning_before_delete on public.learning_paths;
create trigger account_operation_learning_before_delete
  before delete on public.learning_paths
  for each row execute function public.account_operation_guard();

-- Prepared-plan commit looks up the plan before inserting the session.
-- Deleting the session cascades the plan, so the lookup must see the ledger
-- in the same transaction or a retired operation would surface as a missing plan.
create or replace function public.commit_interview_plan(
  p_owner uuid, p_operation uuid, p_fingerprint text, p_time timestamptz,
  p_session jsonb, p_questions jsonb, p_answers jsonb, p_report jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  saved_plan public.interview_plans%rowtype;
  committed jsonb;
begin
  perform 1 from public.users where id = p_owner for update;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_owner::text || '|interview|' || p_operation::text, 0)
  );
  if exists (
    select 1 from public.account_operations
    where user_id = p_owner
      and operation_kind = 'interview'
      and operation_key = p_operation::text
      and state = 'deleted'
  ) then
    raise exception 'operation_retired' using errcode = 'P0001';
  end if;
  select * into saved_plan from public.interview_plans
    where id = p_operation and user_id = p_owner for update;
  if not found then
    return jsonb_build_object('plan_missing', true);
  end if;
  if p_session ->> 'mode' is distinct from saved_plan.plan -> 'settings' ->> 'mode'
     or p_session ->> 'target_role' is distinct from saved_plan.plan -> 'settings' ->> 'target_role'
     or (select jsonb_agg(q - 'id' order by (q ->> 'position')::int) from jsonb_array_elements(p_questions) q)
        is distinct from saved_plan.plan -> 'questions'
  then
    return jsonb_build_object('conflict', true);
  end if;
  committed := public.commit_interview_evidence(
    p_owner, p_operation, p_fingerprint, p_time, p_session, p_questions, p_answers, p_report);
  if committed ? 'session' then
    update public.interview_plans set session_id = (committed -> 'session' ->> 'id')::uuid
      where id = p_operation;
    update public.interview_sessions set interview_plan_version = saved_plan.plan ->> 'version'
      where id = (committed -> 'session' ->> 'id')::uuid and user_id = p_owner;
  end if;
  return committed;
end;
$$;

revoke all on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb) from public;
revoke all on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb) from anon;
revoke all on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb) from authenticated;
grant execute on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb) to service_role;

-- Commit and deletion must serialize on the same owner row for learning paths as
-- they do for interviews. The Phase 3 commit function returns an idempotent
-- replay before any insert, so a replay that overlaps a delete could read a row
-- the delete then removes and answer HTTP 201 for a retired path. Lock the owner
-- row before the replay lookup. Same lock order as the ledger trigger.
do $$
begin
  if to_regprocedure('public.learning_commit_generated_path(jsonb)') is not null
     and to_regprocedure('public.learning_commit_generated_path_inner(jsonb)') is null then
    alter function public.learning_commit_generated_path(jsonb)
      rename to learning_commit_generated_path_inner;
  end if;
  if to_regprocedure('public.learning_commit_generated_path_inner(jsonb)') is not null then
    execute 'revoke all on function public.learning_commit_generated_path_inner(jsonb) from public, anon, authenticated, service_role';
  end if;
end $$;

create or replace function public.learning_commit_generated_path(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'learning_commit_generated_path requires a JSON object payload';
  end if;
  v_user := (p_payload ->> 'user_id')::uuid;
  if v_user is null then
    raise exception 'user_id is required';
  end if;
  perform 1 from public.users where id = v_user for update;
  if not found then
    raise exception 'operation_retired' using errcode = 'P0001';
  end if;
  return public.learning_commit_generated_path_inner(p_payload);
end;
$$;

revoke all on function public.learning_commit_generated_path(jsonb) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.learning_commit_generated_path(jsonb) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.learning_commit_generated_path(jsonb) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.learning_commit_generated_path(jsonb) to service_role';
  end if;
end $$;

-- Surviving keyed rows only. A missing historical row is left missing.
insert into public.account_operations (
  user_id, operation_kind, operation_key, state, fingerprint, resource_id, created_at
)
select
  user_id,
  'interview',
  operation_id::text,
  'active',
  operation_fingerprint,
  id,
  coalesce(created_at, now())
from public.interview_sessions
where operation_id is not null
on conflict (user_id, operation_kind, operation_key) do nothing;

insert into public.account_operations (
  user_id, operation_kind, operation_key, state, fingerprint, resource_id, created_at
)
select
  user_id,
  'learning_path',
  btrim(idempotency_key),
  'active',
  request_fingerprint,
  id,
  coalesce(created_at, now())
from public.learning_paths
where nullif(btrim(idempotency_key), '') is not null
  and char_length(btrim(idempotency_key)) between 1 and 128
on conflict (user_id, operation_kind, operation_key) do nothing;

-- Account erasure treats a missing ledger as optional. The existence RPC is
-- allowlisted. Databases that already applied settings-phase-2.sql need this
-- replace so a stale cache still fails closed and a genuinely absent ledger
-- does not block deletion.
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

commit;
