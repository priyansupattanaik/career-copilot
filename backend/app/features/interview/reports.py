"""Transcript-only live interview reports.

Privacy contract: only text transcripts, timestamps, metadata, and structured
evaluation scores are ever saved. No video or raw audio is written to storage,
disk, or the database.
"""
from __future__ import annotations

import logging
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.agents.providers.reliable import generate_structured_with_failover
from app.core.config import Settings
from app.core.errors import ApiError
from app.features.interview.agent.evaluator import analyze_filler_words
from app.features.interview.agent.safeguards import sanitize_untrusted_interview_text

logger = logging.getLogger(__name__)

TRANSCRIPT_REPORT_VERSION = "interview-transcript-report-v1"
MIN_WORDS_TO_SCORE = 30

_OWNERSHIP_CUES = (
    "i led",
    "i built",
    "i owned",
    "i designed",
    "i implemented",
    "i shipped",
    "i decided",
    "i drove",
    "i created",
    "i chose",
    "i fixed",
)
_STAR_CUES = (
    "situation",
    "task",
    "action",
    "result",
    "because",
    "so that",
    "outcome",
    "impact",
    "measured",
)
_TECH_CUES = (
    "architecture",
    "api",
    "database",
    "latency",
    "throughput",
    "performance",
    "scal",
    "trade-off",
    "tradeoff",
    "test",
    "debug",
    "deploy",
    "metric",
    "algorithm",
    "system",
    "cache",
    "index",
    "security",
)


class TranscriptTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    speaker: str
    speaker_name: str
    text: str
    timestamp: str


class TranscriptReportResult(BaseModel):
    model_config = ConfigDict(extra="ignore")
    overall_summary: str = Field(min_length=10, max_length=4000)
    overall_score: int = Field(ge=0, le=100)
    clarity_score: int = Field(ge=0, le=100)
    technical_depth_score: int = Field(ge=0, le=100)
    structure_score: int = Field(ge=0, le=100)
    ownership_score: int = Field(ge=0, le=100)
    strengths: list[str] = Field(default_factory=list, max_length=10)
    improvements: list[str] = Field(default_factory=list, max_length=10)
    next_steps: list[str] = Field(default_factory=list, max_length=10)


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _iso(value: datetime) -> str:
    return _utc(value).isoformat().replace("+00:00", "Z")


def _parse_timestamp(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return _utc(value)
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return _utc(parsed)


def _clean_text(value: Any) -> str:
    return " ".join(str(value or "").split())[:8000]


def normalize_transcript(raw_turns: list[Any]) -> list[dict[str, str]]:
    """Return ordered, bounded transcript turns with ISO-8601 UTC timestamps."""
    turns: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    for index, raw in enumerate(raw_turns or []):
        if isinstance(raw, BaseModel):
            item = raw.model_dump(mode="json")
        elif isinstance(raw, dict):
            item = raw
        else:
            continue
        speaker = str(item.get("speaker") or "").strip().lower()
        if speaker not in {"recruiter", "candidate"}:
            continue
        text = _clean_text(item.get("text"))
        if not text:
            continue
        stamp = _parse_timestamp(item.get("timestamp") or item.get("created_at") or item.get("spoken_at"))
        if stamp is None:
            stamp = datetime.now(UTC)
        speaker_name = str(item.get("speaker_name") or "").strip()[:120]
        if not speaker_name:
            speaker_name = "Interviewer" if speaker == "recruiter" else "Candidate"
        turn_id = str(item.get("id") or "").strip()[:100]
        if not turn_id or turn_id in seen_ids:
            turn_id = f"turn-{index + 1}"
            suffix = 1
            while turn_id in seen_ids:
                suffix += 1
                turn_id = f"turn-{index + 1}-{suffix}"
        seen_ids.add(turn_id)
        turns.append(
            {
                "id": turn_id,
                "speaker": speaker,
                "speaker_name": speaker_name,
                "text": text,
                "timestamp": _iso(stamp),
            }
        )
    turns.sort(key=lambda turn: _parse_timestamp(turn["timestamp"]) or datetime.min.replace(tzinfo=UTC))
    return turns


def build_legacy_transcript(
    questions: list[dict[str, Any]],
    responses: list[dict[str, Any]],
    *,
    interviewer_name: str | None = None,
) -> list[dict[str, str]]:
    """Build a transcript timeline for older question/response practice sessions."""
    latest_by_question: dict[str, dict[str, Any]] = {}
    for row in responses:
        qid = str(row.get("question_id") or "")
        if not qid:
            continue
        previous = latest_by_question.get(qid)
        if previous is None or str(row.get("created_at") or "") >= str(previous.get("created_at") or ""):
            latest_by_question[qid] = row
    interviewer = (interviewer_name or "Interviewer").strip() or "Interviewer"
    ordered = sorted(questions, key=lambda row: int(row.get("position") or row.get("question_index") or 0))
    turns: list[dict[str, str]] = []
    fallback_time = datetime.now(UTC)
    for index, question in enumerate(ordered):
        qid = str(question.get("id") or f"q-{index + 1}")
        question_text = _clean_text(question.get("question") or question.get("question_text"))
        if question_text:
            stamp = _parse_timestamp(question.get("created_at")) or fallback_time
            turns.append(
                {
                    "id": f"legacy-q-{qid}",
                    "speaker": "recruiter",
                    "speaker_name": interviewer,
                    "text": question_text,
                    "timestamp": _iso(stamp),
                }
            )
        response = latest_by_question.get(qid)
        if response:
            answer = _clean_text(response.get("typed_response") or response.get("transcript"))
            if answer:
                stamp = _parse_timestamp(response.get("created_at")) or fallback_time
                turns.append(
                    {
                        "id": f"legacy-a-{response.get('id') or qid}",
                        "speaker": "candidate",
                        "speaker_name": "Candidate",
                        "text": answer,
                        "timestamp": _iso(stamp),
                    }
                )
    return turns


def _clamp_score(value: int) -> int:
    return max(0, min(100, int(round(value))))


def _excerpt(text: str, limit: int = 150) -> str:
    clean = " ".join(text.split())
    if len(clean) <= limit:
        return clean
    cut = clean[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,.;:")
    return f"{cut or clean[: limit - 1]}…"


def _weakest_label(breakdown: dict[str, int | None]) -> str:
    labels = {
        "clarity": "Clarity",
        "technical_depth": "Role fit / technical depth",
        "structure": "Structure",
        "ownership": "Ownership",
    }
    available = [(value, labels[key]) for key, value in breakdown.items() if value is not None]
    if not available:
        return "Structure"
    return min(available, key=lambda item: item[0])[1]


def build_deterministic_transcript_report(
    transcript: list[dict[str, str]],
    *,
    target_role: str | None = None,
    duration_seconds: int = 0,
    interviewer_name: str = "Elena Vance",
    reason: str = "deterministic_fallback",
) -> dict[str, Any]:
    """Honest deterministic report grounded only in transcript signals."""
    candidate_turns = [turn for turn in transcript if turn.get("speaker") == "candidate" and turn.get("text", "").strip()]
    recruiter_turns = [turn for turn in transcript if turn.get("speaker") == "recruiter"]
    candidate_text = "\n".join(turn["text"] for turn in candidate_turns)
    word_counts = [len(re.findall(r"[A-Za-z0-9']+", turn["text"])) for turn in candidate_turns]
    total_words = sum(word_counts)
    avg_words = round(total_words / len(candidate_turns)) if candidate_turns else 0
    role_label = (target_role or "this role").strip() or "this role"
    base = {
        "report_version": TRANSCRIPT_REPORT_VERSION,
        "duration_seconds": max(0, int(duration_seconds or 0)),
        "turn_count": len(transcript),
        "candidate_turn_count": len(candidate_turns),
        "recruiter_turn_count": len(recruiter_turns),
        "interviewer_name": interviewer_name,
        "target_role": target_role or None,
        "provider": "deterministic",
        "model": None,
    }

    too_short = not candidate_turns or total_words < MIN_WORDS_TO_SCORE
    if too_short:
        return {
            **base,
            "generation_status": "unscored_short_interview",
            "scoring_available": False,
            "too_short": True,
            "overall_score": None,
            "breakdown": {
                "clarity": None,
                "technical_depth": None,
                "structure": None,
                "ownership": None,
            },
            "overall_summary": (
                "This interview was too short to score honestly. Your transcript is saved below; "
                "answer at least two questions in more detail to unlock a performance breakdown."
            ),
            "strengths": [],
            "improvements": [
                "Give fuller answers (situation, what you did, and the result) so the report can evaluate your communication and depth."
            ],
            "next_steps": [
                "Run another live interview and answer at least two questions with concrete examples.",
                "Use the transcript below to practise expanding your shortest answer.",
            ],
            "fallback_note": "No scores were generated because the transcript did not contain enough evidence.",
        }

    fillers = analyze_filler_words(candidate_text)
    filler_rate = float(fillers.get("filler_rate") or 0.0)
    lower = candidate_text.lower()
    ownership_hits = sum(1 for cue in _OWNERSHIP_CUES if cue in lower)
    star_hits = sum(1 for cue in _STAR_CUES if cue in lower)
    tech_hits = sum(1 for cue in _TECH_CUES if cue in lower)
    has_numbers = bool(re.search(r"\d", candidate_text))
    has_specific_project = bool(re.search(r"\b(project|shipped|launched|built|migrated|reduced|improved)\b", lower))

    clarity = _clamp_score(90 - filler_rate * 500)
    ownership = _clamp_score(48 + ownership_hits * 8 + (8 if " my " in f" {lower} " else 0))
    structure = _clamp_score(
        44 + star_hits * 7 + (10 if avg_words >= 50 else 0) + (6 if len(candidate_turns) >= 2 else 0)
    )
    technical_depth = _clamp_score(
        48 + tech_hits * 5 + (10 if has_numbers else 0) + (8 if has_specific_project else 0) + (6 if avg_words >= 60 else 0)
    )
    breakdown = {
        "clarity": clarity,
        "technical_depth": technical_depth,
        "structure": structure,
        "ownership": ownership,
    }
    overall = _clamp_score((clarity + technical_depth + structure + ownership) / 4)

    ranked_turns = sorted(
        candidate_turns,
        key=lambda turn: (
            bool(re.search(r"\d", turn["text"])),
            any(cue in turn["text"].lower() for cue in _OWNERSHIP_CUES),
            len(turn["text"]),
        ),
        reverse=True,
    )
    strengths: list[str] = []
    for turn in ranked_turns[:3]:
        text = turn["text"]
        lowered = text.lower()
        if re.search(r"\d", text):
            why = "includes a concrete number or outcome"
        elif any(cue in lowered for cue in _OWNERSHIP_CUES):
            why = "states what you personally owned"
        elif len(text) >= 160:
            why = "gives the interviewer enough context to follow the example"
        else:
            why = "answers the question directly"
        strengths.append(f"“{_excerpt(text)}” — {why}.")
    if not strengths:
        strengths = ["You completed at least one answer in the live interview."]

    improvements: list[str] = []
    if int(fillers.get("total_count") or 0) > 0:
        improvements.append(
            f"Reduce filler words observed in your answers ({int(fillers.get('total_count') or 0)} in ~{total_words} words). Replace them with a short pause."
        )
    if avg_words < 40:
        improvements.append(
            "Expand short answers: state the situation, the action you owned, and the result in 60–90 seconds."
        )
    if not has_numbers:
        improvements.append(
            "Add one concrete number or measurable outcome to your best answer; no metrics appeared in this transcript."
        )
    if ownership_hits == 0:
        improvements.append(
            "Make your personal contribution explicit. Say what you owned instead of only describing what the team did."
        )
    if len(candidate_turns) < 2:
        improvements.append(
            "Answer more than one question next time so the report can compare your range across topics."
        )
    if not improvements:
        improvements.append(
            "Close each answer with the measurable impact of the action you described so the interviewer hears the result."
        )

    weakest = _weakest_label(breakdown)
    next_steps = [
        f"Re-answer your weakest area next: {weakest.lower()}. Record a 90-second answer with a clear result.",
        "Run another live interview and focus on one concrete project story with a measurable outcome.",
        "Review your resume analysis and pick the strongest evidence to reuse in interview answers.",
    ]
    if int(fillers.get("total_count") or 0) > 0:
        next_steps.append("Practise one answer aloud and replace every filler word with a short pause.")

    summary = (
        f"Transcript-only report for {role_label}: {len(candidate_turns)} answer(s), ~{total_words} words "
        f"across {len(transcript)} turns. Scores are coaching estimates grounded only in what you said."
    )
    if reason == "deterministic_fallback":
        summary += " The AI reviewer was unavailable, so this report uses measurable transcript signals only."
    return {
        **base,
        "generation_status": "deterministic_fallback" if reason == "deterministic_fallback" else reason,
        "scoring_available": True,
        "too_short": False,
        "overall_score": overall,
        "breakdown": breakdown,
        "overall_summary": summary,
        "strengths": strengths[:5],
        "improvements": improvements[:6],
        "next_steps": next_steps[:5],
        "fallback_note": (
            "Generated from deterministic transcript signals because the AI reviewer was unavailable."
            if reason == "deterministic_fallback"
            else None
        ),
    }


def _build_prompt_payload(
    transcript: list[dict[str, str]],
    *,
    target_role: str | None,
    duration_seconds: int,
    resume_summary: dict[str, Any] | None,
) -> dict[str, Any]:
    compact_turns = []
    for turn in transcript[-100:]:
        text = sanitize_untrusted_interview_text(turn.get("text"), max_chars=2000) or ""
        compact_turns.append(
            {
                "id": turn.get("id"),
                "speaker": turn.get("speaker"),
                "speaker_name": turn.get("speaker_name"),
                "timestamp": turn.get("timestamp"),
                "text": text,
            }
        )
    return {
        "target_role": target_role,
        "duration_seconds": max(0, int(duration_seconds or 0)),
        "transcript": compact_turns,
        "resume_summary": resume_summary if isinstance(resume_summary, dict) else None,
    }


async def generate_transcript_report(
    settings: Settings,
    transcript: list[dict[str, str]],
    *,
    target_role: str | None = None,
    duration_seconds: int = 0,
    interviewer_name: str = "Elena Vance",
    resume_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Generate a grounded transcript report. Never raises for LLM failures."""
    fallback = build_deterministic_transcript_report(
        transcript,
        target_role=target_role,
        duration_seconds=duration_seconds,
        interviewer_name=interviewer_name,
        reason="deterministic_fallback",
    )
    if fallback["too_short"]:
        return fallback
    if not getattr(settings, "ai_interview_enabled", False):
        return fallback
    try:
        prompt_path = (
            Path(__file__).resolve().parents[2] / "agents" / "prompts" / "interview_session_report_v1.txt"
        )
        system_prompt = prompt_path.read_text(encoding="utf-8")
        result, provider = await generate_structured_with_failover(
            settings,
            system_prompt=system_prompt,
            user_payload=_build_prompt_payload(
                transcript,
                target_role=target_role,
                duration_seconds=duration_seconds,
                resume_summary=resume_summary,
            ),
            schema_model=TranscriptReportResult,
            timeout_seconds=18.0,
        )
        parsed = TranscriptReportResult.model_validate(result)
        breakdown = {
            "clarity": _clamp_score(parsed.clarity_score),
            "technical_depth": _clamp_score(parsed.technical_depth_score),
            "structure": _clamp_score(parsed.structure_score),
            "ownership": _clamp_score(parsed.ownership_score),
        }
        return {
            "report_version": TRANSCRIPT_REPORT_VERSION,
            "generation_status": "ai_generated",
            "scoring_available": True,
            "too_short": False,
            "overall_score": _clamp_score(parsed.overall_score),
            "breakdown": breakdown,
            "overall_summary": parsed.overall_summary.strip()[:4000],
            "strengths": [str(item).strip()[:500] for item in parsed.strengths if str(item).strip()][:5]
            or fallback["strengths"],
            "improvements": [str(item).strip()[:500] for item in parsed.improvements if str(item).strip()][:6]
            or fallback["improvements"],
            "next_steps": [str(item).strip()[:500] for item in parsed.next_steps if str(item).strip()][:5]
            or fallback["next_steps"],
            "duration_seconds": fallback["duration_seconds"],
            "turn_count": fallback["turn_count"],
            "candidate_turn_count": fallback["candidate_turn_count"],
            "recruiter_turn_count": fallback["recruiter_turn_count"],
            "interviewer_name": interviewer_name,
            "target_role": target_role or None,
            "provider": str(provider),
            "model": getattr(settings, f"{provider}_model", None),
            "fallback_note": None,
        }
    except Exception as exc:  # noqa: BLE001 - report must always be saved
        logger.warning("transcript_report_llm_fallback reason=%s", type(exc).__name__)
        return fallback


async def commit_transcript_report(
    client,
    user: Any,
    payload: Any,
    settings: Settings,
    *,
    now: str,
) -> dict[str, Any]:
    """Persist a completed live interview transcript and its report."""
    transcript = normalize_transcript(
        [turn.model_dump(mode="json") if isinstance(turn, BaseModel) else turn for turn in payload.transcript]
    )
    candidate_turns = [turn for turn in transcript if turn["speaker"] == "candidate"]
    if not candidate_turns:
        raise ApiError(
            422,
            "empty_interview_transcript",
            "Add at least one answer before saving the interview transcript.",
        )

    started = _utc(payload.started_at)
    ended = _utc(payload.ended_at)
    if ended < started:
        ended = started
    computed = int(round((ended - started).total_seconds()))
    duration = max(0, int(payload.duration_seconds or 0))
    if duration <= 0:
        duration = max(0, computed)
    duration = min(duration, 86_400)

    target_role = (getattr(payload.session, "target_role", None) or "").strip() or None
    topic = (getattr(payload.session, "topic", None) or "").strip() or "Live AI Recruiter Call"
    interviewer_name = (getattr(payload.session, "interviewer_name", None) or "Elena Vance").strip()[:80]
    mode = str(getattr(payload.session, "mode", "mixed") or "mixed").strip()[:40]

    report_body = await generate_transcript_report(
        settings,
        transcript,
        target_role=target_role,
        duration_seconds=duration,
        interviewer_name=interviewer_name,
        resume_summary=getattr(payload, "resume_summary", None),
    )
    breakdown = report_body.get("breakdown") if isinstance(report_body.get("breakdown"), dict) else {}
    scoring_available = bool(report_body.get("scoring_available"))

    session_row = {
        "user_id": str(user.id),
        "mode": mode,
        "target_role": target_role,
        "topic": topic,
        "interviewer_name": interviewer_name,
        "status": "completed",
        "assessment_status": "available" if scoring_available else "unavailable",
        "started_at": _iso(started),
        "ended_at": _iso(ended),
        "completed_at": _iso(ended),
        "created_at": _iso(started),
        "duration_seconds": duration,
        "question_count": len([turn for turn in transcript if turn["speaker"] == "recruiter"]),
        "transcript": transcript,
    }
    inserted_sessions = client.table("interview_sessions").insert(session_row).execute().data or []
    if not inserted_sessions:
        raise ApiError(503, "interview_save_unavailable", "Could not save the interview transcript.")
    saved_session = inserted_sessions[0]
    session_id = str(saved_session.get("id") or "")

    report_row = {
        "user_id": str(user.id),
        "session_id": session_id,
        "created_at": now,
        "status": "ready",
        "overall_score": report_body.get("overall_score"),
        "communication_score": breakdown.get("clarity"),
        "structure_score": breakdown.get("structure"),
        "content_score": breakdown.get("technical_depth"),
        "summary": report_body.get("overall_summary"),
        "report": report_body,
        "provider": report_body.get("provider"),
        "model": report_body.get("model"),
        "report_version": TRANSCRIPT_REPORT_VERSION,
    }
    try:
        inserted_reports = client.table("interview_reports").insert(report_row).execute().data or []
        if not inserted_reports:
            raise ApiError(503, "interview_save_unavailable", "Could not save the interview report.")
        saved_report = inserted_reports[0]
    except Exception as exc:  # noqa: BLE001 - roll back the orphan session row
        try:
            client.table("interview_sessions").delete().eq("id", session_id).eq("user_id", str(user.id)).execute()
        except Exception:  # noqa: BLE001
            logger.warning("interview_report_rollback_failed session_id=%s", session_id)
        if isinstance(exc, ApiError):
            raise
        raise ApiError(503, "interview_save_unavailable", "Could not save the interview report.") from exc

    saved_session.pop("operation_fingerprint", None)
    return {"session": saved_session, "report": saved_report}


def summarize_interview_session(
    session: dict[str, Any],
    report_row: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Metadata-only list item for the reports index (no full transcript payload)."""
    report_body = report_row.get("report") if report_row and isinstance(report_row.get("report"), dict) else {}
    transcript = session.get("transcript") if isinstance(session.get("transcript"), list) else []
    turn_count = len([turn for turn in transcript if isinstance(turn, dict) and turn.get("text")])
    candidate_turn_count = len(
        [
            turn
            for turn in transcript
            if isinstance(turn, dict) and turn.get("speaker") == "candidate" and turn.get("text")
        ]
    )
    if not transcript and isinstance(report_body, dict):
        reviews = report_body.get("question_reviews")
        if isinstance(reviews, list) and reviews:
            turn_count = len(reviews) * 2
            candidate_turn_count = len(
                [review for review in reviews if isinstance(review, dict) and review.get("answer")]
            )
    overall: Any = report_row.get("overall_score") if report_row else None
    if overall is None and isinstance(report_body, dict):
        overall = report_body.get("overall_score")
    try:
        overall_score = int(round(float(overall))) if overall is not None else None
    except (TypeError, ValueError):
        overall_score = None
    scoring_available = report_body.get("scoring_available") if isinstance(report_body, dict) else None
    if scoring_available is None:
        scoring_available = overall_score is not None
    report_version = (
        (report_row.get("report_version") if report_row else None)
        or (report_body.get("report_version") if isinstance(report_body, dict) else None)
    )
    item = {
        "id": session.get("id"),
        "target_role": session.get("target_role"),
        "target_company": session.get("target_company"),
        "mode": session.get("mode"),
        "status": session.get("status"),
        "topic": session.get("topic"),
        "interviewer_name": session.get("interviewer_name") or "Elena Vance",
        "started_at": session.get("started_at"),
        "ended_at": session.get("ended_at") or session.get("completed_at"),
        "completed_at": session.get("completed_at"),
        "created_at": session.get("created_at"),
        "duration_seconds": session.get("duration_seconds"),
        "overall_score": overall_score,
        "scoring_available": bool(scoring_available),
        "turn_count": turn_count,
        "candidate_turn_count": candidate_turn_count,
        "summary": (report_body.get("overall_summary") if isinstance(report_body, dict) else None)
        or (report_row.get("summary") if report_row else None),
        "report_version": report_version,
        "report_status": report_row.get("status") if report_row else None,
    }
    return item
