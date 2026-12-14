-- Learning Path Phase 2: Learning Integrity
-- Additive, idempotent migration for rich path/item/resource persistence,
-- watch coverage separation, idempotent retries, and atomic path commit RPC.
-- Preserves all existing learning_paths, learning_items, and learning_resources IDs and rows.

begin;

-- 1. learning_paths additive columns
alter table public.learning_paths
  add column if not exists description text,
  add column if not exists source_type text,
  add column if not exists source_id uuid,
  add column if not exists source_snapshot jsonb,
  add column if not exists algorithm_version text,
  add column if not exists watch_summary jsonb,
  add column if not exists idempotency_key text,
  add column if not exists progress_contract_version text default 'v2',
  add column if not exists updated_at timestamptz default now();

create unique index if not exists idx_learning_paths_user_idempotency
  on public.learning_paths (user_id, idempotency_key)
  where idempotency_key is not null;

-- 2. learning_items additive columns
alter table public.learning_items
  add column if not exists objective text,
  add column if not exists difficulty text,
  add column if not exists estimated_minutes integer,
  add column if not exists item_type text,
  add column if not exists metadata jsonb default '{}'::jsonb,
  add column if not exists completed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'learning_items_estimated_minutes_bounds'
  ) then
    alter table public.learning_items
      add constraint learning_items_estimated_minutes_bounds
      check (estimated_minutes is null or (estimated_minutes >= 0 and estimated_minutes <= 1440));
  end if;
end $$;

-- 3. learning_resources additive columns
alter table public.learning_resources
  add column if not exists provider text,
  add column if not exists reason_recommended text,
  add column if not exists metadata jsonb default '{}'::jsonb,
  add column if not exists resource_classification text,
  add column if not exists watch_status text,
  add column if not exists position_seconds double precision,
  add column if not exists duration_seconds double precision,
  add column if not exists watched_seconds double precision,
  add column if not exists watch_percent integer,
  add column if not exists watch_coverage double precision,
  add column if not exists watched_ranges jsonb default '[]'::jsonb,
  add column if not exists opened_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists last_watched_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'learning_resources_watch_status_valid'
  ) then
    alter table public.learning_resources
      add constraint learning_resources_watch_status_valid
      check (watch_status is null or watch_status in ('not_started', 'in_progress', 'completed'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'learning_resources_watch_percent_bounds'
  ) then
    alter table public.learning_resources
      add constraint learning_resources_watch_percent_bounds
      check (watch_percent is null or (watch_percent >= 0 and watch_percent <= 100));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'learning_resources_watch_coverage_bounds'
  ) then
    alter table public.learning_resources
      add constraint learning_resources_watch_coverage_bounds
      check (watch_coverage is null or (watch_coverage >= 0 and watch_coverage <= 100));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'learning_resources_seconds_nonneg'
  ) then
    alter table public.learning_resources
      add constraint learning_resources_seconds_nonneg
      check (
        (position_seconds is null or position_seconds >= 0)
        and (duration_seconds is null or duration_seconds >= 0)
        and (watched_seconds is null or watched_seconds >= 0)
      );
  end if;
end $$;

-- 4. Atomic generated path commit RPC (single transaction for path + items + resources)
create or replace function public.learning_commit_generated_path(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_source_id uuid;
  v_idempotency_key text;
  v_existing_id uuid;
  v_path_id uuid;
  v_item jsonb;
  v_res jsonb;
  v_item_id uuid;
  v_res_id uuid;
  v_items_count integer;
  v_path_row jsonb;
  v_item_rows jsonb := '[]'::jsonb;
  v_res_rows jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'learning_commit_generated_path requires a JSON object payload';
  end if;

  v_user_id := (p_payload->>'user_id')::uuid;
  if v_user_id is null then
    raise exception 'user_id is required';
  end if;

  if nullif(btrim(p_payload->>'source_id'), '') is not null then
    v_source_id := (p_payload->>'source_id')::uuid;
  end if;

  v_idempotency_key := nullif(btrim(p_payload->>'idempotency_key'), '');
  if v_idempotency_key is not null then
    select id into v_existing_id
      from public.learning_paths
     where user_id = v_user_id
       and idempotency_key = v_idempotency_key
     limit 1;
    if v_existing_id is not null then
      select to_jsonb(lp) into v_path_row
        from public.learning_paths lp
       where id = v_existing_id and user_id = v_user_id;
      return jsonb_build_object(
        'path', v_path_row,
        'idempotent_replay', true
      );
    end if;
  end if;

  if jsonb_typeof(p_payload->'items') <> 'array' then
    raise exception 'items must be a JSON array';
  end if;
  v_items_count := jsonb_array_length(p_payload->'items');
  if v_items_count < 1 then
    raise exception 'at least one learning item is required';
  end if;

  insert into public.learning_paths (
    user_id,
    title,
    target_skill,
    description,
    source_type,
    source_id,
    source_snapshot,
    algorithm_version,
    status,
    progress_percent,
    watch_summary,
    idempotency_key,
    progress_contract_version,
    updated_at
  )
  values (
    v_user_id,
    coalesce(nullif(btrim(p_payload->>'title'), ''), 'Study plan'),
    nullif(btrim(p_payload->>'target_skill'), ''),
    p_payload->>'description',
    coalesce(nullif(btrim(p_payload->>'source_type'), ''), 'ats_analysis'),
    v_source_id,
    p_payload->'source_snapshot',
    p_payload->>'algorithm_version',
    coalesce(nullif(btrim(p_payload->>'status'), ''), 'active'),
    coalesce((p_payload->>'progress_percent')::integer, 0),
    p_payload->'watch_summary',
    v_idempotency_key,
    coalesce(nullif(btrim(p_payload->>'progress_contract_version'), ''), 'v2'),
    now()
  )
  returning id into v_path_id;

  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    if nullif(btrim(v_item->>'title'), '') is null then
      raise exception 'learning_item title cannot be empty';
    end if;

    insert into public.learning_items (
      learning_path_id,
      user_id,
      title,
      objective,
      difficulty,
      estimated_minutes,
      item_type,
      metadata,
      status,
      progress_percent,
      item_order
    )
    values (
      v_path_id,
      v_user_id,
      btrim(v_item->>'title'),
      v_item->>'objective',
      v_item->>'difficulty',
      (v_item->>'estimated_minutes')::integer,
      coalesce(nullif(btrim(v_item->>'item_type'), ''), 'skill_gap'),
      coalesce(v_item->'metadata', '{}'::jsonb),
      coalesce(nullif(btrim(v_item->>'status'), ''), 'pending'),
      coalesce((v_item->>'progress_percent')::integer, 0),
      coalesce((v_item->>'item_order')::integer, 1)
    )
    returning id into v_item_id;

    v_res_rows := '[]'::jsonb;
    if jsonb_typeof(v_item->'resources') = 'array' then
      for v_res in select * from jsonb_array_elements(v_item->'resources')
      loop
        if nullif(btrim(v_res->>'url'), '') is null then
          raise exception 'learning_resource url cannot be empty';
        end if;
        insert into public.learning_resources (
          learning_item_id,
          user_id,
          title,
          url,
          resource_type,
          resource_classification,
          provider,
          reason_recommended,
          duration_minutes,
          is_completed,
          metadata,
          watch_status,
          position_seconds,
          duration_seconds,
          watched_seconds,
          watch_percent,
          watch_coverage,
          watched_ranges
        )
        values (
          v_item_id,
          v_user_id,
          coalesce(nullif(btrim(v_res->>'title'), ''), 'Learning resource'),
          btrim(v_res->>'url'),
          coalesce(nullif(btrim(v_res->>'resource_type'), ''), 'suggested_search'),
          coalesce(nullif(btrim(v_res->>'resource_classification'), ''), 'suggested_search'),
          v_res->>'provider',
          v_res->>'reason_recommended',
          (v_res->>'duration_minutes')::integer,
          coalesce((v_res->>'is_completed')::boolean, false),
          coalesce(v_res->'metadata', '{}'::jsonb),
          coalesce(nullif(btrim(v_res->>'watch_status'), ''), 'not_started'),
          coalesce((v_res->>'position_seconds')::double precision, 0),
          (v_res->>'duration_seconds')::double precision,
          coalesce((v_res->>'watched_seconds')::double precision, 0),
          coalesce((v_res->>'watch_percent')::integer, 0),
          coalesce((v_res->>'watch_coverage')::double precision, 0),
          coalesce(v_res->'watched_ranges', '[]'::jsonb)
        )
        returning id into v_res_id;

        v_res_rows := v_res_rows || jsonb_build_array(
          (select to_jsonb(lr) from public.learning_resources lr where lr.id = v_res_id)
        );
      end loop;
    end if;

    v_item_rows := v_item_rows || jsonb_build_array(
      (select to_jsonb(li) from public.learning_items li where li.id = v_item_id)
      || jsonb_build_object('learning_resources', v_res_rows)
    );
  end loop;

  select to_jsonb(lp) into v_path_row
    from public.learning_paths lp
   where lp.id = v_path_id and lp.user_id = v_user_id;

  return jsonb_build_object(
    'path', v_path_row,
    'items', v_item_rows,
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.learning_commit_generated_path(jsonb) from public, anon, authenticated;
grant execute on function public.learning_commit_generated_path(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
