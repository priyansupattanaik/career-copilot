begin;

alter table public.interview_sessions add column if not exists interview_plan_version text;

create table if not exists public.interview_plans (
  id uuid primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  session_id uuid unique references public.interview_sessions(id) on delete cascade,
  plan jsonb not null
);
alter table public.interview_plans enable row level security;

create table if not exists public.interview_assessments (
  session_id uuid not null references public.interview_sessions(id) on delete cascade,
  version text not null,
  attempt uuid not null,
  state text not null check (state in ('pending', 'available', 'partial', 'unavailable')),
  attempted_at timestamptz not null,
  assessment jsonb,
  primary key (session_id, version)
);
alter table public.interview_assessments enable row level security;
revoke all on public.interview_plans, public.interview_assessments from public, anon, authenticated;
grant select, insert, update, delete on public.interview_plans, public.interview_assessments to service_role;

create or replace function public.commit_interview_plan(
  p_owner uuid, p_operation uuid, p_fingerprint text, p_time timestamptz,
  p_session jsonb, p_questions jsonb, p_answers jsonb, p_report jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  saved_plan public.interview_plans%rowtype;
  committed jsonb;
begin
  select * into saved_plan from public.interview_plans
    where id = p_operation and user_id = p_owner for update;
  if not found then
    return jsonb_build_object('plan_missing', true);
  end if;
  if p_session ->> 'mode' is distinct from saved_plan.plan -> 'settings' ->> 'mode'
     or p_session ->> 'target_role' is distinct from saved_plan.plan -> 'settings' ->> 'target_role'
     or (select jsonb_agg(q - 'id' order by (q ->> 'position')::int) from jsonb_array_elements(p_questions) q)
        is distinct from saved_plan.plan -> 'questions'
  then
    return jsonb_build_object('conflict', true);
  end if;
  committed := public.commit_interview_evidence(
    p_owner, p_operation, p_fingerprint, p_time, p_session, p_questions, p_answers, p_report);
  if committed ? 'session' then
    update public.interview_plans set session_id = (committed -> 'session' ->> 'id')::uuid
      where id = p_operation;
    update public.interview_sessions set interview_plan_version = saved_plan.plan ->> 'version'
      where id = (committed -> 'session' ->> 'id')::uuid and user_id = p_owner;
  end if;
  return committed;
end;
$$;

create or replace function public.choose_interview_follow_up(
  p_owner uuid, p_plan uuid, p_parent text
) returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  selected public.interview_plans%rowtype;
  slot int;
begin
  select * into selected from public.interview_plans where id=p_plan and user_id=p_owner for update;
  if not found or selected.session_id is not null
     or selected.plan -> 'follow_up' ->> 'parent' is distinct from p_parent then
    return null;
  end if;
  slot := jsonb_array_length(selected.plan -> 'questions') - 1;
  update public.interview_plans
     set plan = jsonb_set(jsonb_set(plan, array['questions', slot::text], plan -> 'follow_up' -> 'question'),
                         array['rubrics', plan -> 'follow_up' -> 'question' ->> 'question_key'],
                         plan -> 'follow_up' -> 'rubric')
     where id=p_plan;
  return selected.plan -> 'follow_up' -> 'question';
end;
$$;

create or replace function public.claim_interview_assessment(
  p_owner uuid, p_session uuid, p_version text, p_attempt uuid
) returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  claimed uuid;
begin
  perform 1 from public.interview_sessions s join public.interview_plans p on p.session_id = s.id
    where s.id = p_session and s.user_id = p_owner and p.user_id = p_owner for key share of s;
  if not found then
    return jsonb_build_object('missing', true);
  end if;
  insert into public.interview_assessments(session_id, version, attempt, state, attempted_at)
    values (p_session, p_version, p_attempt, 'pending', clock_timestamp())
    on conflict (session_id, version) do update
      set attempt = excluded.attempt, state = 'pending', attempted_at = excluded.attempted_at
      where interview_assessments.state = 'unavailable'
        or (interview_assessments.state = 'pending'
          and interview_assessments.attempted_at < clock_timestamp() - interval '2 minutes')
    returning attempt into claimed;
  return jsonb_build_object('claimed', claimed is not null);
end;
$$;

create or replace function public.finish_interview_assessment(
  p_owner uuid, p_session uuid, p_version text, p_attempt uuid, p_state text, p_result jsonb
) returns boolean language plpgsql security invoker set search_path = pg_catalog as $$
begin
  update public.interview_assessments a set state = p_state, assessment = p_result
    from public.interview_sessions s
    where a.session_id = p_session and s.id = a.session_id and s.user_id = p_owner
      and a.version = p_version and a.attempt = p_attempt and a.state = 'pending'
      and p_state in ('available', 'partial', 'unavailable')
      and jsonb_array_length(p_result -> 'items') > 0
      and not exists (
        select 1 from jsonb_array_elements(p_result -> 'items') item
        where not exists (
          select 1 from public.interview_responses r
          where r.session_id=s.id and r.user_id=p_owner
            and r.id::text=item ->> 'answer_id' and r.question_id::text=item ->> 'question_id'
            and encode(sha256(convert_to(coalesce(r.typed_response, r.transcript), 'UTF8')), 'hex')
                = item ->> 'answer_digest'
        )
      );
  return found;
end;
$$;

revoke all on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.claim_interview_assessment(uuid, uuid, text, uuid)
  from public, anon, authenticated;
revoke all on function public.finish_interview_assessment(uuid, uuid, text, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.commit_interview_plan(uuid, uuid, text, timestamptz, jsonb, jsonb, jsonb, jsonb)
  to service_role;
grant execute on function public.claim_interview_assessment(uuid, uuid, text, uuid)
  to service_role;
grant execute on function public.finish_interview_assessment(uuid, uuid, text, uuid, text, jsonb)
  to service_role;
revoke all on function public.choose_interview_follow_up(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.choose_interview_follow_up(uuid, uuid, text) to service_role;
notify pgrst, 'reload schema';
commit;
