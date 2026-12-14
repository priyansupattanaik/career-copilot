-- Community Phase 2: Profile Publication Policy, Indexed Search & Atomic Public Profile RPC
-- Additive, idempotent migration. Fails closed for private, limited, or missing privacy rows.

begin;

alter table public.privacy_preferences
  add column if not exists profile_visibility text not null default 'private'
    check (profile_visibility in ('private', 'limited', 'public')),
  add column if not exists camera_permission text not null default 'ask',
  add column if not exists microphone_permission text not null default 'ask',
  add column if not exists recording_retention_days integer not null default 0,
  add column if not exists resume_processing_consent boolean not null default false,
  add column if not exists job_recommendation_consent boolean not null default false;

create index if not exists idx_privacy_preferences_published
  on public.privacy_preferences (user_id, public_profile, profile_visibility)
  where public_profile = true and profile_visibility = 'public';

create index if not exists idx_profiles_public_search_tsv
  on public.profiles
  using gin (
    to_tsvector(
      'simple',
      coalesce(username, '') || ' ' ||
      coalesce(full_name, '') || ' ' ||
      coalesce(target_role, '') || ' ' ||
      coalesce(location, '')
    )
  );

create or replace function public.community_search_profiles(
  p_query text,
  p_limit integer default 20,
  p_cursor_tier integer default null,
  p_cursor_name text default null,
  p_cursor_username text default null,
  p_cursor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_clean text;
  v_tokens text[];
  v_limit integer := greatest(1, least(50, coalesce(p_limit, 20)));
  v_rows jsonb := '[]'::jsonb;
begin
  v_clean := btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g'));
  if left(v_clean, 1) = '@' then
    v_clean := ltrim(substr(v_clean, 2));
  end if;
  if char_length(v_clean) < 2 then
    return '[]'::jsonb;
  end if;

  v_tokens := regexp_split_to_array(lower(v_clean), '\s+');

  select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb)
    into v_rows
    from (
      select
        p.id,
        p.username,
        p.full_name,
        p.avatar_url,
        p.avatar_path,
        p.target_role,
        p.target_role as current_role,
        p.location,
        case
          when lower(p.username) = lower(v_clean) then 0
          when lower(coalesce(p.full_name, '')) = lower(v_clean) then 1
          else 2
        end as rank_tier,
        lower(coalesce(p.full_name, '')) as sort_name,
        lower(p.username) as sort_username
      from public.profiles p
      join public.privacy_preferences pp on pp.user_id = p.id
      where p.username is not null
        and btrim(p.username) <> ''
        and pp.public_profile = true
        and pp.profile_visibility = 'public'
        and not exists (
          select 1
          from unnest(v_tokens) as tok(val)
          where char_length(tok.val) > 0
            and (
              lower(
                coalesce(p.username, '') || ' ' ||
                coalesce(p.full_name, '') || ' ' ||
                coalesce(p.target_role, '') || ' ' ||
                coalesce(p.location, '')
              ) not like '%' || replace(replace(replace(tok.val, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
            )
        )
        and (
          p_cursor_tier is null
          or (
            case
              when lower(p.username) = lower(v_clean) then 0
              when lower(coalesce(p.full_name, '')) = lower(v_clean) then 1
              else 2
            end,
            lower(coalesce(p.full_name, '')),
            lower(p.username),
            p.id
          ) > (p_cursor_tier, coalesce(p_cursor_name, ''), coalesce(p_cursor_username, ''), p_cursor_id)
        )
      order by rank_tier asc, sort_name asc, sort_username asc, p.id asc
      limit v_limit + 1
    ) q;

  return v_rows;
end;
$$;

revoke all on function public.community_search_profiles(text, integer, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function public.community_search_profiles(text, integer, integer, text, text, uuid) to service_role;

create or replace function public.community_get_public_profile(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_norm text := lower(btrim(coalesce(p_username, '')));
  v_profile record;
  v_sections jsonb;
begin
  if v_norm = '' then
    return null;
  end if;

  select
    p.id,
    p.username,
    p.full_name,
    p.avatar_url,
    p.avatar_path,
    p.bio,
    p.location,
    p.target_role,
    p.years_experience
  into v_profile
  from public.profiles p
  join public.privacy_preferences pp on pp.user_id = p.id
  where lower(p.username) = v_norm
    and pp.public_profile = true
    and pp.profile_visibility = 'public'
  limit 1;

  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'skills', coalesce((select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category, 'level', s.level)) from public.candidate_skills s where s.user_id = v_profile.id), '[]'::jsonb),
    'experiences', coalesce((select jsonb_agg(jsonb_build_object('company', e.company, 'role', e.role, 'start_date', e.start_date, 'end_date', e.end_date, 'is_current', e.is_current, 'description', e.description, 'highlights', e.highlights)) from public.candidate_experiences e where e.user_id = v_profile.id), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('name', pr.name, 'description', pr.description, 'role', pr.role, 'technologies', pr.technologies, 'url', pr.url)) from public.candidate_projects pr where pr.user_id = v_profile.id), '[]'::jsonb),
    'education', coalesce((select jsonb_agg(jsonb_build_object('institution', ed.institution, 'degree', ed.degree, 'field_of_study', ed.field_of_study, 'start_date', ed.start_date, 'end_date', ed.end_date)) from public.candidate_education ed where ed.user_id = v_profile.id), '[]'::jsonb),
    'certifications', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'issuer', c.issuer, 'issue_date', c.issue_date, 'expiry_date', c.expiry_date, 'credential_url', c.credential_url)) from public.candidate_certifications c where c.user_id = v_profile.id), '[]'::jsonb),
    'languages', coalesce((select jsonb_agg(jsonb_build_object('language', l.language, 'proficiency', l.proficiency)) from public.candidate_languages l where l.user_id = v_profile.id), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(jsonb_build_object('label', lk.label, 'url', lk.url)) from public.candidate_links lk where lk.user_id = v_profile.id), '[]'::jsonb)
  ) into v_sections;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'username', v_profile.username,
      'full_name', v_profile.full_name,
      'avatar_url', v_profile.avatar_url,
      'avatar_path', v_profile.avatar_path,
      'bio', v_profile.bio,
      'location', v_profile.location,
      'target_role', v_profile.target_role,
      'current_role', v_profile.target_role,
      'years_experience', v_profile.years_experience
    ),
    'sections', v_sections
  );
end;
$$;

revoke all on function public.community_get_public_profile(text) from public, anon, authenticated;
grant execute on function public.community_get_public_profile(text) to service_role;

notify pgrst, 'reload schema';
commit;
