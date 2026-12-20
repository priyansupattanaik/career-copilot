
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.agents.providers.reliable import generate_structured_with_failover
from app.core.config import Settings
from app.core.errors import ApiError
from app.features.interview.agent.safeguards import (
    deduplicate_and_bound_questions,
    deterministic_interview_questions,
    sanitize_untrusted_interview_text,
)

logger = logging.getLogger(__name__)
_PROMPT_PATH = Path(__file__).resolve().parents[3] / "agents" / "prompts" / "interview_questions_v1.txt"
class InterviewQuestionItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    question: str = Field(min_length=8, max_length=800)
    question_type: str | None = Field(default=None, max_length=80)
class InterviewQuestionsResult(BaseModel):
    model_config = ConfigDict(extra="ignore")
    questions: list[InterviewQuestionItem] = Field(min_length=1, max_length=20)
async def generate_interview_questions(
    settings: Settings,
    *,
    mode: str,
    count: int,
    target_role: str | None = None,
    target_company: str | None = None,
    difficulty: str | None = None,
    topic: str | None = None,
    job_description_text: str | None = None,
    resume_text: str | None = None,
    candidate_skills: list[str] | None = None,
) -> dict[str, Any]:
    if not getattr(settings, "ai_interview_enabled", False):
        raise ApiError(
            503,
            "ai_feature_disabled",
            "AI interview question generation is currently disabled.",
        )
    count = max(1, min(int(count or 3), 20))
    mode = (mode or "mixed").strip().lower()
    jd_text = sanitize_untrusted_interview_text(job_description_text, max_chars=12_000)
    res_text = sanitize_untrusted_interview_text(resume_text, max_chars=8_000)
    skills = [
        cleaned
        for s in (candidate_skills or [])
        if (cleaned := sanitize_untrusted_interview_text(str(s), max_chars=80))
    ][:20] or None
    prompt = _PROMPT_PATH.read_text(encoding="utf-8")
    try:
        result, provider = await generate_structured_with_failover(
            settings,
            system_prompt=prompt,
            user_payload={
                "mode": mode,
                "question_count": count,
                "target_role": target_role,
                "target_company": target_company,
                "difficulty": difficulty,
                "topic": topic,
                # Only user-pasted JD text — never invent requirements.
                "job_description_text": jd_text,
                "resume_summary": res_text,
                "candidate_skills": skills,
            },
            schema_model=InterviewQuestionsResult,
            timeout_seconds=22.0,
        )
        result = InterviewQuestionsResult.model_validate(result)
        questions = deduplicate_and_bound_questions(
            [{"question": item.question, "question_type": item.question_type} for item in result.questions],
            count=count,
            fallback_mode=mode,
        )
    except Exception as exc:
        logger.warning("interview_questions_fallback reason=%s", type(exc).__name__)
        questions = deterministic_interview_questions(
            mode=mode,
            count=count,
            target_role=target_role,
            difficulty=difficulty,
            topic=topic,
        )
        return {
            "questions": questions,
            "provider": "deterministic_fallback",
            "model": None,
            "agent": "interview_questions",
            "fallback": True,
        }
    if not questions:
        questions = deterministic_interview_questions(
            mode=mode,
            count=count,
            target_role=target_role,
            difficulty=difficulty,
            topic=topic,
        )
        return {
            "questions": questions,
            "provider": "deterministic_fallback",
            "model": None,
            "agent": "interview_questions",
            "fallback": True,
        }
    return {
        "questions": questions,
        "provider": provider,
        "model": getattr(settings, f"{provider}_model", None),
        "agent": "interview_questions",
        "fallback": False,
    }
