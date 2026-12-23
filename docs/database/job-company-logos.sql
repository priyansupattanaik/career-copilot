-- Optional company mark columns for stored jobs.
-- Safe to re-run. The app still reads and writes jobs if this was not applied:
-- unknown-column writes retry without these fields, and old rows simply omit them.
-- search_stored_jobs returns to_jsonb(j), so no function change is required.

alter table public.jobs
  add column if not exists company_logo_url text,
  add column if not exists company_domain text;
