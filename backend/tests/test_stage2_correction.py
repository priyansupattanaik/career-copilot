from __future__ import annotations

from app.features.ats.agents.improvement_brief import AtsImprovementBriefResult, _brief_from_llm
from app.features.resume_management.evidence import ResumeBlock, source_hash
from app.features.resume_management.validation import validate_suggestion
from app.api.schemas import ProviderSuggestion


def test_ats_brief_rejects_actual_failed_fresher_canary_recommendations() -> None:
    """Reproduces the exact fresher canary output that recommended adding missing skills."""
    llm_result = AtsImprovementBriefResult(
        overall_inference=(
            "The deterministic score of 55 reflects solid evidence for Python, FastAPI, PostgreSQL, and Docker, "
            "while Kubernetes, Terraform, and Redis are missing."
        ),
        focus_areas=["kubernetes", "terraform", "redis"],
        priority_actions=[
            "Add Kubernetes to the Skills section to address the missing preferred term",
            "Add Terraform to the Skills section to address the missing preferred term",
            "Add Redis to the Skills section to address the missing preferred term",
        ],
        section_guidance=[
            "In the Skills section, list each newly added technology (Kubernetes, Terraform, Redis) with a brief proficiency indicator",
        ],
        do_not_claim=[
            "Do not claim the candidate already possesses Kubernetes, Terraform, or Redis experience",
        ],
    )
    out = _brief_from_llm(
        llm_result,
        overall_score=55.0,
        missing=["kubernetes", "terraform", "redis"],
        matched_count=4,
        total_terms=7,
        role_title="Senior Backend Engineer",
        missing_items=[
            {"term": "kubernetes", "priority": "preferred"},
            {"term": "terraform", "priority": "preferred"},
            {"term": "redis", "priority": "preferred"},
        ],
        evidence_items=[
            {"term": "kubernetes", "match_status": "missing"},
            {"term": "terraform", "match_status": "missing"},
            {"term": "redis", "match_status": "missing"},
            {"term": "postgresql", "match_status": "partial"},
            {"term": "docker", "match_status": "partial"},
            {"term": "fastapi", "match_status": "matched"},
            {"term": "python", "match_status": "matched"},
        ],
        provider="groq",
        model="openai/gpt-oss-120b",
        focus_limit=12,
        generation_id="canary-fresher",
    )
    assert out["rejected_unsafe_recommendations"] == 4
    assert out["fallback"] is True
    assert out["report_status"] == "generated_with_safe_fallback"
    blob = " ".join(out["priority_actions"] + out["section_guidance"]).casefold()
    assert "add kubernetes to the skills" not in blob
    assert "learn kubernetes" in blob
    assert "do not add terraform" in blob


def test_ats_brief_rejects_actual_failed_experienced_canary_recommendations() -> None:
    """Reproduces the exact experienced canary output that recommended adding Terraform project experience."""
    llm_result = AtsImprovementBriefResult(
        overall_inference=(
            "The ATS assigned a score of 68. Strong evidence matches Python, FastAPI, PostgreSQL, Docker, Kubernetes, and Redis. "
            "Terraform is missing."
        ),
        focus_areas=["terraform"],
        priority_actions=[
            "Add concrete Terraform experience to the resume, ideally in the Skills section as suggested",
            "Provide at least one bullet describing an infrastructure-as-code project that used Terraform, including scope or impact",
        ],
        section_guidance=[
            'In the Skills section, list "Terraform" alongside Docker, Kubernetes, etc., as the missing preferred term',
            "Add a brief project or responsibility line in Experience that references Terraform-based IaC work",
        ],
        do_not_claim=["Do not claim the candidate already has Terraform experience"],
    )
    out = _brief_from_llm(
        llm_result,
        overall_score=68.0,
        missing=["terraform"],
        matched_count=6,
        total_terms=7,
        role_title="Senior Backend Engineer",
        missing_items=[{"term": "terraform", "priority": "preferred"}],
        evidence_items=[
            {"term": "terraform", "match_status": "missing"},
            {"term": "redis", "match_status": "partial"},
            {"term": "python", "match_status": "matched"},
        ],
        provider="groq",
        model="openai/gpt-oss-120b",
        focus_limit=12,
        generation_id="canary-exp",
    )
    assert out["rejected_unsafe_recommendations"] == 4
    assert out["fallback"] is True
    blob = " ".join(out["priority_actions"] + out["section_guidance"]).casefold()
    assert "add concrete terraform" not in blob
    assert "learn terraform" in blob
    assert "clarify concrete hands-on context for redis" in blob


def test_meaningful_resume_improvement_passes_validation_and_preserves_facts() -> None:
    text = "Experienced distributed systems engineer with 6+ years designing high-throughput services."
    skills = "Skills: Python, Go, FastAPI, PostgreSQL, Kubernetes, Docker, Redis."
    blocks = {
        "sum_1": ResumeBlock(block_id="sum_1", section_key="summary", text=text, source_hash=source_hash(text)),
        "sk_1": ResumeBlock(block_id="sk_1", section_key="skills", text=skills, source_hash=source_hash(skills)),
    }
    meaningful = ProviderSuggestion(
        section_key="summary",
        source_block_id="sum_1",
        source_text=text,
        proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput Python, Go, and Kubernetes services.",
        reason="Highlights verified Python, Go, and Kubernetes experience from the skills section.",
        suggestion_type="rewrite",
        evidence_references=["sum_1", "sk_1"],
    )
    res = validate_suggestion(meaningful, blocks, {"summary"})
    assert res.status == "passed"
