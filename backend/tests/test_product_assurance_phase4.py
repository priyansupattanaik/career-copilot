"""Phase 4 release-candidate checks for provider minimisation and AI reliability."""
from __future__ import annotations

import asyncio
import importlib.util
import json
from pathlib import Path

from app.agents.payload import allowlisted, sanitize
from app.features.job_discovery import DiscoveryPreferences, rank
from app.features.job_agent import _preferences, _public_profile, _skills

# Self-contained mixed-scan fixture (no audit-output dependency in released tests)


def test_allowlist_drops_contact_credentials_and_unknown_fields():
    profile = {
        "headline": "Platform engineer",
        "summary": "Built services.",
        "email": "person@example.com",
        "phone": "+1 555 0100",
        "password_hash": "x",
        "internal_id": "abc",
        "nested": {"token": "secret"},
        "experience": [{"title": "Engineer", "secret": "x"}],
    }
    result = _public_profile(profile)
    assert result == {"headline": "Platform engineer", "summary": "Built services."}


def test_allowlist_keeps_only_scalar_values_and_removes_query_strings():
    result = allowlisted(
        {"headline": "Analyst https://x.test/a?token=abc", "years_experience": 4,
         "unknown": "drop", "languages": ["English", {"bad": 1}]},
        ("headline", "years_experience", "languages"),
    )
    assert result["headline"] == "Analyst https://x.test/a"
    assert result["years_experience"] == 4
    assert "unknown" not in result
    assert result["languages"] == ["English"]


def test_boundary_sanitizer_removes_nested_secrets_and_contact_values():
    payload = {"candidate": {"email": "a@b.co", "skills": ["Python"], "note": "call +1 555 010 9999"},
               "meta": {"access_token": "t", "keep": 1}, "url": "https://x.test/j?session=1"}
    clean = sanitize(payload)
    assert "email" not in clean["candidate"]
    assert "[removed]" in clean["candidate"]["note"]
    assert "access_token" not in clean["meta"]
    assert clean["url"] == "https://x.test/j"


def test_skill_normalisation_accepts_strings_and_dicts_only():
    assert _skills(["Python", {"name": "SQL"}, {"label": "Go"}, {"secret": "x"}, 7]) == ["Python", "SQL", "Go"]


def test_preferences_allowlist_drops_private_fields():
    result = _preferences({"target_roles": ["Backend"], "salary_min": 1, "auth_token": "t", "notes": "x"})
    assert result == {"target_roles": ["Backend"], "salary_min": 1}


def test_title_only_match_is_labelled_and_weights_unchanged():
    job = {"id": "j1", "title": "Backend Engineer", "company": "C", "requirements": ["Python", "Kubernetes"],
           "eligibility_evidence": {}}
    result = rank(job, "Sales assistant with retail experience.", [], DiscoveryPreferences(target_role="Backend Engineer"))
    assert result["match_score"] == 55  # 55 role weight, 0 supported requirements
    assert result["match_breakdown"]["title_only"] is True
    assert result["match_breakdown"]["recommendation_strength"] == "title_only"


def test_supported_skills_change_strength_not_weights():
    job = {"id": "j2", "title": "Backend Engineer", "company": "C", "requirements": ["Python", "Docker"],
           "eligibility_evidence": {}}
    result = rank(job, "Built Python services and ran Docker images in production.", [],
                  DiscoveryPreferences(target_role="Backend Engineer"))
    assert result["match_breakdown"]["title_only"] is False
    assert result["match_breakdown"]["recommendation_strength"] == "supported_skills"
    assert result["match_score"] == 100


def _mixed_scan_pdf() -> bytes:
    import io
    from PIL import Image, ImageDraw
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    image = Image.new("RGB", (1275, 1650), "white")
    draw = ImageDraw.Draw(image)
    for index in range(10):
        draw.rectangle([120, 200 + index * 90, 1150, 250 + index * 90], fill="black")
    img_buf = io.BytesIO()
    image.save(img_buf, format="PNG")
    pdf_buf = io.BytesIO()
    pdf = canvas.Canvas(pdf_buf, pagesize=(612, 792))
    text_obj = pdf.beginText(60, 720)
    text_obj.setFont("Helvetica", 11)
    for line in ["Sam Okafor", "Skills", "Python, SQL, Docker"]:
        text_obj.textLine(line)
    pdf.drawText(text_obj)
    pdf.showPage()
    pdf.drawImage(ImageReader(io.BytesIO(img_buf.getvalue())), 0, 0, width=612, height=792)
    pdf.showPage()
    pdf.save()
    return pdf_buf.getvalue()


def test_partial_pdf_scan_is_explicit_and_never_claims_completeness():
    """A mixed scan either fails with a stated reason or warns about the gap."""
    from app.core.errors import ApiError
    from app.features.document_parsing.parsing.text_extract import extract_text_meta

    try:
        text, meta = extract_text_meta(_mixed_scan_pdf(), "application/pdf")
    except ApiError as exc:
        assert exc.status_code == 422
        assert exc.code == "document_has_no_text"
        return
    assert text.strip()
    if meta["pages"] > 1:
        assert meta["pages_with_text"] <= meta["pages"]
        if meta["pages_with_text"] < meta["pages"]:
            assert meta["partially_scanned"] is True
            assert meta["warnings"]


def test_provider_payload_inside_rank_jobs_has_no_private_fields(monkeypatch):
    from app.features import job_agent

    captured = {}

    async def fake_failover(settings, **kwargs):
        captured.update(kwargs["user_payload"])
        return {"evaluations": []}, "fake"

    monkeypatch.setattr(job_agent, "generate_structured_with_failover", fake_failover)
    asyncio.run(
        job_agent.rank_jobs_with_agent(
            settings=None,
            candidate={
                "profile": {"headline": "Engineer", "email": "x@y.co", "password": "p", "internal_id": "z"},
                "preferences": {"target_roles": ["Backend"], "token": "t"},
                "skills": ["Python", {"name": "SQL", "api_key": "k"}],
                "confirmed_evidence": "Built Python services.",
                "access_token": "secret",
            },
            jobs=[{"id": "j1", "title": "Backend Engineer", "requirements": ["Python"]}],
        )
    )
    serialized = json.dumps(captured).casefold()
    for forbidden in ("x@y.co", "password", "internal_id", "access_token", "api_key", "\"token\""):
        assert forbidden not in serialized
    assert captured["candidate"]["skills"] == ["Python", "SQL"]


def test_production_configuration_fails_closed():
    from app.core.config import get_settings

    base = get_settings()
    assert base.production_problems() == []
    broken = base.model_copy(update={"app_env": "production", "auth_secret": "short",
                                     "supabase_url": "", "frontend_origins": ["http://x.test"]})
    problems = broken.production_problems()
    assert any("AUTH_SECRET" in row for row in problems)
    assert any("SUPABASE_URL" in row for row in problems)
    assert any("https" in row for row in problems)
    try:
        broken.assert_production_ready()
    except RuntimeError as exc:
        assert "Invalid production configuration" in str(exc)
    else:
        raise AssertionError("production assertion did not raise")
