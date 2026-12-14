-- Product Assurance Phase 2.1 — resume source lifecycle integrity.
-- Additive and reapplicable. Keeps every historical migration unchanged.
--
-- RA-REL-01 / RA-REL-09: an ATS analysis must not keep a live link to a resume
-- version or job description that no longer exists. The base schema stores these
-- ids without a foreign key, so a source deletion leaves a dangling reference.
-- Both columns now point at the source row and are cleared when the source row is
-- deleted. The stored analysis and its evidence stay, scoped to the owner.

begin;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ats_analyses_resume_version_fk'
      and conrelid = 'public.ats_analyses'::regclass
  ) then
    alter table public.ats_analyses
      add constraint ats_analyses_resume_version_fk
      foreign key (resume_version_id)
      references public.resume_versions(id)
      on delete set null
      not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ats_analyses_job_description_fk'
      and conrelid = 'public.ats_analyses'::regclass
  ) then
    alter table public.ats_analyses
      add constraint ats_analyses_job_description_fk
      foreign key (job_description_id)
      references public.job_descriptions(id)
      on delete set null
      not valid;
  end if;
end $$;

create index if not exists idx_ats_analyses_resume_version on public.ats_analyses (resume_version_id);
create index if not exists idx_ats_analyses_job_description on public.ats_analyses (job_description_id);

commit;
