-- Onboarding Phase 2: new-account notification defaults are opt-in.
-- Changes column defaults only. Does not update or delete existing rows.

alter table public.notification_preferences
  alter column email_alerts set default false,
  alter column job_recommendations set default false,
  alter column interview_reminders set default false,
  alter column email_frequency set default 'never';
