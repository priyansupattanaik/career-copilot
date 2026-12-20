from __future__ import annotations

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest
from reportlab.pdfgen.canvas import Canvas

from app.features.interview.live_recruiter import (
    RecruiterResumeSummary,
    RecruiterTurnMessage,
    RecruiterTurnOutput,
    RecruiterTurnRequest,
    generate_recruiter_turn,
)


def _settings(**overrides):
    base = {
        "ai_interview_enabled": True,
        "groq_configured": False,
        "nvidia_configured": False,
    }
    base.update(overrides)
    return SimpleNamespace(**base)


@pytest.mark.anyio
async def test_live_recruiter_greeting_requests_resume():
    req = RecruiterTurnRequest(
        recruiter_name="Priya",
        candidate_name="Priyansu Pattanaik",
        stage="greeting",
    )
    res = await generate_recruiter_turn(_settings(), req)
    assert res.next_stage == "request_resume"
    assert res.request_resume_ui is True
    assert "Priyansu" in res.reply
    assert "resume" in res.reply.lower()


@pytest.mark.anyio
async def test_live_recruiter_reacts_to_uploaded_resume_without_hallucination():
    summary = RecruiterResumeSummary(
        filename="Priyansu_CV.pdf",
        full_name="Priyansu Pattanaik",
        current_role="Full Stack Developer Intern",
        skills=["Python", "FastAPI", "React", "TypeScript"],
        experiences=["Full Stack Developer Intern at Indoplus"],
        projects=["Career Copilot"],
    )
    req = RecruiterTurnRequest(
        recruiter_name="Priya",
        candidate_name="Priyansu",
        stage="request_resume",
        resume_text="Priyansu Pattanaik\nFull Stack Developer Intern at Indoplus\nSkills: Python, FastAPI, React, TypeScript",
        resume_summary=summary,
        resume_just_uploaded=True,
        turn_count=1,
    )
    res = await generate_recruiter_turn(_settings(), req)
    assert res.next_stage == "interviewing"
    assert res.request_resume_ui is False
    assert "Indoplus" in res.reply or "Full Stack Developer Intern" in res.reply


@pytest.mark.anyio
async def test_live_recruiter_handles_crosstalk_interruption():
    req = RecruiterTurnRequest(
        recruiter_name="Arjun",
        target_role="Backend Engineer",
        stage="interviewing",
        user_message="Wait, I actually built the caching layer in Redis too.",
        interrupted=True,
        turn_count=3,
        history=[
            RecruiterTurnMessage(role="recruiter", text="Tell me about how you scaled the API."),
        ],
    )
    res = await generate_recruiter_turn(_settings(), req)
    assert res.next_stage == "interviewing"
    assert "go ahead" in res.reply.lower() or "sorry" in res.reply.lower()


@pytest.mark.anyio
async def test_live_recruiter_uses_llm_when_available_and_strips_markdown():
    async def fake_llm(**kwargs):
        return (
            RecruiterTurnOutput(
                reply="**Oh nice!** Tell me more about how you built FastAPI routes at Indoplus.",
                next_stage="interviewing",
                request_resume_ui=False,
                detected_role="Full Stack Engineer",
                question_topic="FastAPI",
                should_wrap_up=False,
            ),
            "groq",
        )

    req = RecruiterTurnRequest(
        recruiter_name="Priya",
        stage="interviewing",
        user_message="I used FastAPI and React at Indoplus.",
        turn_count=2,
    )
    res = await generate_recruiter_turn(_settings(), req, injected_llm_call=fake_llm)
    assert res.provider == "groq"
    assert "**" not in res.reply
    assert "Indoplus" in res.reply


@pytest.mark.anyio
async def test_live_recruiter_skips_resume_and_interviews_by_role():
    req = RecruiterTurnRequest(
        recruiter_name="Priya",
        target_role="Machine Learning Engineer",
        stage="request_resume",
        resume_skipped=True,
        turn_count=1,
    )
    res = await generate_recruiter_turn(_settings(), req)
    assert res.next_stage == "interviewing"
    assert res.request_resume_ui is False
    assert "Machine Learning Engineer" in res.reply


def test_live_resume_upload_pdf_extraction():
    from app.features.document_parsing.parsing.text_extract import PDF_MIME, extract_text
    from app.features.profile.autofill.deterministic import extract_resume_deterministic

    buf = io.BytesIO()
    c = Canvas(buf)
    lines = [
        "Priyansu Pattanaik",
        "Bhubaneswar, India | priyansu@example.com",
        "EXPERIENCE",
        "Full Stack Developer Intern | Indoplus | Aug 2024 - Apr 2025",
        "- Built FastAPI backend endpoints and React TypeScript interfaces for enterprise workflows.",
        "SKILLS",
        "Python, FastAPI, React, TypeScript, PostgreSQL, Docker",
        "EDUCATION",
        "B.Tech in Computer Science, Trident Academy of Technology (2021 - 2025)",
    ]
    for idx, line in enumerate(lines):
        c.drawString(50, 760 - idx * 20, line)
    c.save()

    text = extract_text(buf.getvalue(), PDF_MIME, reading_order=True)
    det = extract_resume_deterministic(text)
    assert getattr(det.full_name, "value", det.full_name) == "Priyansu Pattanaik"
    assert any("Python" in s for s in det.skills)
    assert any("Indoplus" in (e.company or "") for e in det.experience)


def _sample_resume_pdf() -> bytes:
    buf = io.BytesIO()
    c = Canvas(buf)
    lines = [
        "Priyansu Pattanaik",
        "Bhubaneswar, India | priyansu@example.com",
        "EXPERIENCE",
        "Full Stack Developer Intern | Indoplus | Aug 2024 - Apr 2025",
        "- Built FastAPI backend endpoints and React TypeScript interfaces for enterprise workflows.",
        "SKILLS",
        "Python, FastAPI, React, TypeScript, PostgreSQL, Docker",
    ]
    for idx, line in enumerate(lines):
        c.drawString(50, 760 - idx * 20, line)
    c.save()
    return buf.getvalue()


def _live_resume_api(monkeypatch):
    from datetime import UTC, datetime, timedelta

    import jwt
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api.routers import interviews
    from app.core.config import get_settings
    from app.core.errors import ApiError, api_error_handler
    from app.database import repository
    from app.database.client import MemoryDatabaseClient
    from app.features.auth import service as auth

    settings = SimpleNamespace(
        app_env="test",
        auth_secret="synthetic-live-recruiter-test-secret-only",
        database_configured=False,
        supabase_storage_configured=False,
    )
    db = MemoryDatabaseClient(settings)
    owner = uuid4()
    resume_id = str(uuid4())
    resume_text = (
        "Priyansu Pattanaik\n"
        "Bhubaneswar, India | priyansu@example.com\n"
        "EXPERIENCE\n"
        "Full Stack Developer Intern | Indoplus | Aug 2024 - Apr 2025\n"
        "- Built FastAPI backend endpoints and React TypeScript interfaces.\n"
        "SKILLS\n"
        "Python, FastAPI, React, TypeScript\n"
    )
    db.set_table("users", [{"id": str(owner), "email": "synthetic@example.test", "full_name": "Priyansu Pattanaik", "token_version": 0}])
    db.set_table("resumes", [{"id": resume_id, "user_id": str(owner), "title": "CV", "deleted_at": None}])
    db.set_table(
        "resume_versions",
        [
            {
                "id": str(uuid4()),
                "resume_id": resume_id,
                "user_id": str(owner),
                "version_number": 1,
                "original_filename": "cv.pdf",
                "extraction_status": "confirmed",
                "plain_text": resume_text,
            }
        ],
    )
    monkeypatch.setattr(auth, "database_client", lambda _: db)
    monkeypatch.setattr(repository, "database_client", lambda _: db)
    app = FastAPI()
    app.include_router(interviews.router)
    app.add_exception_handler(ApiError, api_error_handler)
    app.dependency_overrides[get_settings] = lambda: settings
    token = auth.create_access_token(owner, "synthetic@example.test", settings)
    return TestClient(app), {"Authorization": "Bearer " + token}, resume_id


def test_live_resume_endpoint_uses_autofill_experience_title(monkeypatch):
    """Regression: autofill ExperienceItem exposes title/company, not role."""
    client, headers, resume_id = _live_resume_api(monkeypatch)
    saved = client.post("/interviews/live/resume", data={"resume_id": resume_id}, headers=headers)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["filename"] == "cv.pdf"
    assert body["summary"]["current_role"]
    assert any("Full Stack Developer Intern" in e for e in body["summary"]["experiences"])

    uploaded = client.post(
        "/interviews/live/resume",
        files={"file": ("cv.pdf", _sample_resume_pdf(), "application/pdf")},
        headers=headers,
    )
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()["summary"]["experiences"]


def test_tts_concat_accepts_streaming_wav_sizes():
    from app.features.interview.tts import concat_wav

    def streaming_wav(pcm: bytes) -> bytes:
        fmt = b"fmt " + (16).to_bytes(4, "little") + (1).to_bytes(2, "little") + (1).to_bytes(2, "little")
        fmt += (24000).to_bytes(4, "little") + (48000).to_bytes(4, "little") + (2).to_bytes(2, "little") + (16).to_bytes(2, "little")
        lst = b"LIST" + (26).to_bytes(4, "little") + b"\x00" * 26
        data = b"data" + b"\xff\xff\xff\xff" + pcm
        return b"RIFF" + b"\xff\xff\xff\xff" + b"WAVE" + fmt + lst + data

    pcm_a = b"\x01\x02" * 120
    pcm_b = b"\x03\x04" * 80
    out = concat_wav([streaming_wav(pcm_a), streaming_wav(pcm_b)])
    assert out[:4] == b"RIFF" and out[8:12] == b"WAVE"
    assert out.endswith(pcm_a + pcm_b)
    assert len(out) == 44 + len(pcm_a) + len(pcm_b)
