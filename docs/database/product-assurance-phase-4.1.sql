-- Product Assurance Phase 4.1: complete source-derived text removal.
-- Apply after docs/database/product-assurance-phase-4.sql.
--
-- RA-REL-01 correction. Phase 4 removed the four confirmed-source evidence
-- columns but left three source-derived stores untouched:
--   1. the legacy ats_evidence.finding term;
--   2. requirement term lists and narrative inside ats_analyses.breakdown;
--   3. resume-improvement suggestions generated from the deleted resume.
-- This forward file closes those gaps. It keeps every score, algorithm version,
-- numeric aggregate and identity column unchanged. It does not widen who may
-- read or keep data.
begin;

-- 1. One analysis breakdown with source-derived text removed, numbers kept.
create or replace function public.ats_scrub_breakdown_text(p_breakdown jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_breakdown is null or jsonb_typeof(p_breakdown) <> 'object' then '{}'::jsonb
    else
      (p_breakdown
        - 'matched_terms' - 'partial_terms' - 'missing_terms' - 'section_summary'
        - 'source_integrity' - 'domain_gate' - 'summary')
      || '{"matched_terms":[],"partial_terms":[],"missing_terms":[],"section_summary":{}}'::jsonb
      || case
        when jsonb_typeof(p_breakdown->'summary') = 'object' then jsonb_build_object(
          'summary',
          (p_breakdown->'summary')
            - 'overall_inference' - 'focus_areas' - 'priority_actions'
            - 'section_guidance' - 'do_not_claim' - 'missing_terms'
            - 'partial_terms' - 'critical_missing' - 'preferred_missing'
            - 'section_summary' - 'domain_gate'
        )
        else '{}'::jsonb
      end
    end
$$;

-- 1b. The v8 acceptance must also reach the commit function. Phase 4 replaced
-- the two validators but not this function, so a database that still carried
-- the v7-only commit body refused every v8 report even after Phase 4. A real
-- pre-v8 upgrade test found this.
create or replace function public.ats_commit_confirmed_analysis(
  p_analysis_id uuid,
  p_user_id uuid,
  p_overall_score integer,
  p_breakdown jsonb,
  p_evidence jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  analysis public.ats_analyses;
  winner public.ats_analyses;
  item jsonb;
begin
  if jsonb_typeof(p_breakdown) <> 'object' or jsonb_typeof(p_evidence) <> 'array' then
    raise exception 'ATS commit payload is malformed';
  end if;
  if coalesce(p_breakdown->>'algorithm_version', '') not in ('evidence-keyword-coverage-v7-confirmed','evidence-keyword-coverage-v8-contextual') then
    raise exception 'ATS commit is only for a confirmed-source analysis';
  end if;
  select * into analysis
    from public.ats_analyses
   where id = p_analysis_id and user_id = p_user_id and status = 'processing'
   for update;
  if not found then
    select * into analysis
      from public.ats_analyses
     where id = p_analysis_id and user_id = p_user_id and status = 'completed';
    if found then
      return jsonb_build_object('analysis', to_jsonb(analysis), 'already_completed', true);
    end if;
    raise exception 'ATS analysis is not an owned processing record';
  end if;
  for item in select value from jsonb_array_elements(p_evidence)
  loop
    insert into public.ats_evidence (
      user_id, analysis_id, category, finding, requirement_text, requirement_type,
      resume_evidence_text, resume_section, source_reference,
      resume_source_reference, job_description_source_reference,
      match_status, score_contribution, rule_id, explanation
    ) values (
      p_user_id, p_analysis_id, item->>'category', item->>'requirement_text', item->>'requirement_text',
      item->>'requirement_type', nullif(item->>'resume_evidence_text', ''),
      nullif(item->>'resume_section', ''), nullif(item->>'resume_evidence_text', ''),
      item->'resume_source_reference', item->'job_description_source_reference',
      item->>'match_status', (item->>'score_contribution')::numeric, item->>'rule_id', item->>'explanation'
    );
  end loop;
  update public.ats_analyses
     set status = 'completed', overall_score = p_overall_score, breakdown = p_breakdown, completed_at = now()
   where id = p_analysis_id and user_id = p_user_id and status = 'processing'
   returning * into analysis;
  return jsonb_build_object('analysis', to_jsonb(analysis), 'already_completed', false);
exception
  when unique_violation then
    update public.ats_analyses
       set status = 'failed',
           breakdown = jsonb_build_object(
             'error_code', 'ats_analysis_exists',
             'error_message', 'A completed report already exists for these confirmed sources.'
           )
     where id = p_analysis_id and user_id = p_user_id and status = 'processing';
    select * into winner
      from public.ats_analyses
     where user_id = p_user_id
       and resume_source_revision_id = analysis.resume_source_revision_id
       and job_source_revision_id = analysis.job_source_revision_id
       and status = 'completed'
     limit 1;
    if found then
      return jsonb_build_object('analysis', to_jsonb(winner), 'already_completed', true);
    end if;
    raise;
end $$;

revoke all on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) from public;

-- 2. The completed-report guard allows only a scrub update, and only one that
-- keeps score, status, owner, algorithm version and term counts.
create or replace function public.ats_validate_analysis_revision_pair() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  expected integer;
  coverage numeric;
  contributed numeric;
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('app.ats_purge', true), '') = 'on' then
    if new.overall_score is distinct from old.overall_score
       or new.status is distinct from old.status
       or new.user_id is distinct from old.user_id
       or new.resume_version_id is distinct from old.resume_version_id
       or new.job_description_id is distinct from old.job_description_id
       or new.resume_source_revision_id is distinct from old.resume_source_revision_id
       or new.job_source_revision_id is distinct from old.job_source_revision_id
       or new.breakdown->>'algorithm_version' is distinct from old.breakdown->>'algorithm_version'
       or new.breakdown->>'total_terms' is distinct from old.breakdown->>'total_terms'
       or new.breakdown->>'keyword_coverage_score' is distinct from old.breakdown->>'keyword_coverage_score'
       or new.breakdown->>'required_score' is distinct from old.breakdown->>'required_score'
       or new.breakdown->>'preferred_score' is distinct from old.breakdown->>'preferred_score' then
      raise exception 'ATS purge may not change scores, versions or identity';
    end if;
    return new;
  end if;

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

-- 3. Scrub one revision's derivatives, including the legacy finding column and
-- the analysis term/narrative text. Numbers survive.
create or replace function public.ats_scrub_revision_evidence(
  p_revision_id uuid,
  p_user_id uuid
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  affected integer;
  affected_ids uuid[];
begin
  perform set_config('app.ats_purge', 'on', true);
  -- Capture the analyses before their revision pointer is cleared by the
  -- foreign key, so the breakdown scrub cannot miss the report.
  select array_agg(distinct e.analysis_id) into affected_ids
    from public.ats_evidence e
   where e.user_id = p_user_id
     and (e.resume_source_reference->>'source_revision_id' = p_revision_id::text
          or e.job_description_source_reference->>'source_revision_id' = p_revision_id::text);
  update public.ats_evidence e
     set finding = null,
         resume_evidence_text = null,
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

  if affected_ids is not null then
    update public.ats_analyses a
       set breakdown = public.ats_scrub_breakdown_text(a.breakdown)
     where a.user_id = p_user_id
       and (a.id = any(affected_ids)
            or a.resume_source_revision_id = p_revision_id
            or a.job_source_revision_id = p_revision_id);
  else
    update public.ats_analyses a
       set breakdown = public.ats_scrub_breakdown_text(a.breakdown)
     where a.user_id = p_user_id
       and (a.resume_source_revision_id = p_revision_id
            or a.job_source_revision_id = p_revision_id);
  end if;

  perform set_config('app.ats_purge', '', true);
  return affected;
end $$;

-- 4. Resume deletion also removes suggestions generated from that resume.
-- Improvement runs stay as an audit record; their suggestions are the derived
-- text. Restore is not supported, so this is a final removal.
create or replace function public.ats_scrub_improvement_suggestions(
  p_user_id uuid,
  p_resume_id uuid
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  affected integer;
begin
  delete from public.resume_suggestions s
   using public.resume_improvement_runs r, public.resume_versions v
   where s.run_id = r.id
     and r.resume_version_id = v.id
     and v.resume_id = p_resume_id
     and v.user_id = p_user_id
     and r.user_id = p_user_id
     and s.user_id = p_user_id;
  get diagnostics affected = row_count;
  return affected;
end $$;

create or replace function public.ats_purge_revisions_for_deleted_resume() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ats_scrub_improvement_suggestions(new.user_id, new.id);
  delete from public.ats_source_revisions r using public.resume_versions v
  where r.resume_version_id = v.id and v.resume_id = new.id and r.user_id = new.user_id;

  -- Legacy reports (v6 and earlier) carry no revision pointer and were never
  -- covered by the revision-delete trigger. Scrub their resume-derived text
  -- here, through the same narrow purge flag. Scores are not touched.
  perform set_config('app.ats_purge', 'on', true);
  update public.ats_evidence e
     set finding = null,
         source_reference = null,
         resume_evidence_text = null,
         resume_section = null,
         explanation = null,
         resume_source_reference = null,
         match_status = 'unavailable'
   where e.user_id = new.user_id
     and e.analysis_id in (
       select a.id from public.ats_analyses a
         join public.resume_versions v on v.id = a.resume_version_id
        where v.resume_id = new.id and v.user_id = new.user_id
          and a.resume_source_revision_id is null
     );
  update public.ats_analyses a
     set breakdown = public.ats_scrub_breakdown_text(a.breakdown)
   where a.user_id = new.user_id
     and a.resume_source_revision_id is null
     and a.resume_version_id in (
       select v.id from public.resume_versions v
        where v.resume_id = new.id and v.user_id = new.user_id
     );
  perform set_config('app.ats_purge', '', true);
  return new;
end $$;

-- 5. Resume improvement workflow columns used by the application layer.
alter table public.resume_improvement_runs
  add column if not exists job_description_id uuid references public.job_descriptions(id) on delete set null,
  add column if not exists ats_analysis_id uuid references public.ats_analyses(id) on delete set null,
  add column if not exists provider text,
  add column if not exists model text,
  add column if not exists prompt_version text,
  add column if not exists requested_sections jsonb,
  add column if not exists validation_summary jsonb,
  add column if not exists error_code text,
  add column if not exists completed_at timestamptz;

alter table public.resume_suggestions
  add column if not exists analysis_id uuid references public.ats_analyses(id) on delete set null,
  add column if not exists resume_version_id uuid references public.resume_versions(id) on delete set null,
  add column if not exists section_key text,
  add column if not exists source_block_id text,
  add column if not exists source_text_hash text,
  add column if not exists reason text,
  add column if not exists suggestion_type text,
  add column if not exists evidence_references jsonb,
  add column if not exists validation_status text,
  add column if not exists validation_issues jsonb,
  add column if not exists decision text default 'pending',
  add column if not exists candidate_text text,
  add column if not exists decided_at timestamptz;

alter table public.resume_versions
  add column if not exists created_from_version_id uuid references public.resume_versions(id) on delete set null,
  add column if not exists improvement_run_id uuid references public.resume_improvement_runs(id) on delete set null,
  add column if not exists change_metadata jsonb;

alter table public.resume_exports
  add column if not exists export_format text,
  add column if not exists filename text;

-- 6. Validate the two Phase 2.1 foreign keys that were added NOT VALID.
-- They are still enforced for new rows; validation makes the whole table agree
-- and lets the planner trust them. On a large table this takes a brief lock;
-- run it in a maintenance window.
alter table public.ats_analyses validate constraint ats_analyses_resume_version_fk;
alter table public.ats_analyses validate constraint ats_analyses_job_description_fk;

-- 6. Execution limits: no caller role gains a new function.
revoke all on function public.ats_scrub_breakdown_text(jsonb) from public;
revoke all on function public.ats_scrub_improvement_suggestions(uuid, uuid) from public;
revoke all on function public.ats_scrub_revision_evidence(uuid, uuid) from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.ats_scrub_breakdown_text(jsonb) to service_role';
    execute 'grant execute on function public.ats_scrub_improvement_suggestions(uuid, uuid) to service_role';
    execute 'grant execute on function public.ats_scrub_revision_evidence(uuid, uuid) to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname in ('authenticated', 'anon')) then
    execute 'revoke all on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) from authenticated, anon';
    execute 'revoke all on function public.ats_scrub_breakdown_text(jsonb) from authenticated, anon';
    execute 'revoke all on function public.ats_scrub_improvement_suggestions(uuid, uuid) from authenticated, anon';
  end if;
end
$grants$;

notify pgrst, 'reload schema';
commit;
