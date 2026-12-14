-- Community Phase 3: Career Commons
-- Additive, idempotent migration. Corrects COM-DAT-01 (target role mislabelled as
-- current occupation), COM-SRCH-02 (search-field parity), COM-PERF-01 (index that
-- cannot serve the matching predicate) and the Phase 2 cursor / read-consistency
-- observations. Phase 2 evidence in audit-output/ is historical and is NOT edited.
--
-- Publication policy is unchanged and continues to fail closed:
--   valid username AND authoritative privacy row AND public_profile = true
--   AND profile_visibility = 'public'.

begin;

-- -----------------------------------------------------------------------------
-- 1. COM-DAT-01 — honest current-occupation derivation
--
-- public.profiles has no current_role column: the only persisted role field is
-- target_role, which the Settings profile contract maps "current_role" onto
-- (backend/app/database/client.py => profiles: {"current_role": "target_role"}).
-- target_role is therefore an ASPIRATION, never an occupation. It must never be
-- re-labelled as current employment.
--
-- Rule adopted here: the current occupation is derived ONLY from an explicit
-- owner-declared current experience row:
--   * exactly one candidate_experiences row with is_current = true
--     and a non-empty role  -> that role is the current occupation
--   * zero such rows          -> unknown (NULL); omitted, never fabricated
--   * two or more such rows   -> ambiguous (NULL); omitted, never guessed
--
-- Deliberate limitations (documented, not defects):
--   * The most recent experience is never assumed to be current; only the
--     explicit is_current flag is authoritative.
--   * A profile whose only experience rows have is_current = false therefore has
--     an unknown current occupation even if those rows end in a future date.
-- -----------------------------------------------------------------------------
create or replace function public.community_derived_current_role(p_user_id uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $fn$
  select case when count(*) = 1 then max(btrim(e.role)) end
  from public.candidate_experiences e
  where e.user_id = p_user_id
    and e.is_current is true
    and btrim(coalesce(e.role, '')) <> '';
$fn$;

revoke all on function public.community_derived_current_role(uuid) from public;
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.community_derived_current_role(uuid) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.community_derived_current_role(uuid) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.community_derived_current_role(uuid) to service_role';
  end if;
end
$do$;

-- -----------------------------------------------------------------------------
-- 2. COM-PERF-01 — replace the index that cannot serve the predicate
--
-- idx_profiles_public_search_tsv is a GIN index over to_tsvector(...). The active
-- predicate is a lower-case wildcard substring match (lower(...) LIKE '%tok%'),
-- which full-text tsvector matching cannot serve. The index was therefore never
-- used and only cost write maintenance. It is replaced by a trigram GIN index
-- over the exact concatenated expression the predicate evaluates, which CAN
-- serve LIKE '%…%' without changing substring semantics.
--
-- pg_trgm is created only where available so the migration applies cleanly to a
-- stripped local catalogue; Supabase ships pg_trgm by default.
-- -----------------------------------------------------------------------------
drop index if exists public.idx_profiles_public_search_tsv;

do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_trgm') then
    execute 'create extension if not exists pg_trgm';
  end if;
end
$do$;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_trgm') then
    execute $idx$
      create index if not exists idx_profiles_public_search_trgm
        on public.profiles
        using gin (
          (
            lower(
              coalesce(username, '') || ' ' ||
              coalesce(full_name, '') || ' ' ||
              coalesce(target_role, '') || ' ' ||
              coalesce(location, '')
            )
          ) gin_trgm_ops
        )
    $idx$;
  end if;
end
$do$;

-- -----------------------------------------------------------------------------
-- 3. COM-SRCH-02 — one authoritative searchable-field contract
--
-- Searchable persisted and published fields (and only these):
--     username, full_name, target_role, location
--
-- These are exactly the four fields the trigram expression index covers, exactly
-- the fields the FastAPI helper (SEARCHABLE_PUBLIC_FIELDS) searches, and exactly
-- the fields the frontend contract advertises. Fields that do not exist in
-- public.profiles (headline, current_role, career_level, career_goal) are NOT
-- searchable and are no longer advertised.
--
-- community_like_escape() escapes the LIKE metacharacters so a literal '%' or '_'
-- typed by a user is matched literally instead of acting as a wildcard. Backslash is
-- PostgreSQL's default LIKE escape character, so no ESCAPE clause is needed — which
-- keeps the pattern parameterised and therefore eligible for a trigram index scan.
-- -----------------------------------------------------------------------------
create or replace function public.community_like_escape(p_value text)
returns text
language sql
immutable
as $fn$
  select replace(replace(replace(coalesce(p_value, ''), '\', '\\'), '%', '\%'), '_', '\_');
$fn$;

revoke all on function public.community_like_escape(text) from public;

-- Phase 2 shipped a 6-argument version carrying the profile UUID inside the
-- cursor. The UUID is not required as a keyset tiebreaker: profiles_username_lower_unique
-- already guarantees uniqueness on lower(username), so the live tiebreaker is
-- (rank_tier, lower(full_name), lower(username)). Dropping the old overload keeps
-- PostgREST from resolving an ambiguous RPC.
drop function if exists public.community_search_profiles(text, integer, integer, text, text, uuid);

create or replace function public.community_search_profiles(
  p_query text,
  p_limit integer default 20,
  p_cursor_tier integer default null,
  p_cursor_name text default null,
  p_cursor_username text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_clean text;
  v_tokens text[];
  v_limit integer := greatest(1, least(50, coalesce(p_limit, 20)));
  v_rows jsonb := '[]'::jsonb;
  v_searchable text;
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
        p.username,
        p.full_name,
        p.avatar_url,
        p.avatar_path,
        p.target_role,
        public.community_derived_current_role(p.id) as current_role,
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
        -- Single-token branch is written as a top-level disjunct so the trigram
        -- index can serve the expression; multi-token keeps AND-over-tokens and
        -- is served by a scan (documented scaling limitation).
        and (
          cardinality(v_tokens) <> 1
          or lower(
               coalesce(p.username, '') || ' ' ||
               coalesce(p.full_name, '') || ' ' ||
               coalesce(p.target_role, '') || ' ' ||
               coalesce(p.location, '')
             ) like '%' || public.community_like_escape(v_tokens[1]) || '%'
        )
        and (
          cardinality(v_tokens) = 1
          or not exists (
            select 1
            from unnest(v_tokens) as tok(val)
            where char_length(tok.val) > 0
              and (
                lower(
                  coalesce(p.username, '') || ' ' ||
                  coalesce(p.full_name, '') || ' ' ||
                  coalesce(p.target_role, '') || ' ' ||
                  coalesce(p.location, '')
                ) not like '%' || public.community_like_escape(tok.val) || '%'
              )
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
            lower(p.username)
          ) > (p_cursor_tier, coalesce(p_cursor_name, ''), coalesce(p_cursor_username, ''))
        )
      order by rank_tier asc, sort_name asc, sort_username asc
      limit v_limit + 1
    ) q;

  return v_rows;
end;
$$;

revoke all on function public.community_search_profiles(text, integer, integer, text, text) from public;
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.community_search_profiles(text, integer, integer, text, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.community_search_profiles(text, integer, integer, text, text) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.community_search_profiles(text, integer, integer, text, text) to service_role';
  end if;
end
$do$;

-- -----------------------------------------------------------------------------
-- 4. COM-DAT-01 / read consistency — one snapshot for header and sections
--
-- Phase 2 built the header with one SELECT ... INTO and the child sections with a
-- second SELECT. Under READ COMMITTED each statement takes a new snapshot, so a
-- header read and its sections could straddle a concurrent visibility or section
-- commit. This version evaluates everything in a SINGLE statement, so one
-- snapshot covers the publication check and every child section together, and the
-- function is declared STABLE.
--
-- Guarantee: a request observes the publication state of one snapshot. Requests
-- that begin after a visibility change commits fail closed. Content already
-- delivered to a client before that commit cannot be recalled — no claim is made
-- that it can.
--
-- The payload returned here is privileged (it carries profile id / avatar_path so
-- the API can mint a scoped avatar URL). The external FastAPI projection removes
-- them by allowlist; that boundary is verified in the Phase 3 evidence.
-- -----------------------------------------------------------------------------
create or replace function public.community_get_public_profile(p_username text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id,
      'username', p.username,
      'full_name', p.full_name,
      'avatar_url', p.avatar_url,
      'avatar_path', p.avatar_path,
      'bio', p.bio,
      'location', p.location,
      'target_role', p.target_role,
      'current_role', public.community_derived_current_role(p.id),
      'years_experience', p.years_experience
    ),
    'sections', jsonb_build_object(
      'skills', coalesce((
        select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category, 'level', s.level) order by s.name)
        from public.candidate_skills s where s.user_id = p.id), '[]'::jsonb),
      'experiences', coalesce((
        select jsonb_agg(jsonb_build_object(
          'company', e.company,
          'role', e.role,
          'start_date', e.start_date,
          'end_date', e.end_date,
          'is_current', e.is_current,
          'description', e.description,
          'highlights', e.highlights) order by e.is_current desc nulls last, e.start_date desc nulls last, e.company)
        from public.candidate_experiences e where e.user_id = p.id), '[]'::jsonb),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', pr.name,
          'description', pr.description,
          'role', pr.role,
          'technologies', pr.technologies,
          'url', pr.url) order by pr.name)
        from public.candidate_projects pr where pr.user_id = p.id), '[]'::jsonb),
      'education', coalesce((
        select jsonb_agg(jsonb_build_object(
          'institution', ed.institution,
          'degree', ed.degree,
          'field_of_study', ed.field_of_study,
          'start_date', ed.start_date,
          'end_date', ed.end_date) order by ed.institution)
        from public.candidate_education ed where ed.user_id = p.id), '[]'::jsonb),
      'certifications', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', c.name,
          'issuer', c.issuer,
          'issue_date', c.issue_date,
          'expiry_date', c.expiry_date,
          'credential_url', c.credential_url) order by c.name)
        from public.candidate_certifications c where c.user_id = p.id), '[]'::jsonb),
      'languages', coalesce((
        select jsonb_agg(jsonb_build_object('language', l.language, 'proficiency', l.proficiency) order by l.language)
        from public.candidate_languages l where l.user_id = p.id), '[]'::jsonb),
      'links', coalesce((
        select jsonb_agg(jsonb_build_object('label', lk.label, 'url', lk.url) order by lk.label)
        from public.candidate_links lk where lk.user_id = p.id), '[]'::jsonb)
    )
  )
  from public.profiles p
  join public.privacy_preferences pp on pp.user_id = p.id
  where lower(p.username) = lower(btrim(coalesce(p_username, '')))
    and btrim(coalesce(p.username, '')) <> ''
    and pp.public_profile is true
    and pp.profile_visibility = 'public'
  limit 1;
$$;

revoke all on function public.community_get_public_profile(text) from public;
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.community_get_public_profile(text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.community_get_public_profile(text) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.community_get_public_profile(text) to service_role';
  end if;
end
$do$;

notify pgrst, 'reload schema';
commit;
