-- Apply after supabase-schema.sql. Keep ATS_CONFIRMED_SOURCES_ENABLED=false until local validation.
begin;

create table if not exists public.ats_source_revisions (
  id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  resume_version_id uuid references public.resume_versions(id) on delete cascade,
  job_description_id uuid references public.job_descriptions(id) on delete cascade,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  created_at timestamptz not null default now(),
  check (num_nonnulls(resume_version_id, job_description_id) = 1)
);
create index if not exists idx_ats_source_revisions_owner on public.ats_source_revisions(user_id);
create index if not exists idx_ats_source_revisions_resume on public.ats_source_revisions(resume_version_id);
create index if not exists idx_ats_source_revisions_jd on public.ats_source_revisions(job_description_id);
alter table public.ats_source_revisions enable row level security;
revoke all on public.ats_source_revisions from anon, authenticated, public;
grant select, insert, delete on public.ats_source_revisions to service_role;

alter table public.resume_versions
  add column if not exists extraction_baseline jsonb,
  add column if not exists confirmed_source_revision_id uuid references public.ats_source_revisions(id) on delete set null;
alter table public.job_descriptions
  add column if not exists structured_sections jsonb,
  add column if not exists original_filename text,
  add column if not exists input_type text,
  add column if not exists confirmed_source_revision_id uuid references public.ats_source_revisions(id) on delete set null;
alter table public.ats_analyses
  add column if not exists resume_source_revision_id uuid references public.ats_source_revisions(id) on delete set null,
  add column if not exists job_source_revision_id uuid references public.ats_source_revisions(id) on delete set null;
alter table public.ats_evidence
  add column if not exists requirement_text text,
  add column if not exists requirement_type text,
  add column if not exists resume_evidence_text text,
  add column if not exists resume_section text,
  add column if not exists resume_source_reference jsonb,
  add column if not exists job_description_source_reference jsonb,
  add column if not exists score_contribution numeric(7,4),
  add column if not exists explanation text,
  add column if not exists rule_id text;

create unique index if not exists ats_one_completed_per_source_pair
  on public.ats_analyses(user_id, resume_source_revision_id, job_source_revision_id)
  where status = 'completed' and resume_source_revision_id is not null and job_source_revision_id is not null;

create or replace function public.ats_validate_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'ATS source revisions are immutable';
  end if;
  if new.resume_version_id is not null then
    perform 1 from public.resume_versions v join public.resumes r on r.id=v.resume_id
      where v.id=new.resume_version_id and v.user_id=new.user_id and r.user_id=new.user_id and r.deleted_at is null
      for share of r;
    if not found then
      raise exception 'ATS resume revision requires an available owner-scoped source';
    end if;
  elsif not exists (select 1 from public.job_descriptions j where j.id=new.job_description_id and j.user_id=new.user_id) then
    raise exception 'ATS JD revision requires an owner-scoped source';
  end if;
  return new;
end $$;
drop trigger if exists ats_validate_revision on public.ats_source_revisions;
create trigger ats_validate_revision before insert or update on public.ats_source_revisions
for each row execute function public.ats_validate_revision();

create or replace function public.ats_validate_analysis_revision_pair() returns trigger
language plpgsql set search_path = '' as $$
declare expected integer;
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
    -- Foreign-key deletion may clear a pointer without re-opening the analysis.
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
      (select count(*) from public.ats_evidence e where e.analysis_id=new.id) <> expected or
      (select count(distinct lower(e.requirement_text)) from public.ats_evidence e
       where e.analysis_id=new.id and e.user_id=new.user_id and e.score_contribution is not null
         and e.requirement_type in ('required','preferred')
         and e.resume_source_reference->>'source_revision_id'=new.resume_source_revision_id::text
         and e.job_description_source_reference->>'source_revision_id'=new.job_source_revision_id::text) <> expected then
      raise exception 'ATS analysis evidence is incomplete';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ats_validate_analysis_revision_pair on public.ats_analyses;
create trigger ats_validate_analysis_revision_pair before insert or update on public.ats_analyses
for each row execute function public.ats_validate_analysis_revision_pair();

create or replace function public.ats_purge_revisions_for_deleted_resume() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.ats_source_revisions r using public.resume_versions v
  where r.resume_version_id = v.id and v.resume_id = new.id and r.user_id = new.user_id;
  return new;
end $$;
drop trigger if exists ats_purge_revisions_for_deleted_resume on public.resumes;
create trigger ats_purge_revisions_for_deleted_resume after update of deleted_at on public.resumes
for each row when (old.deleted_at is null and new.deleted_at is not null)
execute function public.ats_purge_revisions_for_deleted_resume();

notify pgrst, 'reload schema';
commit;
