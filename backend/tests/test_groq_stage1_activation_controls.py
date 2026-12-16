from __future__ import annotations

import json
from unittest.mock import patch

import httpx
import pytest

from app.agents.registry import agents_status
from app.api.schemas import ProviderSuggestion
from app.core.config import get_settings
from app.core.errors import ApiError
from app.features.ats.agents.improvement_brief import generate_ats_improvement_brief
from app.features.document_parsing.parsing.llm_sections import extract_sections_enriched
from app.features.interview.agent.question_generator import generate_interview_questions
from app.features.interview.transcribe import groq_stt_configured
from app.features.interview.tts import groq_tts_configured
from app.features.job_agent import rank_jobs_with_agent
from app.features.learning.agents.crew.tools import tool_plan_youtube_lessons
from app.features.profile.autofill.schema import ResumeAutofillExtraction
from app.features.profile.autofill.verifier import verify_and_sanitize
from app.features.resume_management.evidence import ResumeBlock
from app.features.resume_management.improvements import capabilities as improvement_capabilities
from app.features.resume_management.validation import validate_suggestion


def _stage1_groq_settings():
    return get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_stage1_test_key_12345678",
            "groq_base_url": "https://api.groq.com/openai/v1",
            "groq_model": "openai/gpt-oss-120b",
            "nvidia_api_key": "",
            "youtube_api_key": "",
            "fish_audio_api_key": "",
            # Stage 1 approved candidates ONLY:
            "ai_document_section_extract_enabled": True,
            "ai_profile_autofill_enabled": True,
            # Held features MUST remain False:
            "ai_ats_improvement_brief_enabled": False,
            "ai_resume_improvement_enabled": False,
            "ai_interview_enabled": False,
            "ai_learning_planner_enabled": False,
            "ai_job_matching_enabled": False,
            "ai_voice_tts_enabled": False,
            "ai_voice_stt_enabled": False,
            "ats_confirmed_sources_enabled": False,
            "interview_personalization_enabled": False,
            "interview_assessment_enabled": False,
            "freehire_enabled": False,
        }
    )


@pytest.mark.anyio
async def test_capability_isolation_held_features_stay_disabled_with_groq_key() -> None:
    settings = _stage1_groq_settings()

    # Registry & capability endpoints reflect actual backend state
    status = agents_status(settings)
    by_id = {a["id"]: a for a in status["agents"]}
    assert by_id["document_section_extract"]["configured"] is True
    assert by_id["profile_fill"]["configured"] is True
    for held_id in (
        "resume_improvement",
        "resume_improvement_crew",
        "interview_questions",
        "interview_evaluation",
        "ats_improvement_brief",
        "learning_youtube_crew",
        "job_matching",
    ):
        assert by_id[held_id]["configured"] is False, f"{held_id} must remain disabled"

    imp_caps = improvement_capabilities(settings)
    assert imp_caps["improvement_available"] is False
    assert imp_caps["groq_configured"] is False
    assert imp_caps["ai_feature_enabled"] is False

    # Voice services must not silently activate from GROQ_API_KEY
    assert groq_tts_configured(settings) is False
    assert groq_stt_configured(settings) is False

    # Held features never dispatch LLM calls
    brief = await generate_ats_improvement_brief(
        settings,
        overall_score=72.0,
        missing_terms=["Terraform"],
        matched_count=3,
        total_terms=4,
    )
    assert brief["status"] == "disabled"

    with pytest.raises(ApiError) as iv_exc:
        await generate_interview_questions(settings, mode="technical", count=3)
    assert iv_exc.value.code == "ai_feature_disabled"

    lp = await tool_plan_youtube_lessons(settings, {"allowed_gaps": ["Docker"], "role_title": "Backend"})
    assert lp["provider"] == "deterministic_ats_gaps"

    with pytest.raises(ApiError) as job_exc:
        await rank_jobs_with_agent(
            settings,
            candidate={"profile": {}, "preferences": {}, "skills": []},
            jobs=[{"id": "j1", "title": "Engineer"}],
        )
    assert job_exc.value.code == "ai_feature_disabled"


@pytest.mark.anyio
async def test_stage1_document_section_extract_pipeline_and_fallback() -> None:
    settings = _stage1_groq_settings()
    sample_resume = "Devon Vance\nExperience\nBuilt FastAPI APIs\nSkills\nPython, PostgreSQL"

    # 1. Valid LLM line-number assignment preserves exact source text
    async def mock_llm(*args, **kwargs):
        from app.features.document_parsing.parsing.llm_sections import LlmDocumentSections, LlmSectionAssignment

        return LlmDocumentSections(
            sections=[
                LlmSectionAssignment(heading="Experience", kind="experience", line_numbers=[3]),
                LlmSectionAssignment(heading="Skills", kind="skills", line_numbers=[5]),
            ],
            unclassified_line_numbers=[1],
        )

    with patch("app.features.document_parsing.parsing.llm_sections._llm_segregate", side_effect=mock_llm):
        res = await extract_sections_enriched(sample_resume, settings=settings)
    assert "Built FastAPI APIs" in res["sections"]["experience"]
    assert "Python" in res["sections"]["skills"] and "PostgreSQL" in res["sections"]["skills"]

    # 2. Provider failure falls back cleanly to deterministic structural parser
    with patch("app.features.document_parsing.parsing.llm_sections._llm_segregate", side_effect=RuntimeError("boom")):
        fallback = await extract_sections_enriched(sample_resume, settings=settings)
    assert fallback["sections"]


def test_stage1_profile_autofill_verifier_never_invents_claims() -> None:
    from app.features.profile.autofill.schema import EvidenceSpan

    source = "Devon Vance\nStaff Backend Engineer\nSkills: Python, FastAPI, PostgreSQL."
    extraction = ResumeAutofillExtraction(
        full_name=EvidenceSpan(value="Devon Vance", evidence="Devon Vance"),
        headline=EvidenceSpan(value="Staff Backend Engineer", evidence="Staff Backend Engineer"),
        skills=["Python", "Kubernetes"],  # Kubernetes not in source
    )
    sanitized = verify_and_sanitize(extraction, source)
    assert "Python" in sanitized.extraction.skills
    assert "Kubernetes" not in sanitized.extraction.skills


def test_resume_improvement_evidence_filter_blocks_hallucinations() -> None:
    from app.features.resume_management.evidence import source_hash

    text = "Horizon Analytics · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka and Redis."
    blocks = {
        "exp_1": ResumeBlock(
            block_id="exp_1",
            section_key="experience",
            text=text,
            source_hash=source_hash(text),
        )
    }
    requested = {"experience"}

    # 1. Truly absent skill -> blocked
    s_absent = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Horizon Analytics · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka, Redis, and Terraform.",
        reason="Add Terraform",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    assert validate_suggestion(s_absent, blocks, requested).status == "blocked"

    # 2. Invented numerical metric -> blocked
    s_metric = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Horizon Analytics · Contract Backend Developer (2022): Advised on event-driven architectures with Apache Kafka and Redis, cutting latency by 45%.",
        reason="Add metric",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    assert validate_suggestion(s_metric, blocks, requested).status == "blocked"

    # 3. Unsupported duration -> blocked
    s_duration = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Horizon Analytics · Contract Backend Developer (2018-2022): Advised on event-driven architectures with Apache Kafka and Redis.",
        reason="Expand duration",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    assert validate_suggestion(s_duration, blocks, requested).status == "blocked"

    # 4. Incorrect employment attribution (mid-sentence) -> blocked
    s_employer = ProviderSuggestion(
        section_key="experience",
        source_block_id="exp_1",
        source_text=blocks["exp_1"].text,
        proposed_text="Contract Backend Developer at Google (2022): Advised on event-driven architectures with Apache Kafka and Redis.",
        reason="Wrong employer",
        suggestion_type="rewrite",
        evidence_references=["exp_1"],
    )
    assert validate_suggestion(s_employer, blocks, requested).status == "blocked"
