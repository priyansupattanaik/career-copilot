from __future__ import annotations

from app.api.support import _title_from_upload_filename
from app.features.ats.ats_score import ALIAS_GROUPS, score_resume
from app.features.ats.nvidia_ats_engine import measure
from app.features.document_parsing.parsing.sections import canonical_section_key, match_section_heading
from app.features.document_parsing.parsing.text_extract import _normalize_extracted_text


def test_compound_and_kerning_split_headings() -> None:
    assert canonical_section_key("Work and Research Experience") == "experience"
    assert canonical_section_key("Research and Work Experience") == "experience"
    assert canonical_section_key("Professional and Research Experience") == "experience"
    assert canonical_section_key("Industry and Research Experience") == "experience"
    assert canonical_section_key("Employment and Research Experience") == "experience"
    assert canonical_section_key("Educa Tion") == "education"
    assert canonical_section_key("CER TIFICA TIONS") == "certifications"
    assert canonical_section_key("A W ARDS") == "awards"
    assert match_section_heading("Educa Tion") == "education"
    assert match_section_heading("CER TIFICA TIONS") == "certifications"
    assert canonical_section_key("Educa Tion.") != "education"
    long_line = "I studied education at a school that was far away from home today"
    assert len(long_line) > 45
    assert canonical_section_key(long_line) != "education"


def test_stripped_pdf_bullets_still_count_as_impact() -> None:
    resume = """
Jane Doe
jane@example.com

Experience
Software Engineer, Acme Corp
Jan 2020 - Present
Ownership of the payments platform across three product regions
Reliability work for the mobile checkout flow during peak traffic
Latency improvements for the order pipeline across peak sales hours
Senior Software Engineer at Acme Corporation Worldwide

Projects
Internal billing portal for finance operations and reporting
"""
    pillar = measure(resume, "Senior engineer with 5 years of experience", [], None)
    signals = pillar["impact_bullet_quality"]["signals"]
    assert signals["bullets_analyzed"] == 4
    assert pillar["impact_bullet_quality"]["score"] > 0


def test_explicit_bullets_skip_the_whitespace_fallback() -> None:
    resume = """
Experience
- Shipped the billing service for enterprise customers last year
- Reduced failed payments across the checkout flow by 12 percent
- Improved refund handling for the support team during peak weeks
Ownership of an unrelated tools list that should stay out of impact
"""
    pillar = measure(resume, "Engineer", [], None)
    assert pillar["impact_bullet_quality"]["signals"]["bullets_analyzed"] == 3


def test_pdf_icon_ligatures_are_stripped() -> None:
    raw = "Portfolio /gtb https://example.com\nLinks /g♀be /♀nedn /♀r end"
    cleaned = _normalize_extracted_text(raw)
    assert "/gtb" not in cleaned
    assert "♀" not in cleaned
    assert "https://example.com" in cleaned
    assert cleaned.startswith("Portfolio")


def test_upload_title_uses_filename_not_account_name() -> None:
    assert _title_from_upload_filename("java_backend_deepak_resume.pdf", "Priyansu Pattanaik") == (
        "Java Backend Deepak Resume"
    )
    assert _title_from_upload_filename("My-Platform-Resume.docx", "Priyansu Pattanaik") == "My Platform Resume"
    assert _title_from_upload_filename("resume.pdf", "Priyansu Pattanaik") == "Priyansu Pattanaik Resume"
    assert _title_from_upload_filename("document.txt", "Priyansu Pattanaik") == "Priyansu Pattanaik Resume"


def test_ci_cd_aliases_and_experience_section_priority() -> None:
    aliases = set(ALIAS_GROUPS["ci/cd"])
    for alias in ("jenkins", "github actions", "gitlab ci", "circleci", "jenkins pipeline"):
        assert alias in aliases
    resume = """
Skills
Docker, Git, Jenkins

Experience
Software Engineer, Example
Docker, Git, and Jenkins are part of the production platform for this team.
"""
    score = score_resume(resume, "Requirements\nDocker\nGit\nJenkins\n")
    found = {item.requirement: item for item in score.evidence}
    for term in ("docker", "git", "ci/cd"):
        item = found[term]
        assert item.match_strength == "strong", term
        assert item.resume_section == "experience"


def test_dot_separated_dates_without_spaces_measure_experience_accurately() -> None:
    from app.features.ats.nvidia_ats_engine import experience

    lines = [
        "Senior Research Engineer — Lab A | Sep.2021 - Present",
        "Software Engineer — Company B | Jul.2020 - Sep.2021",
        "Research Assistant — Institute C | May.2013 - Apr.2018",
    ]
    result = experience(lines, "")
    sigs = result["signals"]
    assert sigs["dated_roles"] == 3
    assert sigs["experience_years"] >= 9.5


def test_intact_and_pdf_split_numbered_bullets_score_impact() -> None:
    from app.features.ats.nvidia_ats_engine import measure

    class _Kw:
        evidence = []

    text = "\n".join(
        [
            "Experience",
            "Senior Engineer — Acme | Sep.2021 - Present",
            "1. Built distributed caching layer reducing p99 latency by 40%.",
            "2. Reduced cloud compute spend by 25% across 12 services.",
            "Projects",
            "1",
            ". Developed automated CI/CD pipeline serving 50,000+ daily requests.",
            "2",
            ". Reduced deployment rollback time by 60% using canary checks.",
        ]
    )
    pillars = measure(text, "", _Kw().evidence, None)
    impact_pillar = pillars["impact_bullet_quality"]
    sigs = impact_pillar["signals"]
    assert sigs["bullets_analyzed"] == 4
    assert sigs["strong_verb_bullets"] >= 4
    assert sigs["quantified_bullets"] >= 4
    assert impact_pillar["score"] > 0


def test_measure_reuses_section_heading_matcher_for_compound_experience_header() -> None:
    from app.features.ats.nvidia_ats_engine import measure

    resume = "\n".join(
        [
            "Priyansu Pattanaik",
            "Work and Research Experience",
            "Senior Research Engineer — Acme | Sep.2021 - Present",
            "1. Built distributed caching layer reducing p99 latency by 40%.",
            "2. Led migration of 12 microservices to FastAPI and PostgreSQL.",
        ]
    )
    pillars = measure(resume, "Python FastAPI engineer with 2+ years experience", [], None)
    assert pillars["ats_parseability"]["signals"]["has_experience"] is True
    assert pillars["experience_seniority"]["signals"]["dated_roles"] >= 1
    assert pillars["experience_seniority"]["score"] > 0
    assert pillars["impact_bullet_quality"]["signals"]["bullets_analyzed"] >= 1
    assert pillars["impact_bullet_quality"]["score"] > 0
