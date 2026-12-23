"""Transcript-only mock interview report tests (no video/audio persistence)."""
from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.api.schemas import LiveInterviewCommit
from app.core.errors import ApiError
from app.features.interview.reports import (
    TRANSCRIPT_REPORT_VERSION,
    build_deterministic_transcript_report,
    build_legacy_transcript,
    commit_transcript_report,
    generate_transcript_report,
    normalize_transcript,
    summarize_interview_session,
)


def _turns() -> list[dict[str, str]]:
    start = datetime(2026, 12, 23, 12, 5, 0, tzinfo=UTC)
    return [
        {
            "id": "t1",
            "speaker": "recruiter",
            "speaker_name": "Elena Vance",
            "text": "Walk me through a project you shipped.",
            "timestamp": (start + timedelta(seconds=4)).isoformat(),
        },
        {
            "id": "t2",
            "speaker": "candidate",
            "speaker_name": "Alex",
            "text": (
                "I built a FastAPI ingestion service that processed 50,000 events per minute. "
                "I owned the retry design and reduced failed jobs by 42 percent after measuring the queue."
            ),
            "timestamp": (start + timedelta(seconds=20)).isoformat(),
        },
        {
            "id": "t3",
            "speaker": "recruiter",
            "speaker_name": "Elena Vance",
            "text": "What trade-off hurt the most?",
            "timestamp": (start + timedelta(seconds=45)).isoformat(),
        },
        {
            "id": "t4",
            "speaker": "candidate",
            "speaker_name": "Alex",
            "text": (
                "I chose at-least-once delivery because exactly-once was too costly for the deadline. "
                "I added idempotency keys and tested failure cases, which kept duplicate writes under one percent."
            ),
            "timestamp": (start + timedelta(seconds=70)).isoformat(),
        },
    ]


def test_normalize_transcript_sorts_and_drops_blank_turns() -> None:
    turns = _turns()
    shuffled = [turns[2], turns[0], {**turns[1], "text": "   "}, turns[3]]
    normalized = normalize_transcript(shuffled)
    assert [turn["id"] for turn in normalized] == ["t1", "t3", "t4"]
    assert all(turn["timestamp"].endswith("Z") for turn in normalized)


def test_deterministic_report_quotes_actual_candidate_lines() -> None:
    report = build_deterministic_transcript_report(
        normalize_transcript(_turns()),
        target_role="Backend Engineer",
        duration_seconds=75,
        interviewer_name="Elena Vance",
    )
    assert report["report_version"] == TRANSCRIPT_REPORT_VERSION
    assert report["scoring_available"] is True
    assert report["too_short"] is False
    assert isinstance(report["overall_score"], int)
    assert 0 <= report["overall_score"] <= 100
    assert set(report["breakdown"]) == {"clarity", "technical_depth", "structure", "ownership"}
    joined = " ".join(report["strengths"])
    assert "FastAPI ingestion service" in joined
    assert report["improvements"]
    assert report["next_steps"]
    assert "no video" not in joined.lower()


def test_deterministic_report_is_unscored_when_too_short() -> None:
    short = normalize_transcript(
        [
            {
                "id": "a",
                "speaker": "recruiter",
                "speaker_name": "Elena Vance",
                "text": "Tell me about yourself.",
                "timestamp": "2026-12-23T12:05:00Z",
            },
            {
                "id": "b",
                "speaker": "candidate",
                "speaker_name": "Alex",
                "text": "I am a developer.",
                "timestamp": "2026-12-23T12:05:04Z",
            },
        ]
    )
    report = build_deterministic_transcript_report(short, target_role="Backend Engineer")
    assert report["scoring_available"] is False
    assert report["too_short"] is True
    assert report["overall_score"] is None
    assert all(value is None for value in report["breakdown"].values())


def test_generate_transcript_report_falls_back_without_ai() -> None:
    settings = SimpleNamespace(ai_interview_enabled=False)
    report = asyncio.run(
        generate_transcript_report(
            settings,  # type: ignore[arg-type]
            normalize_transcript(_turns()),
            target_role="Backend Engineer",
            duration_seconds=75,
        )
    )
    assert report["generation_status"] == "deterministic_fallback"
    assert report["overall_score"] is not None
    assert report["provider"] == "deterministic"


def test_build_legacy_transcript_pairs_questions_and_answers() -> None:
    transcript = build_legacy_transcript(
        [{"id": "q1", "position": 1, "question": "Tell me about a project.", "created_at": "2026-12-23T12:05:00Z"}],
        [
            {
                "id": "r1",
                "question_id": "q1",
                "typed_response": "I built a search service.",
                "created_at": "2026-12-23T12:05:20Z",
            }
        ],
        interviewer_name="Elena Vance",
    )
    assert [turn["speaker"] for turn in transcript] == ["recruiter", "candidate"]
    assert transcript[0]["speaker_name"] == "Elena Vance"
    assert transcript[1]["text"] == "I built a search service."


def test_summarize_interview_session_has_no_transcript_body() -> None:
    summary = summarize_interview_session(
        {
            "id": "session-1",
            "target_role": "Backend Engineer",
            "mode": "mixed",
            "status": "completed",
            "started_at": "2026-12-23T12:05:00Z",
            "ended_at": "2026-12-23T12:06:15Z",
            "duration_seconds": 75,
            "interviewer_name": "Elena Vance",
            "transcript": _turns(),
        },
        {
            "overall_score": 78,
            "status": "ready",
            "report_version": TRANSCRIPT_REPORT_VERSION,
            "report": {"overall_summary": "Solid transcript.", "scoring_available": True},
        },
    )
    assert summary["overall_score"] == 78
    assert summary["turn_count"] == 4
    assert summary["candidate_turn_count"] == 2
    assert "transcript" not in summary


def test_commit_transcript_report_persists_text_only_payload() -> None:
    from app.database.client import MemoryDatabaseClient
    from app.features.auth.service import CurrentUser

    settings = SimpleNamespace(
        app_env="test",
        ai_interview_enabled=False,
        storage_configured=False,
        supabase_storage_configured=False,
        document_bucket="documents",
        avatar_bucket="avatars",
        interview_assessment_enabled=False,
    )
    client = MemoryDatabaseClient(settings)  # type: ignore[arg-type]
    user = CurrentUser(
        id=UUID("11111111-1111-1111-1111-111111111111"),
        email="alex@example.com",
        access_token="test-token",
    )
    payload = LiveInterviewCommit.model_validate(
        {
            "session": {
                "mode": "mixed",
                "target_role": "Backend Engineer",
                "topic": "Live AI Recruiter Call",
                "interviewer_name": "Elena Vance",
            },
            "started_at": "2026-12-23T12:05:00Z",
            "ended_at": "2026-12-23T12:06:15Z",
            "duration_seconds": 75,
            "transcript": _turns(),
            "resume_summary": {"filename": "resume.pdf", "skills": ["Python"]},
        }
    )
    result = asyncio.run(
        commit_transcript_report(
            client,
            user,
            payload,
            settings,  # type: ignore[arg-type]
            now="2026-12-23T12:06:16Z",
        )
    )
    session = result["session"]
    report = result["report"]
    assert session["id"]
    assert session["target_role"] == "Backend Engineer"
    assert session["status"] == "completed"
    assert session["started_at"] == "2026-12-23T12:05:00Z"
    assert session["ended_at"] == "2026-12-23T12:06:15Z"
    assert session["duration_seconds"] == 75
    assert len(session["transcript"]) == 4
    assert all(turn["speaker"] in {"recruiter", "candidate"} for turn in session["transcript"])
    assert report["report_version"] == TRANSCRIPT_REPORT_VERSION
    assert report["report"]["overall_score"] is not None
    stored_session = client.get_table("interview_sessions")[0]
    stored_report = client.get_table("interview_reports")[0]
    assert "audio_path" not in stored_session
    assert "video_path" not in stored_session
    for forbidden in ("video", "audio", "recording", "media"):
        assert forbidden not in stored_session
        assert forbidden not in stored_report


def test_commit_requires_at_least_one_candidate_turn() -> None:
    from app.database.client import MemoryDatabaseClient
    from app.features.auth.service import CurrentUser

    settings = SimpleNamespace(
        app_env="test",
        ai_interview_enabled=False,
        storage_configured=False,
        supabase_storage_configured=False,
        document_bucket="documents",
        avatar_bucket="avatars",
        interview_assessment_enabled=False,
    )
    client = MemoryDatabaseClient(settings)  # type: ignore[arg-type]
    user = CurrentUser(
        id=UUID("11111111-1111-1111-1111-111111111111"),
        email="alex@example.com",
        access_token="test-token",
    )
    payload = LiveInterviewCommit.model_validate(
        {
            "session": {"mode": "mixed", "target_role": "Backend Engineer"},
            "started_at": "2026-12-23T12:05:00Z",
            "ended_at": "2026-12-23T12:05:10Z",
            "duration_seconds": 10,
            "transcript": [
                {
                    "id": "t1",
                    "speaker": "recruiter",
                    "speaker_name": "Elena Vance",
                    "text": "Hello, can you hear me?",
                    "timestamp": "2026-12-23T12:05:00Z",
                }
            ],
        }
    )
    with pytest.raises(ApiError) as exc:
        asyncio.run(
            commit_transcript_report(client, user, payload, settings, now="2026-12-23T12:05:11Z")  # type: ignore[arg-type]
        )
    assert exc.value.code == "empty_interview_transcript"
    assert client.get_table("interview_sessions") == []


def test_interview_routes_save_list_view_and_delete(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.api.routers import interviews as router
    from app.database.client import MemoryDatabaseClient
    from app.features.auth.service import CurrentUser

    settings = SimpleNamespace(
        app_env="test",
        ai_interview_enabled=False,
        interview_assessment_enabled=False,
        storage_configured=False,
        supabase_storage_configured=False,
        document_bucket="documents",
        avatar_bucket="avatars",
    )
    client = MemoryDatabaseClient(settings)  # type: ignore[arg-type]
    monkeypatch.setattr(router, "client_for", lambda _settings, _user: client)
    user = CurrentUser(
        id=UUID("11111111-1111-1111-1111-111111111111"),
        email="alex@example.com",
        access_token="test-token",
    )

    saved = asyncio.run(
        router.commit_interview(
            {
                "session": {
                    "mode": "mixed",
                    "target_role": "Backend Engineer",
                    "interviewer_name": "Elena Vance",
                },
                "started_at": "2026-12-23T12:05:00Z",
                "ended_at": "2026-12-23T12:06:15Z",
                "duration_seconds": 75,
                "transcript": _turns(),
            },
            user=user,
            settings=settings,  # type: ignore[arg-type]
        )
    )
    session_id = saved["session"]["id"]
    listed = router.list_interviews(user=user, settings=settings)  # type: ignore[arg-type]
    assert len(listed) == 1
    assert listed[0]["id"] == session_id
    assert listed[0]["started_at"] == "2026-12-23T12:05:00Z"
    assert listed[0]["ended_at"] == "2026-12-23T12:06:15Z"
    assert listed[0]["duration_seconds"] == 75
    assert listed[0]["turn_count"] == 4
    assert listed[0]["overall_score"] is not None
    assert "transcript" not in listed[0]

    detail = asyncio.run(
        router.get_interview_report(UUID(session_id), user=user, settings=settings)  # type: ignore[arg-type]
    )
    assert len(detail["transcript"]) == 4
    assert detail["transcript"][0]["speaker"] == "recruiter"
    assert detail["transcript"][1]["speaker"] == "candidate"
    assert detail["transcript"][0]["speaker_name"] == "Elena Vance"
    assert detail["report"]["overall_score"] is not None
    assert detail["report"]["report_version"] == TRANSCRIPT_REPORT_VERSION

    router.delete_interview(UUID(session_id), user=user, settings=settings)  # type: ignore[arg-type]
    assert client.get_table("interview_sessions") == []
    assert client.get_table("interview_reports") == []


def test_interview_commit_rejects_media_fields() -> None:
    from app.api.routers import interviews as router
    from app.features.auth.service import CurrentUser

    settings = SimpleNamespace(
        app_env="test",
        ai_interview_enabled=False,
        interview_assessment_enabled=False,
    )
    user = CurrentUser(
        id=UUID("11111111-1111-1111-1111-111111111111"),
        email="alex@example.com",
        access_token="test-token",
    )
    with pytest.raises(ApiError) as exc:
        asyncio.run(
            router.commit_interview(
                {
                    "session": {"mode": "mixed"},
                    "started_at": "2026-12-23T12:05:00Z",
                    "ended_at": "2026-12-23T12:06:15Z",
                    "duration_seconds": 75,
                    "transcript": _turns(),
                    "video": "data:video/webm;base64,AAAA",
                },
                user=user,
                settings=settings,  # type: ignore[arg-type]
            )
        )
    assert exc.value.code == "media_not_supported"
