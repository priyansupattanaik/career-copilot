-- Product assurance: reject a missing generation after reset and a future generation.
-- A client may omit progress_generation only while the stored generation is still 0.
-- Explicit not_started still increments the stored generation and clears watch fields.
-- This does not retain deleted learning-path operations.

begin;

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
  v_is_video boolean := false;
  v_has_telemetry boolean := false;
  v_current_gen integer := 0;
  v_client_gen integer := null;
  v_next_gen integer := 0;
  v_next_meta jsonb;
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
  v_already_completed boolean := false;
  v_completed_at timestamptz;
  v_opened_at timestamptz;
  v_last_watched_at timestamptz;
  v_now timestamptz := now();
  v_out_res jsonb;
begin
  v_user_id := (p_payload->>'user_id')::uuid;
  v_path_id := (p_payload->>'path_id')::uuid;
  v_resource_id := (p_payload->>'resource_id')::uuid;

  -- Deterministic lock hierarchy: path -> item -> resource
  perform 1 from public.learning_paths where id = v_path_id and user_id = v_user_id for update;
  if not found then
    raise exception 'learning_path_not_found' using errcode = 'P0002';
  end if;

  select li.* into v_item
    from public.learning_items li
    join public.learning_resources lr on lr.learning_item_id = li.id
   where lr.id = v_resource_id
     and li.learning_path_id = v_path_id
     and li.user_id = v_user_id
     and lr.user_id = v_user_id
   for update of li;
  if not found then
    raise exception 'learning_item_not_found' using errcode = 'P0002';
  end if;

  select * into v_res
    from public.learning_resources
   where id = v_resource_id and user_id = v_user_id
   for update;
  if not found then
    raise exception 'learning_resource_not_found' using errcode = 'P0002';
  end if;

  -- Video identity is the resource type plus a supported watch URL.
  -- A metadata video id is enough only when the URL is empty.
  -- Search-results URLs and video ids on other resource types are not videos.
  v_is_video := (
    lower(coalesce(v_res.resource_type, '')) in ('youtube_video', 'video')
    and (
      (
        btrim(coalesce(v_res.url, '')) ~ '^https://(www\.|m\.)?youtube\.com/watch\?'
        and btrim(coalesce(v_res.url, '')) ~ '(^|[?&])v=[\w-]{6,}'
        and btrim(coalesce(v_res.url, '')) !~ '@'
      )
      or (
        btrim(coalesce(v_res.url, '')) ~ '^https://youtu\.be/[\w-]{6,}([/?#].*)?$'
        and btrim(coalesce(v_res.url, '')) !~ '@'
      )
      or (
        btrim(coalesce(v_res.url, '')) = ''
        and btrim(coalesce(v_res.metadata->>'video_id', '')) ~ '^[\w-]{6,}$'
      )
    )
  );
  v_has_telemetry := (
    (p_payload ? 'position_seconds' and p_payload->'position_seconds' is not null)
    or (p_payload ? 'duration_seconds' and p_payload->'duration_seconds' is not null)
    or (p_payload ? 'watched_ranges' and p_payload->'watched_ranges' is not null)
  );
  if v_has_telemetry and not v_is_video then
    raise exception 'invalid_resource_telemetry' using errcode = '22023';
  end if;

  v_current_gen := coalesce((v_res.metadata->>'progress_generation')::integer, 0);
  if p_payload ? 'progress_generation' and p_payload->'progress_generation' is not null then
    v_client_gen := (p_payload->>'progress_generation')::integer;
    if v_client_gen > v_current_gen then
      raise exception 'progress_generation_mismatch' using errcode = '22023';
    end if;
    if v_client_gen < v_current_gen then
      raise exception 'stale_progress_update' using errcode = '40001';
    end if;
  elsif v_current_gen > 0 then
    raise exception 'stale_progress_update' using errcode = '40001';
  end if;

  v_duration := coalesce((p_payload->>'duration_seconds')::double precision, v_res.duration_seconds);
  if v_duration is not null and v_duration <= 0 then
    v_duration := null;
  end if;
  v_position := greatest(0, least(86400, coalesce((p_payload->>'position_seconds')::double precision, v_res.position_seconds, 0)));
  v_opened := coalesce((p_payload->>'opened')::boolean, false);
  v_explicit := nullif(lower(btrim(p_payload->>'status')), '');
  v_already_completed := (coalesce(v_res.watch_status, '') = 'completed') or coalesce(v_res.is_completed, false);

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
  if v_opened and not v_is_video and v_percent < 50 then
    v_percent := 50;
  end if;

  v_next_gen := v_current_gen;
  if v_explicit = 'not_started' then
    v_status := 'not_started';
    v_completed := false;
    v_percent := 0;
    v_coverage := 0;
    v_position := 0;
    v_duration := null;
    v_watched := 0;
    v_merged := '[]'::jsonb;
    v_completed_at := null;
    v_opened_at := null;
    v_last_watched_at := null;
    v_next_gen := v_current_gen + 1;
  elsif v_explicit = 'completed' or (v_is_video and v_duration is not null and v_coverage >= 90) or (v_already_completed and v_explicit is null) then
    v_status := 'completed';
    v_completed := true;
    v_percent := 100;
    v_completed_at := coalesce(v_res.completed_at, v_now);
    v_last_watched_at := v_now;
  else
    if v_percent > 0 or v_opened_at is not null or v_position > 0 then
      v_status := 'in_progress';
    else
      v_status := 'not_started';
    end if;
    v_completed := false;
    v_completed_at := null;
    v_last_watched_at := v_now;
  end if;

  v_next_meta := jsonb_set(coalesce(v_res.metadata, '{}'::jsonb), '{progress_generation}', to_jsonb(v_next_gen), true);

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
         last_watched_at = v_last_watched_at,
         metadata = v_next_meta
   where id = v_resource_id and user_id = v_user_id;

  select to_jsonb(lr) into v_out_res from public.learning_resources lr where id = v_resource_id;
  return v_out_res;
end;
$$;

revoke all on function public.learning_record_resource_progress(jsonb) from public, anon, authenticated;
grant execute on function public.learning_record_resource_progress(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
