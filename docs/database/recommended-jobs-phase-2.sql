begin;

alter table public.jobs
  add column if not exists requirements jsonb,
  add column if not exists published_at timestamptz,
  add column if not exists retrieved_at timestamptz,
  add column if not exists last_observed_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists availability text,
  add column if not exists destination_kind text,
  add column if not exists employment_type text,
  add column if not exists salary_min numeric,
  add column if not exists salary_max numeric,
  add column if not exists salary_currency text,
  add column if not exists salary_period text,
  add column if not exists eligibility_evidence jsonb;

-- Preserve existing UUIDs and dependent records. Review conflicting rows before proceeding.
do $$
declare duplicate record;
begin
  select lower(btrim(source)) as provider, btrim(external_id) as provider_id, count(*) as rows
    into duplicate
    from public.jobs
   where nullif(btrim(source), '') is not null and nullif(btrim(external_id), '') is not null
   group by 1, 2 having count(*) > 1 order by 1, 2 limit 1;
  if found then
    raise exception 'Jobs migration blocked by duplicate provider identity (%, %, % rows)',
      duplicate.provider, duplicate.provider_id, duplicate.rows
      using hint = 'Inventory existing job UUIDs and references from saved_jobs and job_recommendations before resolving duplicates.';
  end if;
end
$$;

update public.jobs
   set source = lower(btrim(source)), external_id = btrim(external_id)
 where nullif(btrim(source), '') is not null and nullif(btrim(external_id), '') is not null
   and (source <> lower(btrim(source)) or external_id <> btrim(external_id));

create unique index if not exists jobs_provider_identity_unique
  on public.jobs (source, external_id);

alter table public.job_recommendations
  add column if not exists resume_version_id uuid references public.resume_versions(id) on delete cascade,
  add column if not exists source_revision_id uuid,
  add column if not exists algorithm_version text,
  add column if not exists method text,
  add column if not exists evidence jsonb;

create unique index if not exists job_recommendations_owner_version_job_unique
  on public.job_recommendations (user_id, resume_version_id, job_id);

notify pgrst, 'reload schema';
commit;

