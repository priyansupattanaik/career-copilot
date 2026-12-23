"""Mock interview sessions."""
import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response as PlainResponse
from pydantic import ValidationError

from app.api.schemas import (
    InterviewCommit,
    InterviewCreate,
    InterviewPreparationCreate,
    InterviewResponseCreate,
    InterviewTtsRequest,
    LiveInterviewCommit,
)
from app.api.support import (
    utc_now,
)
from app.core.config import Settings, get_settings
from app.core.errors import ApiError
from app.database.repository import (
    client_for,
    owned_row,
    owned_rows,
    sort_rows_by_recency,
    write_activity,
)
from app.features.auth.service import (
    CurrentUser,
    get_current_user,
)
from app.features.interview.agent import (
    evaluate_interview_answer,
    generate_interview_questions,
    generate_interview_session_report,
)
from app.features.interview.agent.evaluator import INTERVIEW_REPORT_VERSION
from app.features.interview.commit import commit_live_interview
from app.features.interview.follow_up import (
    is_follow_up_question,
    max_question_budget,
)
from app.features.interview.intelligence import (
    AssessmentRequest,
    FollowUpRequest,
    PlanRequest,
    assess_session,
    capabilities,
    choose_follow_up,
    create_plan,
    report_intelligence,
)
from app.features.interview.preparation import generate_interview_preparation
from app.features.interview.reports import (
    TRANSCRIPT_REPORT_VERSION,
    build_legacy_transcript,
    commit_transcript_report,
    normalize_transcript,
    summarize_interview_session,
)

router = APIRouter()
logger = logging.getLogger(__name__)


def _stage3_interview_settings(settings: Settings, user: CurrentUser) -> Settings:
    if settings.is_user_allowed_for_stage3(str(user.id)):
        return settings
    return settings.model_copy(update={"ai_interview_enabled": False})


@router.get("/interviews/capabilities")
def interview_capabilities(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return capabilities(settings)


@router.post("/interviews/plans", status_code=201)
async def prepare_interview_plan(
    payload: PlanRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return await create_plan(client_for(settings, user), user, settings, payload)


@router.post("/interviews/{session_id}/assessment")
async def request_interview_assessment(
    session_id: UUID,
    payload: AssessmentRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return await assess_session(client_for(settings, user), user, settings, session_id)


@router.post("/interviews/plans/{plan_id}/follow-up")
def choose_interview_follow_up(
    plan_id: UUID,
    payload: FollowUpRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return choose_follow_up(client_for(settings, user), user, plan_id, payload.parent_question_id)


@router.delete("/interviews/plans/{plan_id}", status_code=204)
def discard_interview_plan(
    plan_id: UUID, user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    """Discard an unstarted practice plan.

    Ownership is checked first, so a foreign or unknown plan answers 404 exactly
    like other owner-scoped resources. A plan that already belongs to a saved
    session is kept: discarding it stays a no-op instead of erasing the session's
    question record.
    """
    client = client_for(settings, user)
    rows = (
        client.table("interview_plans").select("id,session_id")
        .eq("id", str(plan_id)).eq("user_id", str(user.id)).limit(1)
        .execute().data
        or []
    )
    if not rows:
        raise ApiError(404, "interview_plan_not_found", "That practice plan is no longer available.")
    if rows[0].get("session_id"):
        return
    client.table("interview_plans").delete().eq("id", str(plan_id)).eq(
        "user_id", str(user.id)
    ).is_("session_id", "null").execute()

@router.get("/interviews")
def list_interviews(
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    """Return saved interview transcript reports for the signed-in user, newest first.

    Each item contains metadata, score, and turn counts only. Video and audio are
    never stored or returned. Draft/in-progress practice rows are hidden.
    """
    client = client_for(settings, user)
    sessions = owned_rows(client, "interview_sessions", user, "ended_at", desc=True)
    reports = (
        client.table("interview_reports")
        .select("*")
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    latest_report_by_session: dict[str, dict[str, Any]] = {}
    for report in sort_rows_by_recency(reports, desc=True, preferred="created_at"):
        sid = str(report.get("session_id") or "")
        if sid and sid not in latest_report_by_session:
            latest_report_by_session[sid] = report

    items: list[dict[str, Any]] = []
    for session in sessions:
        sid = str(session.get("id") or "")
        report_row = latest_report_by_session.get(sid)
        transcript = session.get("transcript") if isinstance(session.get("transcript"), list) else []
        if session.get("status") != "completed" and not transcript and not report_row:
            continue
        items.append(summarize_interview_session(session, report_row))
    return items


@router.post("/interview-preparation")
async def create_interview_preparation(
    payload: InterviewPreparationCreate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Return a non-persistent preparation plan from confirmed candidate evidence."""
    return await generate_interview_preparation(
        client_for(settings, user),
        user,
        resume_version_id=payload.resume_version_id,
        job_description_id=payload.job_description_id,
    )


@router.get("/interviews/tts/status")
def interview_tts_status(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Whether a server interviewer voice is available (no secrets leaked)."""
    _ = user
    from app.features.interview.tts import preferred_tts_provider

    groq_ready = bool(settings.groq_tts_configured)
    nvidia_ready = bool(settings.nvidia_tts_configured)
    fish_ready = bool(settings.fish_audio_configured)
    configured = groq_ready or nvidia_ready or fish_ready
    stt_configured = bool(settings.groq_configured)
    chain: list[str] = []
    if groq_ready:
        chain.append("groq_orpheus")
    if nvidia_ready:
        chain.append("nvidia_magpie")
    if fish_ready:
        chain.append("fish_audio")
    chain.append("browser_speech_synthesis")
    provider = preferred_tts_provider(settings)
    if groq_ready:
        model = (settings.groq_tts_model or "").strip() or None
        voice = (settings.groq_tts_voice or "").strip() or None
    elif nvidia_ready:
        model = "nvidia/magpie-tts-multilingual"
        voice = (settings.nvidia_tts_voice or "").strip() or None
    else:
        model = (settings.fish_audio_model or "").strip() or None
        voice = None
    fallbacks = chain[1:]
    return {
        "provider": provider,
        "configured": configured,
        "model": model,
        "voice": voice,
        "fallback": fallbacks[0] if fallbacks else "browser_speech_synthesis",
        "fallbacks": fallbacks,
        "stt_provider": "groq_whisper" if stt_configured else None,
        "stt_configured": stt_configured,
    }


@router.post("/interviews/tts")
def interview_tts(
    payload: InterviewTtsRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """
    Synthesize interviewer speech. Tries Groq Orpheus, then NVIDIA Magpie, then Fish.
    Clients should fall back to browser TTS on 503 so the session never stalls silent.
    """
    _ = user
    if not payload.text.strip():
        raise ApiError(400, "tts_invalid_text", "Enter text to play.")
    if not settings.interviewer_tts_configured:
        raise ApiError(
            503,
            "tts_unavailable",
            "Interviewer audio is unavailable. The question is available to read.",
        )
    import time

    from app.features.interview.tts import synthesize_speech

    tts_started = time.perf_counter()
    try:
        audio, media_type, provider = synthesize_speech(settings, payload.text)
    except ValueError as exc:
        raise ApiError(400, "tts_invalid_text", "The text could not be played.") from exc
    except RuntimeError as exc:
        msg = str(exc).lower()
        code = "tts_provider_error"
        user_msg = "Interviewer audio is temporarily unavailable."
        if "terms" in msg:
            code = "tts_model_terms_required"
            user_msg = "Interviewer audio requires provider model terms acceptance."
        elif "rate limited" in msg:
            code = "tts_rate_limited"
            user_msg = "Interviewer audio is temporarily rate limited."
        elif "authentication" in msg:
            code = "tts_auth_failed"
            user_msg = "Interviewer audio authentication failed."
        logger.warning("interview_tts_failed code=%s reason=%s", code, type(exc).__name__)
        raise ApiError(503, code, user_msg) from exc

    tts_ms = int((time.perf_counter() - tts_started) * 1000)
    return PlainResponse(
        content=audio,
        media_type=media_type,
        headers={
            "Cache-Control": "no-store",
            "X-TTS-Provider": provider,
            "X-TTS-Kind": payload.kind,
            "X-TTS-Latency-Ms": str(tts_ms),
        },
    )


@router.post("/interviews/transcribe")
async def interview_transcribe(
    audio: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Verbatim speech-to-text for a spoken answer (Groq Whisper). Keeps filler words."""
    _ = user
    from app.features.interview.transcribe import MAX_AUDIO_BYTES, transcribe_audio

    if not settings.groq_configured:
        raise ApiError(
            503,
            "stt_unavailable",
            "Speech transcription is not configured. Browser speech recognition remains available.",
        )
    raw = await audio.read(MAX_AUDIO_BYTES + 1)
    if not raw:
        raise ApiError(400, "stt_empty_audio", "Audio is empty.")
    if len(raw) > MAX_AUDIO_BYTES:
        raise ApiError(413, "stt_audio_too_large", "Audio is too large to transcribe.")
    filename = (audio.filename or "answer.webm").strip() or "answer.webm"
    content_type = (audio.content_type or "").split(";")[0].lower()
    if content_type not in {"audio/webm", "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/flac", "audio/x-m4a", "video/webm", "video/mp4"}:
        raise ApiError(415, "stt_unsupported_format", "Choose a supported audio format.")
    try:
        transcript = transcribe_audio(
            settings,
            raw,
            filename=filename,
            content_type=content_type,
        )
    except ValueError as exc:
        raise ApiError(400, "stt_invalid_audio", "The audio could not be transcribed.") from exc
    except RuntimeError as exc:
        logger.warning("interview_stt_failed reason=%s", type(exc).__name__)
        raise ApiError(503, "stt_provider_error", "Speech transcription is temporarily unavailable.") from exc
    return {"transcript": transcript, "provider": "groq_whisper"}


@router.post("/interviews/live/turn")
async def live_recruiter_turn(
    payload: dict[str, Any],
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Generate the next conversational AI recruiter reply in a live mock interview call."""
    from app.features.interview.live_recruiter import (
        RecruiterTurnRequest,
        generate_recruiter_turn,
    )

    req = RecruiterTurnRequest.model_validate(payload)
    if not req.candidate_name and getattr(user, "full_name", None):
        req = req.model_copy(update={"candidate_name": user.full_name})
    result = await generate_recruiter_turn(settings, req)
    return result.model_dump(mode="json")


@router.post("/interviews/live/resume")
async def live_recruiter_attach_resume(
    file: UploadFile | None = File(default=None),
    resume_id: str | None = Form(default=None),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Extract resume text + grounded highlights for the live AI recruiter (upload or saved resume)."""
    from app.features.document_parsing.parsing.text_extract import DOCX_MIME, PDF_MIME, extract_text
    from app.features.profile.autofill.deterministic import extract_resume_deterministic
    from app.features.profile.autofill.service import resolve_resume_version_for_autofill

    filename = ""
    plain_text = ""

    if file is not None:
        raw = await file.read(10 * 1024 * 1024 + 1)
        if not raw:
            raise ApiError(400, "empty_resume", "The uploaded resume file is empty.")
        if len(raw) > 10 * 1024 * 1024:
            raise ApiError(413, "resume_too_large", "Resume files must be 10 MB or smaller.")
        filename = (file.filename or "resume.pdf").strip() or "resume.pdf"
        lower = filename.lower()
        content_type = (file.content_type or "").split(";")[0].lower()
        if lower.endswith(".pdf") or content_type == PDF_MIME:
            mime = PDF_MIME
        elif lower.endswith(".docx") or content_type == DOCX_MIME:
            mime = DOCX_MIME
        else:
            raise ApiError(415, "unsupported_resume_format", "Upload a PDF or DOCX resume.")
        plain_text = extract_text(raw, mime, reading_order=True)
    elif resume_id:
        client = client_for(settings, user)
        version = resolve_resume_version_for_autofill(client, user, resume_id)
        filename = str(version.get("original_filename") or "Saved resume")
        plain_text = str(version.get("plain_text") or version.get("raw_text") or "").strip()
        if not plain_text:
            raise ApiError(422, "resume_has_no_text", "That saved resume has no readable text. Upload a PDF or DOCX directly.")
    else:
        raise ApiError(400, "missing_resume", "Upload a PDF/DOCX file or select a saved resume.")

    det = extract_resume_deterministic(plain_text)
    experiences = [
        " at ".join(part for part in (e.title, e.company) if part)
        for e in (det.experience or [])
        if e.title or e.company
    ][:6]
    projects = [p.name for p in (det.projects or []) if p.name][:5]
    education = [
        " — ".join(part for part in (ed.degree, ed.institution) if part)
        for ed in (det.education or [])
        if ed.degree or ed.institution
    ][:4]
    location_parts = (
        [p for p in (det.location.city, det.location.region, det.location.country) if p]
        if det.location
        else []
    )
    full_name_val = getattr(det.full_name, "value", det.full_name) if det.full_name else None
    headline_val = getattr(det.headline, "value", det.headline) if det.headline else None
    summary = {
        "filename": filename,
        "full_name": full_name_val,
        "current_role": headline_val or (det.experience[0].title if det.experience else None),
        "location": ", ".join(location_parts) or None,
        "skills": list(det.skills or [])[:25],
        "experiences": experiences,
        "projects": projects,
        "education": education,
    }
    return {
        "filename": filename,
        "plain_text": plain_text[:20000],
        "summary": summary,
    }


@router.post("/interviews/commit", status_code=201)
async def commit_interview(
    payload: dict[str, Any],
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Save a completed interview.

    Accepts either a transcript-only live interview (text turns + report) or the
    legacy planned question/answer round. No video or audio payload is accepted.
    """
    client = client_for(settings, user)
    if "transcript" in payload:
        if any(key in payload for key in ("video", "audio", "recording", "media")):
            raise ApiError(422, "media_not_supported", "Only text transcripts can be saved.")
        try:
            live = LiveInterviewCommit.model_validate(payload)
        except ValidationError as exc:
            raise ApiError(
                422,
                "invalid_interview_transcript",
                "Check the transcript, timestamps, and target role before saving.",
            ) from exc
        result = await commit_transcript_report(
            client,
            user,
            live,
            settings,
            now=utc_now(),
        )
        write_activity(
            client,
            user,
            "interview_completed",
            "Live interview transcript and report saved",
            "interview_session",
            str((result.get("session") or {}).get("id") or ""),
        )
        return {**result, "message": "Interview saved. Review your transcript and report."}

    try:
        legacy = InterviewCommit.model_validate(payload)
    except ValidationError as exc:
        raise ApiError(
            422,
            "invalid_interview_commit",
            "Check the interview payload before saving.",
        ) from exc
    body = legacy.session.model_dump(mode="json")
    body["target_role"] = (body.get("target_role") or "").strip() or None
    if legacy.plan_id is not None and legacy.plan_id != legacy.operation_id:
        raise ApiError(422, "interview_plan_identity", "The round identity must match the prepared plan.")
    if legacy.plan_id is not None and len(legacy.responses) != len(legacy.questions):
        raise ApiError(409, "interview_questions_unanswered", "Answer every planned question before completing the round.")
    result = commit_live_interview(
        client,
        user,
        operation_id=legacy.operation_id,
        plan_id=legacy.plan_id,
        session_fields=body,
        questions_in=[item.model_dump(mode="json") for item in legacy.questions],
        responses_in=[item.model_dump(mode="json") for item in legacy.responses],
        now=utc_now(),
    )
    return result


@router.post("/interviews", status_code=201)
def create_interview(
    payload: InterviewCreate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Create a draft mock-interview session (mode, role, optional pasted JD text)."""
    client = client_for(settings, user)
    body = payload.model_dump(mode="json")
    # Normalize empty strings so the database does not store noise fields.
    for key in ("target_role", "target_company", "topic", "difficulty", "job_description_text"):
        value = body.get(key)
        if isinstance(value, str):
            cleaned = value.strip()
            body[key] = cleaned or None
    if body.get("job_description_text"):
        body["job_description_text"] = str(body["job_description_text"])[:20_000]
    return (
        client.table("interview_sessions")
        .insert(
            {
                **body,
                "user_id": str(user.id),
                "created_at": utc_now(),
                "status": "draft",
            }
        )
        .execute()
        .data[0]
    )


@router.get("/interviews/{session_id}")
def get_interview(
    session_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    session = owned_row(client, "interview_sessions", session_id, user)
    session.pop("operation_fingerprint", None)
    questions = (
        client.table("interview_questions")
        .select("id,position,question,question_type,source_context,created_at")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .order("position")
        .execute()
        .data
        or []
    )
    return {"session": session, "questions": questions}


@router.delete("/interviews/{session_id}", status_code=204)
def delete_interview(
    session_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """
    Permanently delete a mock interview session, its transcript, and its report.
    Video and audio are never stored, so there are no media files to remove.
    """
    client = client_for(settings, user)
    owned_row(client, "interview_sessions", session_id, user)

    sid = str(session_id)
    uid = str(user.id)
    client.table("interview_reports").delete().eq("session_id", sid).eq("user_id", uid).execute()
    client.table("interview_sessions").delete().eq("id", sid).eq("user_id", uid).execute()
    write_activity(
        client,
        user,
        "interview_deleted",
        "Interview transcript and report deleted",
        "interview_session",
        sid,
    )


@router.post("/interviews/{session_id}/start")
async def start_interview(
    session_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """
    Start a session and generate practice questions via the preferred LLM
    failover chain (LLM_PROVIDER first, then the other configured provider).
    Falls back to no questions (retryable 503) when all providers fail.
    """
    client = client_for(settings, user)
    session = owned_row(client, "interview_sessions", session_id, user)
    if session.get("status") == "completed":
        raise ApiError(409, "interview_already_completed", "This interview is already complete.")
    result = (
        client.table("interview_sessions")
        .update({"status": "in_progress", "started_at": utc_now()})
        .eq("id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data[0]
    )

    existing = (
        client.table("interview_questions")
        .select("id")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .limit(1)
        .execute()
        .data
        or []
    )
    questions_payload: dict[str, Any] = {"questions": [], "provider": None, "model": None}
    if not existing:
        count = int(session.get("question_count") or 3)
        resume_text: str | None = None
        candidate_skills: list[str] | None = None
        if session.get("resume_version_id"):
            res_rows = (
                client.table("resume_versions")
                .select("plain_text,structured_content")
                .eq("id", str(session["resume_version_id"]))
                .eq("user_id", str(user.id))
                .limit(1)
                .execute()
                .data
                or []
            )
            if res_rows:
                resume_text = str(res_rows[0].get("plain_text") or "")
            skill_rows = (
                client.table("candidate_skills")
                .select("name")
                .eq("user_id", str(user.id))
                .execute()
                .data
                or []
            )
            if skill_rows:
                candidate_skills = [str(r.get("name")) for r in skill_rows if r.get("name")]

        try:
            questions_payload = await generate_interview_questions(
                _stage3_interview_settings(settings, user),
                mode=str(session.get("mode") or "mixed"),
                count=count,
                target_role=session.get("target_role"),
                target_company=session.get("target_company"),
                difficulty=session.get("difficulty"),
                topic=session.get("topic"),
                job_description_text=session.get("job_description_text"),
                resume_text=resume_text,
                candidate_skills=candidate_skills,
            )
        except Exception as exc:
            # Producer fallback: enrich error with type/truncated value, then local templates — do NOT swallow at crash site.
            # Keep telemetry visible via ApiError enrichment in generator; here provide deterministic fallback.
            from app.core.errors import ApiError as _ApiErr
            if isinstance(exc, _ApiErr):
                # Already enriched with type/value
                pass
            else:
                # Wrap unexpected so telemetry captures truncated context
                raise _ApiErr(502, "llm_returned_no_questions", f"Interview generation failed: type={type(exc).__name__}, value={str(exc)[:120]}") from exc
            # Deterministic local templates when all providers fail — preserves contract (no 503).
            templates = {
                "behavioral": "Tell me about a time your plan changed and how you adapted.",
                "technical": "Walk me through how you would approach a technical problem in your domain.",
                "mixed": "Describe a challenging project and the decisions you made.",
            }
            base = templates.get(str(session.get("mode") or "mixed").strip().lower(), templates["mixed"])
            questions_payload = {
                "questions": [{"question": f"{base} (Question {i+1})", "question_type": str(session.get("mode") or "mixed")[:80]} for i in range(count)],
                "provider": "template",
                "model": "local-template-v1",
                "agent": "interview_questions",
                "fallback": True,
                "fallback_reason": f"type={type(exc).__name__}, value={str(exc)[:80]}",
            }
        rows = []
        for index, item in enumerate(questions_payload.get("questions") or [], start=1):
            rows.append(
                {
                    "user_id": str(user.id),
                    "session_id": str(session_id),
                    "position": index,
                    "question": str(item.get("question") or "").strip()[:800],
                    "question_type": (item.get("question_type") or session.get("mode") or "mixed")[:80],
                    "source_context": {
                        "provider": questions_payload.get("provider"),
                        "model": questions_payload.get("model"),
                    },
                }
            )
        if rows:
            client.table("interview_questions").insert(rows).execute()

    questions = (
        client.table("interview_questions")
        .select("id,position,question,question_type,source_context,created_at")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .order("position")
        .execute()
        .data
        or []
    )
    write_activity(
        client, user, "interview_started", "Interview session started", "interview_session", str(session_id)
    )
    return {
        "session": result,
        "questions": questions,
        "question_provider": questions_payload.get("provider"),
        "question_model": questions_payload.get("model"),
        "agent": questions_payload.get("agent") or "interview_questions",
        "fallback": bool(questions_payload.get("fallback")),
        "fallback_reason": questions_payload.get("fallback_reason"),
    }


@router.post("/interviews/{session_id}/responses", status_code=201)
async def add_response(
    session_id: UUID,
    payload: InterviewResponseCreate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Store an answer, return live interviewer reply, and optionally insert a follow-up."""
    client = client_for(settings, user)
    session = owned_row(client, "interview_sessions", session_id, user)
    if session.get("status") == "completed":
        raise ApiError(409, "interview_already_completed", "This interview is already complete.")
    question_rows = (
        client.table("interview_questions")
        .select("id,question,question_type,position,source_context")
        .eq("id", str(payload.question_id))
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not question_rows:
        raise ApiError(404, "question_not_found", "The question does not belong to this interview session.")
    question = question_rows[0]
    answer_text = (payload.transcript or payload.typed_response or "").strip()
    client_speech = payload.speech_metrics if isinstance(payload.speech_metrics, dict) else None
    existing_questions = (
        client.table("interview_questions")
        .select("id,position,question,question_type,source_context")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .order("position")
        .execute()
        .data
        or []
    )
    existing_responses = (
        client.table("interview_responses")
        .select("question_id,transcript,typed_response")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    answer_by_question = {
        str(row.get("question_id")): str(row.get("transcript") or row.get("typed_response") or "")
        for row in existing_responses
        if row.get("question_id")
    }
    recent_turns = [
        {
            "question": str(item.get("question") or "")[:400],
            "answer": str(answer_by_question.get(str(item.get("id"))) or "")[:800],
            "question_type": item.get("question_type"),
        }
        for item in existing_questions
        if answer_by_question.get(str(item.get("id")))
    ][-6:]
    already_followed_up = is_follow_up_question(question.get("source_context"))
    follow_ups_used = sum(
        1 for item in existing_questions if is_follow_up_question(item.get("source_context"))
    )
    evaluation = await evaluate_interview_answer(
        _stage3_interview_settings(settings, user),
        question=str(question.get("question") or ""),
        answer=answer_text,
        question_type=question.get("question_type"),
        target_role=session.get("target_role"),
        mode=session.get("mode"),
        duration_seconds=payload.duration_seconds,
        recent_turns=recent_turns,
        already_followed_up=already_followed_up,
        follow_ups_used=follow_ups_used,
        seed_count=int(session.get("question_count") or 5),
    )
    # Prefer server-measured delivery; optionally merge client speech_metrics duration if server lacks it.
    if client_speech and not evaluation.get("speaking_delivery", {}).get("duration_seconds"):
        raw_dur = client_speech.get("duration_seconds")
        try:
            if raw_dur is not None and float(raw_dur) > 0:
                from app.features.interview.agent.evaluator import analyze_speaking_delivery

                evaluation["speaking_delivery"] = analyze_speaking_delivery(
                    answer_text, float(raw_dur)
                )
        except (TypeError, ValueError):
            pass
    row = {
        "question_id": str(payload.question_id),
        "typed_response": payload.typed_response,
        "transcript": payload.transcript or payload.typed_response,
        "duration_seconds": payload.duration_seconds,
        "speech_metrics": client_speech,
        "session_id": str(session_id),
        "user_id": str(user.id),
        "created_at": utc_now(),
        "evaluation": evaluation,
        "score": evaluation.get("score"),
        "verdict": evaluation.get("verdict"),
        "filler_analysis": evaluation.get("filler_analysis") or {},
        "speaking_delivery": evaluation.get("speaking_delivery") or {},
    }
    saved = client.table("interview_responses").insert(row).execute().data[0]

    follow_up_row = None
    follow_text = str(evaluation.get("follow_up_question") or "").strip()
    under_budget = len(existing_questions) < max_question_budget(session)
    if evaluation.get("should_follow_up") and follow_text and under_budget and not already_followed_up:
        current_pos = int(question.get("position") or 0)
        later = sorted(
            [item for item in existing_questions if int(item.get("position") or 0) > current_pos],
            key=lambda item: int(item.get("position") or 0),
            reverse=True,
        )
        for item in later:
            client.table("interview_questions").update(
                {"position": int(item.get("position") or 0) + 1}
            ).eq("id", str(item.get("id"))).eq("user_id", str(user.id)).execute()
        inserted = (
            client.table("interview_questions")
            .insert(
                {
                    "user_id": str(user.id),
                    "session_id": str(session_id),
                    "position": current_pos + 1,
                    "question": follow_text[:800],
                    "question_type": "follow_up",
                    "source_context": {
                        "kind": "follow_up",
                        "parent_question_id": str(question.get("id")),
                        "provider": evaluation.get("provider"),
                    },
                    "created_at": utc_now(),
                }
            )
            .execute()
            .data
            or []
        )
        follow_up_row = inserted[0] if inserted else None

    questions = (
        client.table("interview_questions")
        .select("id,position,question,question_type,source_context,created_at")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .order("position")
        .execute()
        .data
        or []
    )
    return {
        "response": saved,
        "evaluation": evaluation,
        "follow_up": follow_up_row,
        "questions": questions,
        "question": {
            "id": question.get("id"),
            "position": question.get("position"),
            "question": question.get("question"),
            "question_type": question.get("question_type"),
        },
    }


async def _create_interview_report(
    client,
    settings: Settings,
    user: CurrentUser,
    session_id: UUID,
    session: dict[str, Any],
) -> dict[str, Any]:
    """Build and persist the latest report for a session.

    This is shared by completion and the report read path so completed legacy
    sessions without a report can be repaired on first view.
    """
    questions = (
        client.table("interview_questions")
        .select("id,position,question,question_type")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .order("position")
        .execute()
        .data
        or []
    )
    responses = (
        client.table("interview_responses")
        .select("*")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    latest_by_q: dict[str, dict[str, Any]] = {}
    for row in responses:
        qid = str(row.get("question_id") or "")
        if not qid:
            continue
        previous = latest_by_q.get(qid)
        if previous is None or str(row.get("created_at") or "") >= str(previous.get("created_at") or ""):
            latest_by_q[qid] = row

    turns: list[dict[str, Any]] = []
    for question in questions:
        qid = str(question.get("id") or "")
        response = latest_by_q.get(qid)
        if not response:
            turns.append(
                {
                    "question_id": qid,
                    "position": question.get("position"),
                    "question": question.get("question"),
                    "question_type": question.get("question_type"),
                    "answer": "[No answer provided]",
                    "unattempted": True,
                    "evaluation": {
                        "verdict": "unattempted",
                        "score": 0,
                        "interviewer_feedback": "This question was skipped or not answered.",
                        "strengths": [],
                        "improvements": ["Attempt every question to practice full interview coverage."],
                    },
                    "gaze_metrics": None,
                }
            )
            continue
        answer = (response.get("transcript") or response.get("typed_response") or "").strip()
        evaluation = response.get("evaluation") or {}
        if not evaluation and answer:
            evaluation = await evaluate_interview_answer(
                _stage3_interview_settings(settings, user),
                question=str(question.get("question") or ""),
                answer=answer,
                question_type=question.get("question_type"),
                target_role=session.get("target_role"),
                mode=session.get("mode"),
                duration_seconds=response.get("duration_seconds"),
            )
        if isinstance(evaluation, dict) and not evaluation.get("gaze_metrics"):
            # Prefer metrics stored on the response document when eval payload is older.
            if response.get("gaze_metrics"):
                evaluation = {**evaluation, "gaze_metrics": response.get("gaze_metrics")}
        turns.append(
            {
                "question_id": qid,
                "position": question.get("position"),
                "question": question.get("question"),
                "question_type": question.get("question_type"),
                "answer": answer,
                "evaluation": evaluation,
                "gaze_metrics": (evaluation or {}).get("gaze_metrics")
                if isinstance(evaluation, dict)
                else response.get("gaze_metrics"),
            }
        )

    report_body = await generate_interview_session_report(
        _stage3_interview_settings(settings, user),
        turns=turns,
        target_role=session.get("target_role"),
        mode=session.get("mode"),
        fallback_on_error=True,
    )
    report_row = {
        "user_id": str(user.id),
        "session_id": str(session_id),
        "created_at": utc_now(),
        "status": "ready",
        "overall_score": int(round(float(report_body["overall_score"]))) if report_body.get("overall_score") is not None else None,
        "communication_score": int(round(float(report_body["communication_score"]))) if report_body.get("communication_score") is not None else None,
        "structure_score": int(round(float(report_body["structure_score"]))) if report_body.get("structure_score") is not None else None,
        "content_score": int(round(float(report_body["content_score"]))) if report_body.get("content_score") is not None else None,
        "summary": report_body.get("overall_summary"),
        "report": report_body,
        "provider": report_body.get("provider"),
        "model": report_body.get("model"),
        "report_version": report_body.get("report_version") or INTERVIEW_REPORT_VERSION,
    }
    existing_reports = (
        client.table("interview_reports")
        .select("id")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    for old in existing_reports:
        if old.get("id"):
            client.table("interview_reports").delete().eq("id", str(old["id"])).eq(
                "user_id", str(user.id)
            ).execute()
    return client.table("interview_reports").insert(report_row).execute().data[0]


@router.post("/interviews/{session_id}/complete")
async def complete_interview(
    session_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Mark session complete and persist a detailed debrief report."""
    client = client_for(settings, user)
    session = owned_row(client, "interview_sessions", session_id, user)
    if session.get("status") == "completed":
        return await get_interview_report(session_id, user, settings)
    questions = (
        client.table("interview_questions")
        .select("id")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    answered = (
        client.table("interview_responses")
        .select("question_id")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    answered_ids = {str(row.get("question_id")) for row in answered if row.get("question_id")}
    required_ids = {str(row.get("id")) for row in questions if row.get("id")}
    if required_ids - answered_ids:
        raise ApiError(409, "interview_questions_unanswered", "Answer every interview question before completing the session.")
    result = (
        client.table("interview_sessions")
        .update({"status": "completed", "completed_at": utc_now()})
        .eq("id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data[0]
    )
    saved_report = await _create_interview_report(client, settings, user, session_id, session)
    write_activity(
        client,
        user,
        "interview_completed",
        "Practice session completed",
        "interview_session",
        str(session_id),
    )
    return {
        "session": result,
        "report": saved_report,
        "message": "Session completed. Review your report.",
    }


@router.get("/interviews/{session_id}/report")
async def get_interview_report(
    session_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    session = owned_row(client, "interview_sessions", session_id, user)
    session.pop("operation_fingerprint", None)
    rows = (
        client.table("interview_reports")
        .select("*")
        .eq("session_id", str(session_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    if not rows:
        raise ApiError(404, "report_not_found", "No saved report is available for this session.")
    # Prefer newest by created_at when multiple exist.
    rows = sort_rows_by_recency(rows, desc=True, preferred="created_at")
    report = rows[0]
    questions = owned_rows_for_session(client, "interview_questions", session_id, user)
    responses = owned_rows_for_session(client, "interview_responses", session_id, user)
    question_ids = {str(question["id"]) for question in questions}
    body = report.get("report") or {}
    report_version = report.get("report_version") or (
        body.get("report_version") if isinstance(body, dict) else None
    )
    is_transcript_report = report_version == TRANSCRIPT_REPORT_VERSION
    assessment_enabled = bool(getattr(settings, "interview_assessment_enabled", False))
    # Transcript reports keep their coaching scores regardless of legacy assessment gating.
    if isinstance(body, dict) and not is_transcript_report:
        from app.features.interview.agent.safeguards import gate_numerical_scores

        body = gate_numerical_scores(dict(body), assessment_enabled)
        report = {**report, "report": body}
    if not assessment_enabled and not is_transcript_report:
        for k in ("overall_score", "communication_score", "structure_score", "content_score"):
            if k in report:
                report[k] = None

    raw_transcript = session.get("transcript")
    if isinstance(raw_transcript, list) and raw_transcript:
        transcript = normalize_transcript(raw_transcript)
    else:
        transcript = build_legacy_transcript(
            questions,
            responses,
            interviewer_name=session.get("interviewer_name"),
        )
    session.pop("transcript", None)

    reviewed_ids = {
        str(review.get("question_id"))
        for review in (body.get("question_reviews") if isinstance(body, dict) else []) or []
    }
    unlinked = []
    for response in responses:
        text = response.get("typed_response") or response.get("transcript")
        if text and str(response.get("question_id")) not in question_ids:
            unlinked.append({"id": response["id"], "text": text})
    return {
        "session": session,
        "report": report,
        "transcript": transcript,
        "intelligence": report_intelligence(client, user, session),
        "missing_question_count": len(question_ids - reviewed_ids),
        "unlinked_answers": unlinked,
    }


def owned_rows_for_session(client, table: str, session_id: UUID, user: CurrentUser) -> list[dict]:
    return (
        client.table(table).select("*").eq("session_id", str(session_id))
        .eq("user_id", str(user.id)).execute().data or []
    )

