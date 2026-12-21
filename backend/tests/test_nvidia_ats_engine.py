import asyncio
from types import SimpleNamespace

import pytest

from app.features.ats.nvidia_ats_engine import evaluate_ats_v2_with_nvidia

TEXT = """Experience
Jan 2020 - Jan 2022
2021 - 2023
- Built tools for 100 users
- Worked on Python
Education
2010 - 2018
Skills
SQL"""
KEYS = ["role_skill_evidence", "experience_seniority", "impact_bullet_quality", "ats_parseability"]


def run(call=None, decision="ALLOW", enabled=True):
    score = SimpleNamespace(
        evidence=[
            SimpleNamespace(
                requirement_type=kind,
                resume_section=section,
                match_strength=strength,
                matched=strength != "missing",
            )
            for kind, section, strength in [
                ("required", "experience", "strong"),
                ("preferred", "skills", "partial"),
                ("required", None, "missing"),
            ]
        ],
        matched_terms=["Python"],
        partial_terms=["SQL"],
        missing_terms=["Java"],
    )
    return asyncio.run(
        evaluate_ats_v2_with_nvidia(
            SimpleNamespace(nvidia_configured=False, nvidia_model="test"),
            resume_text=TEXT,
            job_description="Senior Python Java SQL 8+ years",
            keyword_score=score,
            domain_gate={"decision": decision},
            injected_nvidia_call=call,
            allow_ai=enabled,
        )
    )


async def review(**kwargs):
    assert kwargs["timeout_seconds"] == 18 and kwargs["allow_repair"]
    return valid_review()


def valid_review():
    return dict(
        verdict="tailor_before_applying",
        executive_summary="Python",
        ai_score_adjustment=4,
        adjustment_reason="SQL",
        knockout_risks=[],
        pillar_feedback=dict.fromkeys(KEYS, "review"),
        strengths=["Python"],
        priority_fixes=[dict(section="Skills", issue="Java", recommendation="Check", impact_level="high")],
        bullet_critiques=[
            dict(original_bullet="Worked on Python", critique="Passive", rewrite_direction="Specify task")
        ],
    )


def test_review():
    report = run(review)
    pillars = report["pillars"]
    assert [p["weight"] for p in pillars.values()] == [40, 25, 20, 15]
    assert [p["score"] for p in pillars.values()] == [51, 37.5, 50, 50]
    assert all(p["ai_feedback"] == "review" for p in pillars.values())
    ai = report["ai_feedback"]
    assert ai["status"] == "ready" and report["verdict"] == "tailor_before_applying"
    assert (
        ai["ai_score_adjustment"] == 4
        and report["composite_score"] == report["deterministic_composite_score"] + 4
    )
    assert ai["strengths"] and ai["priority_fixes"] and ai["bullet_critiques"]


async def failure(**kwargs):
    raise RuntimeError("private")


@pytest.mark.parametrize("call,enabled", [(None, True), (failure, True), (review, False)])
def test_unavailable(call, enabled):
    report = run(call, enabled=enabled)
    ai = report["ai_feedback"]
    assert ai["status"] == "unavailable" and ai["executive_summary"] is None
    assert ai["strengths"] == ai["priority_fixes"] == ai["bullet_critiques"] == ai["knockout_risks"] == []
    assert all(p["ai_feedback"] is None for p in report["pillars"].values())
    _, job, impact, structure = [p["signals"] for p in report["pillars"].values()]
    assert job["seniority_gap_flag"] and job["experience_years"] == 3
    assert impact["passive_filler_bullets"] == 1
    assert not structure["has_email"] and not structure["has_phone"]


def test_reject():
    report = run(review, "REJECT")
    assert report["composite_score"] == 0 and report["verdict"] == "high_rejection_risk"


def test_detached_pdf_markers_and_wrapped_lines():
    from app.features.ats.nvidia_ats_engine import measure

    text = "Projects\nApp | Python, SQL, React\nBuilt a portal for\n•\n100 users.\nDeployed on AWS.\n•"
    result = measure(text, "", [], None)["impact_bullet_quality"]["signals"]
    assert result["bullets_analyzed"] == 2
    assert result["strong_verb_bullets"] == 2
    assert result["quantified_bullets"] == 1


def test_programming_languages_keep_technical_skills_together():
    from app.features.document_parsing.parsing.sections import reviewable_resume_sections

    sections = reviewable_resume_sections(
        "Technical Skills\nLanguages: Python, Java\nBackend: FastAPI\nLanguages: English, Hindi"
    )
    assert sections["skills"] == ["Languages: Python, Java", "Backend: FastAPI"]
    assert sections["languages"] == ["English, Hindi"]


def test_regenerate_unverified_review_once():
    calls = []

    async def regenerate(**kwargs):
        calls.append(kwargs)
        result = valid_review()
        if len(calls) == 1:
            result["bullet_critiques"][0]["original_bullet"] = "invented evidence"
        return result

    assert run(regenerate)["ai_feedback"]["status"] == "ready"
    assert [c["allow_repair"] for c in calls] == [True, False]


def test_never_accept_unverified_quotes():
    calls = []

    async def unsupported(**kwargs):
        calls.append(kwargs)
        result = valid_review()
        result["bullet_critiques"][0]["original_bullet"] = "invented evidence"
        return result

    report = run(unsupported)
    assert len(calls) == 2
    assert "could not be verified" in report["ai_feedback"]["error_reason"]
    assert report["composite_score"] == report["deterministic_composite_score"]


def test_provider_auth_failure_does_not_retry_or_expose_detail():
    from app.core.errors import ApiError

    calls = []

    async def rejected(**kwargs):
        calls.append(kwargs)
        raise ApiError(503, "nvidia_authentication_failed", "private")

    feedback = run(rejected)["ai_feedback"]
    assert len(calls) == 1
    assert feedback["status"] == "unavailable"
    assert "private" not in feedback["error_reason"]
