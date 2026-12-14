begin;

alter table public.interview_sessions
    add column if not exists question_count integer,
    add column if not exists assessment_status text,
    add column if not exists operation_id uuid,
    add column if not exists operation_fingerprint text;

alter table public.interview_responses
    add column if not exists typed_response text;

alter table public.interview_reports
    add column if not exists report_version text;

create unique index if not exists interview_sessions_owner_operation
    on public.interview_sessions (user_id, operation_id);

create or replace function public.commit_interview_evidence(
    p_owner uuid, p_operation uuid, p_fingerprint text, p_time timestamptz,
    p_session jsonb, p_questions jsonb, p_answers jsonb, p_report jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $function$
declare
    saved_session public.interview_sessions%rowtype;
    saved_report public.interview_reports%rowtype;
    planned integer := (p_session ->> 'question_count')::integer;
begin
    if p_owner is null or p_operation is null or p_fingerprint is null
        or p_fingerprint !~ '^[0-9a-f]{64}$' or p_time is null
        or planned is distinct from jsonb_array_length(p_questions)
        or planned is null or planned not between 1 and 40
        or coalesce(jsonb_array_length(p_answers), 0) not between 1 and planned
        or p_report ->> 'report_version' is distinct from 'interview-evidence-v1'
        or p_report ->> 'assessment_status' is distinct from 'unavailable'
        or (p_report ->> 'planned_count')::integer is distinct from planned
        or (p_report ->> 'answered_count')::integer is distinct from jsonb_array_length(p_answers)
        or jsonb_array_length(p_report -> 'question_reviews') is distinct from planned
        or p_report ?| array['overall_score','communication_score','structure_score','content_score','practice_readiness','gaze_summary']
    then
        raise exception using errcode = '22023', message = 'Invalid interview commit';
    end if;

    insert into public.interview_sessions
        (user_id, operation_id, operation_fingerprint, mode, target_role, question_count,
         status, assessment_status, created_at, completed_at)
    values
        (p_owner, p_operation, p_fingerprint, p_session ->> 'mode', p_session ->> 'target_role',
         planned, 'completed', 'unavailable', p_time, p_time)
    on conflict (user_id, operation_id) do nothing
    returning * into saved_session;

    if not found then
        select * into strict saved_session from public.interview_sessions
            where user_id = p_owner and operation_id = p_operation
            for key share;
        if saved_session.operation_fingerprint is distinct from p_fingerprint then
            return jsonb_build_object('conflict', true);
        end if;
        select * into strict saved_report from public.interview_reports
            where user_id = p_owner and session_id = saved_session.id;
        return jsonb_build_object('session', to_jsonb(saved_session) - 'operation_fingerprint',
                                  'report', to_jsonb(saved_report), 'replayed', true);
    end if;

    if (select count(distinct q.position) from jsonb_to_recordset(p_questions) q(position integer)
           where q.position between 1 and planned) <> planned
        or exists (
            select 1 from jsonb_to_recordset(p_answers) a(question_id uuid, typed_response text, transcript text)
            where not exists (select 1 from jsonb_to_recordset(p_questions) q(id uuid) where q.id = a.question_id)
                or (nullif(btrim(a.typed_response), '') is null and nullif(btrim(a.transcript), '') is null)
        )
        or (select count(distinct a.question_id) from jsonb_to_recordset(p_answers) a(question_id uuid))
            <> jsonb_array_length(p_answers)
        or (select count(distinct r.value ->> 'question_id')
            from jsonb_array_elements(p_report -> 'question_reviews') r(value)) <> planned
        or exists (
            select 1 from jsonb_array_elements(p_report -> 'question_reviews') r(value)
            where r.value ?| array['score','verdict','gaze_metrics']
                or not exists (
                    select 1
                    from jsonb_to_recordset(p_questions) q(id uuid, position integer, question text)
                    left join jsonb_to_recordset(p_answers) a(question_id uuid, typed_response text, transcript text)
                        on a.question_id = q.id
                    where q.id::text = r.value ->> 'question_id'
                        and q.position = (r.value ->> 'position')::integer
                        and q.question = r.value ->> 'question'
                        and coalesce(a.typed_response, a.transcript) is not distinct from r.value ->> 'answer'
                )
        )
    then
        raise exception using errcode = '22023', message = 'Invalid interview question or answer association';
    end if;

    insert into public.interview_questions
        (id, user_id, session_id, question_index, question_text, category, created_at)
    select q.id, p_owner, saved_session.id, q.position, q.question, q.question_type, p_time
    from jsonb_to_recordset(p_questions) q(id uuid, position integer, question text, question_type text);

    insert into public.interview_responses
        (id, user_id, session_id, question_id, typed_response, transcript, created_at)
    select a.id, p_owner, saved_session.id, a.question_id, a.typed_response, a.transcript, p_time
    from jsonb_to_recordset(p_answers) a(id uuid, question_id uuid, typed_response text, transcript text);

    insert into public.interview_reports
        (user_id, session_id, created_at, status, report_version, report,
         overall_score, communication_score, structure_score, content_score)
    values
        (p_owner, saved_session.id, p_time, 'ready', 'interview-evidence-v1', p_report, null, null, null, null)
    returning * into saved_report;

    return jsonb_build_object('session', to_jsonb(saved_session) - 'operation_fingerprint',
                              'report', to_jsonb(saved_report), 'replayed', false);
end;
$function$;

revoke all on function public.commit_interview_evidence(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb)
    from public, anon, authenticated;
grant execute on function public.commit_interview_evidence(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb)
    to service_role;

notify pgrst, 'reload schema';
commit;
