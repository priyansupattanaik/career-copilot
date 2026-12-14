-- Learning Path Phase 3: Intelligent Learning
-- Additive, idempotent migration for versioned curriculum metadata, prerequisite keys,
-- practical activities, self-checks, idempotency conflict detection, and atomic progress RPC.
-- Preserves all Phase 1/Phase 2 learning_paths, learning_items, and learning_resources rows.

begin;

-- 1. learning_paths Phase 3 additive columns
alter table public.learning_paths
  add column if not exists creation_mode text,
  add column if not exists curriculum_version text,
  add column if not exists starting_level text,
  add column if not exists request_fingerprint text,
  add column if not exists curriculum_snapshot jsonb,
  add column if not exists preferences jsonb;

-- 2. learning_items Phase 3 additive columns
alter table public.learning_items
  add column if not exists topic_key text,
  add column if not exists prerequisite_keys jsonb default '[]'::jsonb,
  add column if not exists is_required boolean default true,
  add column if not exists is_skipped boolean default false,
  add column if not exists familiarity_reported boolean default false,
  add column if not exists practice_task jsonb,
  add column if not exists practice_completed boolean default false,
  add column if not exists practice_completed_at timestamptz,
  add column if not exists self_check jsonb,
  add column if not exists self_check_completed boolean default false;

-- 3. Upgrade atomic commit RPC with Phase 3 fields, idempotency conflict detection, and race safety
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
  v_fingerprint text;
  v_existing record;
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
  v_fingerprint := nullif(btrim(p_payload->>'request_fingerprint'), '');

  if v_idempotency_key is not null then
    select id, request_fingerprint into v_existing
      from public.learning_paths
     where user_id = v_user_id
       and idempotency_key = v_idempotency_key
     limit 1;
    if found then
      if v_fingerprint is not null and v_existing.request_fingerprint is not null and v_existing.request_fingerprint <> v_fingerprint then
        return jsonb_build_object(
          'idempotency_mismatch', true,
          'idempotent_replay', false
        );
      end if;
      select to_jsonb(lp) into v_path_row
        from public.learning_paths lp
       where id = v_existing.id and user_id = v_user_id;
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

  begin
    insert into public.learning_paths (
      user_id,
      title,
      target_skill,
      description,
      source_type,
      source_id,
      source_snapshot,
      algorithm_version,
      creation_mode,
      curriculum_version,
      starting_level,
      request_fingerprint,
      curriculum_snapshot,
      preferences,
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
      coalesce(nullif(btrim(p_payload->>'creation_mode'), ''), 'ats_report'),
      coalesce(nullif(btrim(p_payload->>'curriculum_version'), ''), 'lp-curriculum-v1'),
      p_payload->>'starting_level',
      v_fingerprint,
      p_payload->'curriculum_snapshot',
      p_payload->'preferences',
      coalesce(nullif(btrim(p_payload->>'status'), ''), 'active'),
      coalesce((p_payload->>'progress_percent')::integer, 0),
      p_payload->'watch_summary',
      v_idempotency_key,
      coalesce(nullif(btrim(p_payload->>'progress_contract_version'), ''), 'v3'),
      now()
    )
    returning id into v_path_id;
  exception when unique_violation then
    if v_idempotency_key is not null then
      select id, request_fingerprint into v_existing
        from public.learning_paths
       where user_id = v_user_id and idempotency_key = v_idempotency_key
       limit 1;
      if found then
        if v_fingerprint is not null and v_existing.request_fingerprint is not null and v_existing.request_fingerprint <> v_fingerprint then
          return jsonb_build_object(
            'idempotency_mismatch', true,
            'idempotent_replay', false
          );
        end if;
        select to_jsonb(lp) into v_path_row
          from public.learning_paths lp
         where id = v_existing.id and user_id = v_user_id;
        return jsonb_build_object(
          'path', v_path_row,
          'idempotent_replay', true
        );
      end if;
    end if;
    raise;
  end;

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
      topic_key,
      prerequisite_keys,
      is_required,
      is_skipped,
      familiarity_reported,
      practice_task,
      practice_completed,
      self_check,
      self_check_completed,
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
      v_item->>'topic_key',
      coalesce(v_item->'prerequisite_keys', '[]'::jsonb),
      coalesce((v_item->>'is_required')::boolean, true),
      coalesce((v_item->>'is_skipped')::boolean, false),
      coalesce((v_item->>'familiarity_reported')::boolean, false),
      v_item->'practice_task',
      coalesce((v_item->>'practice_completed')::boolean, false),
      v_item->'self_check',
      coalesce((v_item->>'self_check_completed')::boolean, false),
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

-- 4. Row-locked atomic resource progress RPC (prevents concurrent lost watch intervals)
create or replace function public.learning_record_resource_progress(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_path_id uuid;
  v_resource_id uuid;
  v_res record;
  v_item record;
  v_duration double precision;
  v_position double precision;
  v_opened boolean;
  v_explicit text;
  v_ranges jsonb;
  v_pair jsonb;
  v_s double precision;
  v_e double precision;
  v_merged jsonb := '[]'::jsonb;
  v_last_s double precision := null;
  v_last_e double precision := null;
  v_watched double precision := 0;
  v_coverage double precision := 0;
  v_percent integer := 0;
  v_status text;
  v_completed boolean := false;
  v_completed_at timestamptz;
  v_opened_at timestamptz;
  v_now timestamptz := now();
  v_out_res jsonb;
begin
  v_user_id := (p_payload->>'user_id')::uuid;
  v_path_id := (p_payload->>'path_id')::uuid;
  v_resource_id := (p_payload->>'resource_id')::uuid;

  -- Lock path -> item -> resource in deterministic order
  perform 1 from public.learning_paths where id = v_path_id and user_id = v_user_id for update;
  if not found then
    raise exception 'learning_path_not_found' using errcode = 'P0002';
  end if;

  select * into v_res
    from public.learning_resources
   where id = v_resource_id and user_id = v_user_id
   for update;
  if not found then
    raise exception 'learning_resource_not_found' using errcode = 'P0002';
  end if;

  select * into v_item
    from public.learning_items
   where id = v_res.learning_item_id and learning_path_id = v_path_id and user_id = v_user_id
   for update;
  if not found then
    raise exception 'learning_item_not_found' using errcode = 'P0002';
  end if;

  v_duration := coalesce((p_payload->>'duration_seconds')::double precision, v_res.duration_seconds);
  if v_duration is not null and v_duration <= 0 then
    v_duration := null;
  end if;
  v_position := greatest(0, least(86400, coalesce((p_payload->>'position_seconds')::double precision, v_res.position_seconds, 0)));
  v_opened := coalesce((p_payload->>'opened')::boolean, false);
  v_explicit := nullif(lower(btrim(p_payload->>'status')), '');

  -- Merge existing + incoming ranges
  v_ranges := coalesce(v_res.watched_ranges, '[]'::jsonb) || coalesce(p_payload->'watched_ranges', '[]'::jsonb);

  for v_pair in
    select value from jsonb_array_elements(v_ranges)
    where jsonb_typeof(value) = 'array' and jsonb_array_length(value) >= 2
    order by (value->>0)::double precision asc, (value->>1)::double precision asc
  loop
    v_s := greatest(0, least(86400, (v_pair->>0)::double precision));
    v_e := greatest(0, least(86400, (v_pair->>1)::double precision));
    if v_duration is not null then
      v_e := least(v_e, v_duration);
    end if;
    if v_e <= v_s then
      continue;
    end if;
    if v_last_s is null then
      v_last_s := round(v_s::numeric, 2)::double precision;
      v_last_e := round(v_e::numeric, 2)::double precision;
    elsif v_s <= v_last_e + 0.35 then
      v_last_e := greatest(v_last_e, round(v_e::numeric, 2)::double precision);
    else
      v_merged := v_merged || jsonb_build_array(jsonb_build_array(v_last_s, v_last_e));
      v_watched := v_watched + (v_last_e - v_last_s);
      v_last_s := round(v_s::numeric, 2)::double precision;
      v_last_e := round(v_e::numeric, 2)::double precision;
    end if;
  end loop;
  if v_last_s is not null then
    v_merged := v_merged || jsonb_build_array(jsonb_build_array(v_last_s, v_last_e));
    v_watched := v_watched + (v_last_e - v_last_s);
  end if;
  v_watched := round(v_watched::numeric, 2)::double precision;

  if v_duration is not null and v_duration > 0 then
    v_watched := least(v_watched, v_duration);
    v_coverage := round(greatest(0, least(100, (v_watched / v_duration) * 100.0))::numeric, 2)::double precision;
    v_percent := round(v_coverage)::integer;
  else
    v_coverage := coalesce(v_res.watch_coverage, 0);
    v_percent := coalesce(v_res.watch_percent, 0);
  end if;

  v_opened_at := coalesce(v_res.opened_at, case when v_opened then v_now else null end);
  if v_opened and v_res.resource_type not in ('youtube_video', 'video') and v_percent < 50 then
    v_percent := 50;
  end if;

  if v_explicit = 'completed' or (v_duration is not null and v_coverage >= 90) then
    v_status := 'completed';
    v_completed := true;
    v_percent := 100;
    v_completed_at := coalesce(v_res.completed_at, v_now);
  elsif v_explicit = 'not_started' then
    v_status := 'not_started';
    v_completed := false;
    v_percent := 0;
    v_coverage := 0;
    v_position := 0;
    v_watched := 0;
    v_merged := '[]'::jsonb;
    v_completed_at := null;
    v_opened_at := null;
  else
    if v_percent > 0 or v_opened_at is not null or v_position > 0 then
      v_status := 'in_progress';
    else
      v_status := 'not_started';
    end if;
    v_completed := false;
    v_completed_at := null;
  end if;

  update public.learning_resources
     set watch_status = v_status,
         is_completed = v_completed,
         position_seconds = v_position,
         duration_seconds = v_duration,
         watched_seconds = v_watched,
         watch_percent = v_percent,
         watch_coverage = v_coverage,
         watched_ranges = v_merged,
         opened_at = v_opened_at,
         completed_at = v_completed_at,
         last_watched_at = v_now
   where id = v_resource_id and user_id = v_user_id;

  select to_jsonb(lr) into v_out_res from public.learning_resources lr where id = v_resource_id;
  return v_out_res;
end;
$$;

revoke all on function public.learning_commit_generated_path(jsonb) from public, anon, authenticated;
grant execute on function public.learning_commit_generated_path(jsonb) to service_role;

revoke all on function public.learning_record_resource_progress(jsonb) from public, anon, authenticated;
grant execute on function public.learning_record_resource_progress(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
