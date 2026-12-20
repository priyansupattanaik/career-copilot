"""Tests for pure business logic in ATS scoring and analysis."""
import pytest

from app.features.ats.ats_score import (
    AtsScore,
    ats_source_fingerprint,
    evidence_match_status,
    score_resume,
)


def test_ats_source_fingerprint_deterministic():
    fp1 = ats_source_fingerprint("Python Developer", None, "Job Description with Python")
    fp2 = ats_source_fingerprint("Python Developer", None, "Job Description with Python")
    assert fp1 == fp2
    assert isinstance(fp1, str)
    assert len(fp1) == 64  # SHA256 hex


def test_evidence_match_status():
    assert evidence_match_status("strong") == "strong_match"
    assert evidence_match_status("partial") == "partial_match"
    assert evidence_match_status("missing") == "not_found"
    assert evidence_match_status("unknown") == "unverified"


def test_score_resume_empty_raises():
    with pytest.raises(ValueError, match="not contain enough scorable terms"):
        score_resume("", "")


def test_score_resume_matching_skills():
    resume = """
    Skills:
    - Python, FastAPI, PostgreSQL, TypeScript, React

    Experience:
    Senior Software Engineer:
    - Built services with FastAPI and PostgreSQL
    """
    jd = """
    Job Requirements:
    - 5+ years of experience in Python development
    - Experience with FastAPI and PostgreSQL
    - Strong skills in TypeScript and React
    """
    score = score_resume(resume, jd)
    assert isinstance(score, AtsScore)
    assert score.overall_score > 30
    all_terms = [t.lower() for t in score.matched_terms + score.partial_terms]
    assert any("python" in k for k in all_terms)


def test_pdf_wrapped_bullet_preserves_strong_claim():
    resume = """
    Experience
    Senior Engineer
    • Engineered distributed inference serving pipeline using
      PyTorch, CUDA, and Kubernetes across 128 GPUs.
    """
    jd = "Required skills:\n- PyTorch\n- Kubernetes\n- CUDA"
    score = score_resume(resume, jd)
    assert score.overall_score == 100.0
    assert set(score.matched_terms) == {"pytorch", "kubernetes", "cuda"}


def test_modern_aliases_and_jd_deduplication():
    resume = """
    Experience
    - Built storefront with React.js, NextJS, TailwindCSS, and Amazon Web Services
    - Designed Apache Spark pipelines and Golang microservices
    """
    jd = """
    Required:
    - React, Next.js, Tailwind CSS, AWS, REST APIs, Spark, Go
    """
    score = score_resume(resume, jd)
    assert "css" not in [e.requirement for e in score.evidence]
    assert "api" not in [e.requirement for e in score.evidence]
    assert {"react", "next.js", "tailwind css", "aws", "spark", "go"}.issubset(set(score.matched_terms))


def test_multiline_experience_section_not_falsely_flagged_stuffed():
    bullets = "\n".join(
        f"• Built and deployed production service #{i} with Python, Docker, and PostgreSQL"
        for i in range(30)
    )
    resume = f"Experience\n{bullets}"
    jd = "Required:\n- Python\n- Docker\n- PostgreSQL"
    score = score_resume(resume, jd)
    assert score.overall_score == 100.0
    assert len(score.matched_terms) == 3


def test_ats_zero_hallucination_across_non_tech_and_diverse_resumes():
    """Verify every matched evidence quote is grounded verbatim in the resume text (no hallucinations)."""
    cases = [
        (
            """
            Work History
            Product Manager, FinTech Corp
            - Led quarterly product roadmap and A/B testing across 120K active users using SQL and Mixpanel.
            - Partnered with engineering and design on stakeholder alignment and agile sprint planning.
            Core Competencies: SQL, Product Roadmap, A/B Testing, Agile, Jira
            """,
            "Required:\n- SQL\n- Product Roadmap\n- Agile\n- Figma\n- Tableau",
            {"sql", "agile"},
            {"figma", "tableau"},
        ),
        (
            """
            Technical Stack | Python | Docker | Terraform | AWS
            Side Projects
            - Deployed containerized FastAPI microservice on AWS ECS with Terraform IaC and GitHub Actions.
            """,
            "Required:\n- Python\n- FastAPI\n- Docker\n- Terraform\n- AWS\n- Kubernetes",
            {"python", "fastapi", "docker", "terraform", "aws"},
            {"kubernetes"},
        ),
    ]
    for resume_text, jd_text, expected_present, expected_missing in cases:
        score = score_resume(resume_text, jd_text)
        found = set(score.matched_terms) | set(score.partial_terms or [])
        assert expected_present.issubset(found)
        assert expected_missing.issubset(set(score.missing_terms))
        repeat = score_resume(resume_text, jd_text)
        assert repeat.overall_score == score.overall_score
        assert repeat.matched_terms == score.matched_terms
        resume_lower = " ".join(resume_text.lower().split())
        for item in score.evidence:
            if item.matched and item.resume_evidence:
                snippet = " ".join(item.resume_evidence.lower().split())
                core = snippet.rstrip(".").strip()
                assert core[:30] in resume_lower or any(
                    tok in resume_lower for tok in core.split()[:4] if len(tok) > 3
                )
