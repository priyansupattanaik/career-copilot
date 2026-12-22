-- Job Fetching v2 migration.
-- Adds platform attribution and posting-time precision to stored jobs.
-- Safe to re-run. Run manually in the Supabase SQL Editor; app code never runs it.

begin;

alter table public.jobs
  add column if not exists original_source text,
  add column if not exists source_label text,
  add column if not exists published_at_precision text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'jobs_published_at_precision_check'
  ) then
    alter table public.jobs
      add constraint jobs_published_at_precision_check
      check (published_at_precision is null or published_at_precision in ('datetime', 'date'));
  end if;
end
$$;

create index if not exists idx_jobs_published_at_desc
  on public.jobs (published_at desc nulls last);

create index if not exists idx_jobs_source_external_id
  on public.jobs (source, external_id);

-- Keep catalog reads fresh even when a caller omits p_posted_days: default 7 days
-- and drop undated listings. The backend also passes the window explicitly.
create or replace function public.search_stored_jobs(
    p_query text, p_location text, p_mode text, p_employment text,
    p_experience text, p_sponsorship text, p_posted_days integer, p_availability text,
    p_sort text, p_limit integer, p_offset integer, p_target_role text default '',
    p_salary_min numeric default null, p_salary_currency text default null, p_salary_period text default null
) returns jsonb
language sql stable security invoker
set search_path = pg_catalog, public
as $query$
    with terms as (
        select plainto_tsquery('simple', left(p_query, 160)) as text,
               plainto_tsquery('simple', left(p_target_role, 100)) as role
    ), matched as materialized (
        select j.id,
               case when numnode(t.text) > 0 then ts_rank(j.discovery_document, t.text) else 0 end as query_rank,
               case when numnode(t.role) > 0 and to_tsvector('simple', j.title) @@ t.role then 1 else 0 end as role_rank,
               j.published_at, j.retrieved_at
        from public.jobs j cross join terms t
        where (p_query = '' or (numnode(t.text) > 0 and j.discovery_document @@ t.text))
          and (p_location = '' or strpos(lower(coalesce(j.location, '')), lower(p_location)) > 0)
          and (p_mode = '' or j.work_mode = p_mode)
          and (p_employment = '' or j.employment_type = p_employment)
          and j.published_at is not null
          and j.published_at >= now() - make_interval(days => greatest(1, least(coalesce(p_posted_days, 7), 365)))
          and (p_experience = '' or
               (p_experience = 'stated' and case
                    when jsonb_typeof(j.eligibility_evidence->'mandatory_min_years') = 'number'
                    then (j.eligibility_evidence->>'mandatory_min_years')::numeric >= 0 else false end) or
               (p_experience = 'unknown' and case
                    when jsonb_typeof(j.eligibility_evidence->'mandatory_min_years') = 'number'
                    then (j.eligibility_evidence->>'mandatory_min_years')::numeric < 0 else true end))
          and (p_sponsorship = '' or
               p_sponsorship = case
                    when j.eligibility_evidence->>'sponsorship' in ('available', 'unavailable', 'ambiguous')
                    then j.eligibility_evidence->>'sponsorship' else 'not_stated' end)
          and (p_availability = '' or p_availability = case
                when j.availability = 'source_reports_unavailable' or j.expires_at <= now() then 'unavailable'
                when j.availability = 'source_reports_active' then 'active' else 'unknown' end)
          and (p_salary_min is null or (j.salary_min >= p_salary_min
                and j.salary_currency = p_salary_currency and j.salary_period = p_salary_period
                and (j.salary_max is null or j.salary_max >= j.salary_min)))
    ), page as (
        select matched.* from matched
        order by case when p_sort = 'relevance' then query_rank end desc nulls last,
                 case when p_sort = 'relevance' then role_rank end desc nulls last,
                 case when p_sort in ('relevance', 'published') then published_at end desc nulls last,
                 case when p_sort = 'retrieved' then retrieved_at end desc nulls last,
                 id
        limit greatest(1, least(p_limit, 400)) offset greatest(0, least(p_offset, 100000))
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'jobs', coalesce((
        select jsonb_agg((to_jsonb(j) - 'discovery_document')
          order by case when p_sort = 'relevance' then page.query_rank end desc nulls last,
                   case when p_sort = 'relevance' then page.role_rank end desc nulls last,
                   case when p_sort in ('relevance', 'published') then page.published_at end desc nulls last,
                   case when p_sort = 'retrieved' then page.retrieved_at end desc nulls last,
                   page.id)
        from page join public.jobs j on j.id = page.id
      ), '[]'::jsonb)
    );
$query$;

revoke all on function public.search_stored_jobs(text,text,text,text,text,text,integer,text,text,integer,integer,text,numeric,text,text)
    from public, anon, authenticated;
grant execute on function public.search_stored_jobs(text,text,text,text,text,text,integer,text,text,integer,integer,text,numeric,text,text)
    to service_role;

notify pgrst, 'reload schema';

commit;
