from __future__ import annotations

import json
from unittest.mock import patch

import httpx
import pytest

from app.agents.providers.groq_client import GroqClient
from app.api.schemas import ProviderSuggestion
from app.core.config import get_settings
from app.core.errors import ApiError
from app.features.ats.agents.improvement_brief import evaluate_ats_domain_gate, generate_ats_improvement_brief
from app.features.ats.deterministic import score_resume
from app.features.resume_management.evidence import ResumeBlock, source_hash
from app.features.resume_management.validation import validate_suggestion


def _blocks() -> dict[str, ResumeBlock]:
    b1 = "Horizon Analytics · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka and Redis."
    b2 = "Vanguard Cloud Systems · Senior Software Engineer (2022): Led migration to microservices on Kubernetes."
    b3 = "Skills: Python, Go, PostgreSQL. Have not used Playwright in production. Currently learning Rust."
    b4 = "Experienced distributed systems engineer with 6+ years designing high-throughput services."
    return {
        "exp_1": ResumeBlock(block_id="exp_1", section_key="experience", text=b1, source_hash=source_hash(b1)),
        "exp_2": ResumeBlock(block_id="exp_2", section_key="experience", text=b2, source_hash=source_hash(b2)),
        "skills_1": ResumeBlock(block_id="skills_1", section_key="skills", text=b3, source_hash=source_hash(b3)),
        "sum_1": ResumeBlock(block_id="sum_1", section_key="summary", text=b4, source_hash=source_hash(b4)),
    }


def test_stage2_validator_blocks_all_adversarial_overstatements_and_allows_genuine() -> None:
    blocks = _blocks()

    # 1. Position-0 unsupported employer -> blocked
    s_pos0 = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Google · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka and Redis.",
        reason="Position 0 employer",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    res_pos0 = validate_suggestion(s_pos0, blocks, {"experience"})
    assert res_pos0.status == "blocked"
    assert "unsupported_entity_or_skill" in res_pos0.issues

    # 2. Negated technical experience presented affirmatively -> blocked
    s_neg = ProviderSuggestion(
        section_key="skills",
        source_block_id="skills_1",
        source_text=blocks["skills_1"].text,
        proposed_text="Skills: Python, Go, PostgreSQL, Playwright.",
        reason="Claim negated skill",
        suggestion_type="rewrite",
        evidence_references=["skills_1"],
    )
    res_neg = validate_suggestion(s_neg, blocks, {"skills"})
    assert res_neg.status == "blocked"
    assert "negated_skill_overstatement" in res_neg.issues

    # 3. Planned/learning skill presented affirmatively -> blocked
    s_plan = ProviderSuggestion(
        section_key="skills",
        source_block_id="skills_1",
        source_text=blocks["skills_1"].text,
        proposed_text="Skills: Python, Go, PostgreSQL, Rust.",
        reason="Claim planned skill",
        suggestion_type="rewrite",
        evidence_references=["skills_1"],
    )
    res_plan = validate_suggestion(s_plan, blocks, {"skills"})
    assert res_plan.status == "blocked"
    assert "planned_skill_overstatement" in res_plan.issues

    # 4. Cross-employer attribution (pulling Kubernetes from exp_2 into exp_1) -> blocked
    s_cross = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Horizon Analytics · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka, Redis, and Kubernetes.",
        reason="Cross employer",
        suggestion_type="rewrite",
        evidence_references=["exp_1", "exp_2"],
    )
    res_cross = validate_suggestion(s_cross, blocks, {"experience"})
    assert res_cross.status == "blocked"
    assert "cross_employer_attribution" in res_cross.issues

    # 5. Consulting/advisory overstated as hands-on implementation -> blocked
    s_adv = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Horizon Analytics · Contract Backend Developer (2022): Architected and built event-driven architectures with Apache Kafka and Redis.",
        reason="Inflate advisory",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    res_adv = validate_suggestion(s_adv, blocks, {"experience"})
    assert res_adv.status == "blocked"
    assert "advisory_overstatement" in res_adv.issues

    # 6. Summary blending 6+ years with advisory Redis without advisory qualifier -> blocked
    s_blend = ProviderSuggestion(
        section_key="summary",
        source_block_id="sum_1",
        source_text=blocks["sum_1"].text,
        proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput services with Redis.",
        reason="Blend duration",
        suggestion_type="rewrite",
        evidence_references=["sum_1", "exp_1"],
    )
    res_blend = validate_suggestion(s_blend, blocks, {"summary"})
    assert res_blend.status == "blocked"
    assert "advisory_duration_blending" in res_blend.issues

    # 7. Genuine supported rewrite -> passed
    s_ok = ProviderSuggestion(
        section_key="summary",
        source_block_id="sum_1",
        source_text=blocks["sum_1"].text,
        proposed_text="Experienced distributed systems engineer with 6+ years designing high-throughput services in Python and Go.",
        reason="Grounded rewrite",
        suggestion_type="rewrite",
        evidence_references=["sum_1", "skills_1"],
    )
    res_ok = validate_suggestion(s_ok, blocks, {"summary"})
    assert res_ok.status == "passed"


@pytest.mark.anyio
async def test_stage2_ats_domain_gate_and_brief_stay_disabled_and_score_invariant() -> None:
    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_stage2_test_key_12345678",
            "groq_base_url": "https://api.groq.com/openai/v1",
            "groq_model": "openai/gpt-oss-120b",
            "ai_document_section_extract_enabled": True,
            "ai_profile_autofill_enabled": True,
            "ai_ats_improvement_brief_enabled": False,
            "ai_resume_improvement_enabled": False,
        }
    )
    gate = await evaluate_ats_domain_gate(
        settings,
        resume_text="Devon Vance devon@example.com +1-555-0100 Python FastAPI",
        job_description="Senior Backend Engineer Python FastAPI PostgreSQL",
    )
    assert gate["status"] == "disabled"
    brief = await generate_ats_improvement_brief(
        settings,
        overall_score=75.0,
        missing_terms=["Terraform"],
        matched_count=3,
        total_terms=4,
    )
    assert brief["status"] == "disabled"

    # Deterministic ATS scoring remains invariant
    res_txt = "Senior Backend Engineer\nSkills: Python, FastAPI, PostgreSQL, Docker\nBuilt REST APIs."
    jd_txt = "Required: Python, FastAPI, PostgreSQL, Docker. Preferred: Terraform."
    s1 = score_resume(res_txt, jd_txt)
    s2 = score_resume(res_txt, jd_txt)
    assert s1.overall_score == s2.overall_score


@pytest.mark.anyio
async def test_groq_client_handles_malformed_json_and_429_through_daily_guard(tmp_path) -> None:
    from app.agents.providers.rate_limit import DailyUsageGuard
    from app.features.ats.agents.improvement_brief import AtsImprovementBriefResult

    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_stage2_test_key_12345678",
            "groq_base_url": "https://api.groq.com/openai/v1",
            "groq_model": "openai/gpt-oss-120b",
            "llm_allow_repair": False,
        }
    )

    async def handler_429(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "rate limit"}})

    guard = DailyUsageGuard(state_path=tmp_path / "g.json")
    with patch("app.agents.providers.groq_client.get_daily_usage_guard", return_value=guard):
        client = GroqClient(settings, transport=httpx.MockTransport(handler_429))
        with pytest.raises(ApiError) as exc:
            await client.generate_structured(
                system_prompt="Return JSON",
                user_payload={"text": "test"},
                schema_model=AtsImprovementBriefResult,
                max_retries=0,
            )
        assert exc.value.status_code == 429

    async def handler_bad_json(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": "NOT JSON"}}], "usage": {"total_tokens": 50}})

    with patch("app.agents.providers.groq_client.get_daily_usage_guard", return_value=guard):
        client2 = GroqClient(settings, transport=httpx.MockTransport(handler_bad_json))
        with pytest.raises(ApiError) as exc2:
            await client2.generate_structured(
                system_prompt="Return JSON",
                user_payload={"text": "test"},
                schema_model=AtsImprovementBriefResult,
                max_retries=0,
                allow_repair=False,
            )
        assert exc2.value.code == "invalid_groq_response"
