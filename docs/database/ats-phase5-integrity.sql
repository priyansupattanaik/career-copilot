-- Phase 5 additive integrity for confirmed-source ATS reports.
-- Apply after docs/database/ats-confirmed-source-revisions.sql.
-- Does not enable ATS_CONFIRMED_SOURCES_ENABLED and does not rewrite stored scores.
--
-- Lease: ats_expire_abandoned_processing marks a processing row failed only after
-- the caller-supplied age. The application uses 900 seconds. A live comparison
-- finishes well inside the 12-second provider cap, so 15 minutes cannot expire
-- an active request and does not treat a merely slow run as abandoned.
-- Rows whose source revision was removed are included once they pass that age.
-- The row is marked failed. It is not deleted.
begin;

create unique index if not exists ats_one_processing_per_source_pair
  on public.ats_analyses (user_id, resume_source_revision_id, job_source_revision_id)
  where status = 'processing'
    and resume_source_revision_id is not null
    and job_source_revision_id is not null;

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
      or new.resume_version_id is distinct from old.resume_version_id
      or new.job_description_id is distinct from old.job_description_id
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

create or replace function public.ats_validate_evidence_row() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent public.ats_analyses;
begin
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

drop trigger if exists ats_validate_evidence_row on public.ats_evidence;
create trigger ats_validate_evidence_row
before insert or update on public.ats_evidence
for each row execute function public.ats_validate_evidence_row();

-- Runs at commit, after a parent delete has cascaded. A completed v7 report
-- therefore cannot lose evidence unless the report itself is deleted.
create or replace function public.ats_recheck_completed_evidence() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent_id uuid;
  parent public.ats_analyses;
  expected integer;
  coverage numeric;
  contributed numeric;
begin
  parent_id := case when tg_op = 'DELETE' then old.analysis_id else new.analysis_id end;
  select * into parent from public.ats_analyses where id = parent_id;
  if not found or parent.status <> 'completed'
     or parent.breakdown->>'algorithm_version' is not null and coalesce(parent.breakdown->>'algorithm_version','') not in ('evidence-keyword-coverage-v7-confirmed','evidence-keyword-coverage-v8-contextual') then
    return null;
  end if;
  expected := (parent.breakdown->>'total_terms')::integer;
  if expected is null or expected < 1
     or (select count(*) from public.ats_evidence e where e.analysis_id = parent.id) <> expected
     or (select count(distinct lower(e.requirement_text)) from public.ats_evidence e
         where e.analysis_id = parent.id) <> expected then
    raise exception 'Completed analysis evidence cannot be removed without the report';
  end if;
  coverage := round(coalesce((parent.breakdown->>'keyword_coverage_score')::numeric, -1), 2);
  select round(coalesce(sum(e.score_contribution), 0), 2) into contributed
    from public.ats_evidence e where e.analysis_id = parent.id;
  if abs(contributed - coverage) > 0.02 then
    raise exception 'Completed analysis evidence cannot be removed without the report';
  end if;
  return null;
end $$;

drop trigger if exists ats_recheck_completed_evidence on public.ats_evidence;
create constraint trigger ats_recheck_completed_evidence
after insert or update or delete on public.ats_evidence
deferrable initially deferred
for each row execute function public.ats_recheck_completed_evidence();

create or replace function public.ats_expire_abandoned_processing(
  p_user_id uuid,
  p_lease_seconds integer
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  expired integer;
begin
  if p_lease_seconds < 60 or p_lease_seconds > 86400 then
    raise exception 'ATS processing lease is outside the allowed range';
  end if;
  update public.ats_analyses
     set status = 'failed',
         breakdown = jsonb_build_object(
           'error_code', 'ats_processing_expired',
           'error_message', 'The analysis was abandoned before it finished.'
         )
   where user_id = p_user_id
     and status = 'processing'
     and coalesce(started_at, created_at) < now() - make_interval(secs => p_lease_seconds);
  get diagnostics expired = row_count;
  return expired;
end $$;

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
      p_user_id,
      p_analysis_id,
      item->>'category',
      item->>'requirement_text',
      item->>'requirement_text',
      item->>'requirement_type',
      nullif(item->>'resume_evidence_text', ''),
      nullif(item->>'resume_section', ''),
      nullif(item->>'resume_evidence_text', ''),
      item->'resume_source_reference',
      item->'job_description_source_reference',
      item->>'match_status',
      (item->>'score_contribution')::numeric,
      item->>'rule_id',
      item->>'explanation'
    );
  end loop;
  update public.ats_analyses
     set status = 'completed',
         overall_score = p_overall_score,
         breakdown = p_breakdown,
         completed_at = now()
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

revoke all on function public.ats_expire_abandoned_processing(uuid, integer) from public;
revoke all on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.ats_expire_abandoned_processing(uuid, integer) from anon';
    execute 'revoke all on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.ats_expire_abandoned_processing(uuid, integer) from authenticated';
    execute 'revoke all on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ats_expire_abandoned_processing(uuid, integer) to service_role';
    execute 'grant execute on function public.ats_commit_confirmed_analysis(uuid, uuid, integer, jsonb, jsonb) to service_role';
  end if;
end
$grants$;

notify pgrst, 'reload schema';
commit;
