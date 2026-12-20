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
