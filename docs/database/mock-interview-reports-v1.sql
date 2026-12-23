-- Mock Interview transcript-only reports (v1)
-- Run in the Supabase SQL Editor. Safe to re-run.
--
-- Privacy contract: this schema stores text transcripts, metadata, and report
-- JSON only. It never stores video files, raw audio, or media paths.
-- Transcript turns are stored as an ordered JSONB array:
--   [{ id, speaker, speaker_name, text, timestamp }]

begin;

alter table public.interview_sessions
    add column if not exists ended_at timestamptz,
    add column if not exists duration_seconds integer,
    add column if not exists transcript jsonb not null default '[]'::jsonb,
    add column if not exists interviewer_name text,
    add column if not exists topic text,
    add column if not exists assessment_status text;

alter table public.interview_reports
    add column if not exists report_version text,
    add column if not exists summary text,
    add column if not exists provider text,
    add column if not exists model text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'interview_sessions_duration_seconds_check'
          and conrelid = 'public.interview_sessions'::regclass
    ) then
        alter table public.interview_sessions
            add constraint interview_sessions_duration_seconds_check
            check (duration_seconds is null or (duration_seconds >= 0 and duration_seconds <= 86400));
    end if;
    if not exists (
        select 1 from pg_constraint
        where conname = 'interview_sessions_transcript_array_check'
          and conrelid = 'public.interview_sessions'::regclass
    ) then
        alter table public.interview_sessions
            add constraint interview_sessions_transcript_array_check
            check (jsonb_typeof(transcript) = 'array');
    end if;
end $$;

-- Owner-scoped Row Level Security: transcripts and reports are private to the
-- authenticated candidate who owns the session.
alter table public.interview_sessions enable row level security;
alter table public.interview_reports enable row level security;

drop policy if exists "Users can manage their own interview sessions" on public.interview_sessions;
create policy "Users can manage their own interview sessions"
    on public.interview_sessions for all
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

drop policy if exists "Users can manage their own interview reports" on public.interview_reports;
create policy "Users can manage their own interview reports"
    on public.interview_reports for all
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.interview_sessions, public.interview_reports to service_role;

notify pgrst, 'reload schema';
commit;
