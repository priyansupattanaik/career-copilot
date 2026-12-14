-- Career Copilot Target Database Read-Only Preflight
-- Execute inside a READ ONLY transaction before any backup or migration approval.

begin read only;

select current_database() as database_name,
       current_user as current_user_name,
       inet_server_addr()::text as server_addr,
       version() as postgres_version;

select 'required_extensions' as check_group,
       e.name as item,
       exists (select 1 from pg_extension x where x.extname = e.name) as present
  from (values ('pgcrypto'), ('uuid-ossp'), ('pg_trgm')) e(name);

select 'required_roles' as check_group,
       r.name as item,
       exists (select 1 from pg_roles p where p.rolname = r.name) as present
  from (values ('anon'), ('authenticated'), ('service_role')) r(name);

select 'table_presence' as check_group,
       t.name as item,
       (to_regclass('public.' || t.name) is not null) as present
  from (values
    ('users'), ('profiles'), ('resumes'), ('resume_versions'), ('job_descriptions'),
    ('ats_source_revisions'), ('ats_analyses'), ('ats_evidence'),
    ('resume_improvement_runs'), ('resume_suggestions'), ('resume_exports'),
    ('interview_sessions'), ('interview_plans'), ('interview_assessments'),
    ('learning_paths'), ('learning_items'), ('learning_resources'),
    ('account_operations'), ('jobs'), ('job_recommendations'),
    ('saved_jobs'), ('job_discovery_preferences'),
    ('notification_preferences'), ('privacy_preferences'), ('activity_events')
  ) t(name);

select 'unvalidated_constraints' as check_group,
       conname as item,
       conrelid::regclass::text as detail
  from pg_constraint
 where connamespace = 'public'::regnamespace
   and not convalidated
 order by conname;

select 'rls_disabled_public_tables' as check_group,
       tablename as item
  from pg_tables
 where schemaname = 'public'
   and rowsecurity = false
 order by tablename;

select 'sensitive_function_public_or_anon_grants' as check_group,
       p.proname as item,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'ats_commit_confirmed_analysis', 'ats_expire_abandoned_processing', 'ats_abandon_processing',
     'ats_scrub_revision_evidence', 'ats_scrub_breakdown_text', 'ats_scrub_improvement_suggestions',
     'learning_commit_generated_path', 'learning_record_resource_progress'
   )
 order by p.proname;

rollback;
