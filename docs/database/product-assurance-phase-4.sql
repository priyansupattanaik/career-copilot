-- Product Assurance Phase 4: approved ATS retention and completion policies.
-- Apply after docs/database/ats-phase5-integrity.sql and
-- docs/database/product-assurance-phase-2.1-resume-lifecycle.sql.
--
-- RA-REL-01: deleting a source removes derived personal text from every
--   persisted derivative (evidence quotation, source reference, explanation,
--   section, and a deleted private JD's requirement text), marks the evidence
--   unavailable, and keeps the historical score, algorithm version and the
--   numeric contributions. It never touches unrelated sources.
-- RA-REL-08: historical reports are never rewritten. Only the scrub path may
--   change a completed report's derivative text, and never its score.
-- RA-REL-14: completion stays atomic; a failed commit leaves no visible report.
--
-- The scrub path is narrow: it requires the app.ats_purge transaction flag, it
-- refuses to change identity, category, requirement type or contribution, and
-- only the trigger functions below set the flag.
begin;

-- 1. Evidence validation allows a scrub update, and only a scrub update.
create or replace function public.ats_validate_evidence_row() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent public.ats_analyses;
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('app.ats_purge', true), '') = 'on' then
    if new.user_id is distinct from old.user_id
       or new.analysis_id is distinct from old.analysis_id
       or new.category is distinct from old.category
       or new.requirement_type is distinct from old.requirement_type
       or new.score_contribution is distinct from old.score_contribution
       or new.rule_id is distinct from old.rule_id then
      raise exception 'ATS scrub may not change scores, identity or evidence class';
    end if;
    return new;
  end if;

  select * into parent from public.ats_analyses where id = new.analysis_id;
  if not found then
    raise exception 'ATS evidence requires an analysis';
  end if;
  if parent.resume_source_revision_id is null and parent.job_source_revision_id is null
     and coalesce(parent.breakdown->>'algorithm_version', '') not in ('evidence-keyword-coverage-v7-confirmed','evidence-keyword-coverage-v8-contextual') then
    return new;
  end if;
  if parent.status = 'completed' then
    raise exception 'Completed analysis evidence is immutable';
  end if;
  if new.user_id is distinct from parent.user_id
     or new.requirement_text is null or btrim(new.requirement_text) = ''
     or new.requirement_type not in ('required', 'preferred')
     or new.category is distinct from 'keyword_coverage'
     or new.score_contribution is null or new.score_contribution < 0 or new.score_contribution > 100
     or new.resume_source_reference->>'source_revision_id' is distinct from parent.resume_source_revision_id::text
     or new.job_description_source_reference->>'source_revision_id' is distinct from parent.job_source_revision_id::text then
    raise exception 'ATS evidence row is inconsistent';
  end if;
  return new;
end $$;

-- 1b. A deleted working source may clear its legacy pointer on a completed
-- report (FK set null). Score, breakdown, status and revision pointers stay.
create or replace function public.ats_validate_analysis_revision_pair() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  expected integer;
  coverage numeric;
  contributed numeric;
begin
  if tg_op = 'UPDATE' and old.status = 'completed' and
     old.breakdown->>'algorithm_version' in ('evidence-keyword-coverage-v7-confirmed','evidence-keyword-coverage-v8-contextual') then
    if new.breakdown is distinct from old.breakdown or new.overall_score is distinct from old.overall_score
      or new.status is distinct from old.status or new.user_id is distinct from old.user_id
      or (new.resume_version_id is not null and new.resume_version_id is distinct from old.resume_version_id)
      or (new.job_description_id is not null and new.job_description_id is distinct from old.job_description_id)
      or (new.resume_source_revision_id is not null and new.resume_source_revision_id is distinct from old.resume_source_revision_id)
      or (new.job_source_revision_id is not null and new.job_source_revision_id is distinct from old.job_source_revision_id) then
      raise exception 'Completed confirmed-source analysis is immutable';
    end if;
    return new;
  end if;
  if new.resume_source_revision_id is null and new.job_source_revision_id is null
     and coalesce(new.breakdown->>'algorithm_version','') not in ('evidence-keyword-coverage-v7-confirmed','evidence-keyword-coverage-v8-contextual') then
    return new;
  end if;
  if new.status = 'failed' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'processing' and new.status = old.status
    and new.breakdown is not distinct from old.breakdown
    and (new.resume_source_revision_id is not distinct from old.resume_source_revision_id or new.resume_source_revision_id is null)
    and (new.job_source_revision_id is not distinct from old.job_source_revision_id or new.job_source_revision_id is null)
    and (new.resume_source_revision_id is distinct from old.resume_source_revision_id
         or new.job_source_revision_id is distinct from old.job_source_revision_id) then
    return new;
  end if;
  if not exists (select 1 from public.ats_source_revisions r
      where r.id = new.resume_source_revision_id and r.user_id = new.user_id and r.resume_version_id = new.resume_version_id)
    or not exists (select 1 from public.ats_source_revisions j
      where j.id = new.job_source_revision_id and j.user_id = new.user_id and j.job_description_id = new.job_description_id) then
    raise exception 'ATS analysis requires a matching owner-scoped revision pair';
  end if;
  if new.status = 'completed' then
    expected := (new.breakdown->>'total_terms')::integer;
    if expected is null or expected < 1 or
      (select count(*) from public.ats_evidence e where e.analysis_id = new.id) <> expected or
      (select count(distinct lower(e.requirement_text)) from public.ats_evidence e
       where e.analysis_id = new.id and e.user_id = new.user_id and e.score_contribution is not null
         and e.requirement_type in ('required','preferred')
         and e.resume_source_reference->>'source_revision_id' = new.resume_source_revision_id::text
         and e.job_description_source_reference->>'source_revision_id' = new.job_source_revision_id::text) <> expected then
      raise exception 'ATS analysis evidence is incomplete';
    end if;
    if exists (
      select 1 from public.ats_evidence e
      where e.analysis_id = new.id and (
        e.user_id is distinct from new.user_id
        or e.requirement_text is null or btrim(e.requirement_text) = ''
        or e.requirement_type not in ('required', 'preferred')
        or e.category is distinct from 'keyword_coverage'
        or e.score_contribution is null or e.score_contribution < 0 or e.score_contribution > 100
        or e.resume_source_reference->>'source_revision_id' is distinct from new.resume_source_revision_id::text
        or e.job_description_source_reference->>'source_revision_id' is distinct from new.job_source_revision_id::text
      )
    ) then
      raise exception 'ATS analysis evidence is inconsistent';
    end if;
    coverage := round(coalesce((new.breakdown->>'keyword_coverage_score')::numeric, -1), 2);
    select round(coalesce(sum(e.score_contribution), 0), 2) into contributed
      from public.ats_evidence e where e.analysis_id = new.id;
    if abs(contributed - coverage) > 0.02 then
      raise exception 'ATS analysis coverage does not match evidence contributions';
    end if;
  end if;
  return new;
end $$;


-- 2. Scrub one revision's derivatives. Runs before the revision row is removed,
-- so every deletion path (resume, version, JD, account, direct revision) is
-- covered by one choke point.
create or replace function public.ats_scrub_revision_evidence(
  p_revision_id uuid,
  p_user_id uuid
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  affected integer;
begin
  perform set_config('app.ats_purge', 'on', true);
  update public.ats_evidence e
     set resume_evidence_text = null,
         source_reference = null,
         resume_section = null,
         explanation = null,
         match_status = 'unavailable',
         resume_source_reference = case
           when e.resume_source_reference->>'source_revision_id' = p_revision_id::text
           then null else e.resume_source_reference end,
         job_description_source_reference = case
           when e.job_description_source_reference->>'source_revision_id' = p_revision_id::text
           then null else e.job_description_source_reference end,
         requirement_text = case
           when e.job_description_source_reference->>'source_revision_id' = p_revision_id::text
           then '[removed] ' || e.id::text
           else e.requirement_text end
   where e.user_id = p_user_id
     and (e.resume_source_reference->>'source_revision_id' = p_revision_id::text
          or e.job_description_source_reference->>'source_revision_id' = p_revision_id::text);
  get diagnostics affected = row_count;
  perform set_config('app.ats_purge', '', true);
  return affected;
end $$;

create or replace function public.ats_scrub_on_revision_delete() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ats_scrub_revision_evidence(old.id, old.user_id);
  return old;
end $$;

drop trigger if exists ats_scrub_on_revision_delete on public.ats_source_revisions;
create trigger ats_scrub_on_revision_delete
before delete on public.ats_source_revisions
for each row execute function public.ats_scrub_on_revision_delete();

-- 3. Atomic completion: one call refuses partial state, and a retry after a lost
-- response returns the completed report instead of adding duplicate evidence.
create or replace function public.ats_abandon_processing(
  p_analysis_id uuid,
  p_user_id uuid,
  p_error_code text,
  p_error_message text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  analysis public.ats_analyses;
begin
  if coalesce(p_error_code, '') = '' or coalesce(p_error_message, '') = '' then
    raise exception 'ATS failure needs a code and a message';
  end if;
  select * into analysis from public.ats_analyses
   where id = p_analysis_id and user_id = p_user_id for update;
  if not found then
    raise exception 'ATS analysis is not an owned record';
  end if;
  if analysis.status = 'completed' then
    return jsonb_build_object('removed', false, 'status', 'completed');
  end if;
  -- A processing report keeps no evidence if completion failed.
  delete from public.ats_evidence
   where analysis_id = p_analysis_id and user_id = p_user_id;
  update public.ats_analyses
     set status = 'failed',
         breakdown = jsonb_build_object('error_code', p_error_code, 'error_message', p_error_message)
   where id = p_analysis_id and user_id = p_user_id;
  return jsonb_build_object('removed', true, 'status', 'failed');
end $$;

-- 4. Keep RM ownership: run as the caller, and let service_role execute.
revoke all on function public.ats_scrub_revision_evidence(uuid, uuid) from public;
revoke all on function public.ats_scrub_on_revision_delete() from public;
revoke all on function public.ats_abandon_processing(uuid, uuid, text, text) from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ats_abandon_processing(uuid, uuid, text, text) to service_role';
    execute 'grant execute on function public.ats_scrub_revision_evidence(uuid, uuid) to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.ats_abandon_processing(uuid, uuid, text, text) from authenticated';
    execute 'revoke all on function public.ats_scrub_revision_evidence(uuid, uuid) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.ats_abandon_processing(uuid, uuid, text, text) from anon';
    execute 'revoke all on function public.ats_scrub_revision_evidence(uuid, uuid) from anon';
  end if;
end
$grants$;

notify pgrst, 'reload schema';
commit;
