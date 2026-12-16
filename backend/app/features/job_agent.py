from __future__ import annotations

from pathlib import Path
from typing import Any

from app.agents.payload import _scalar, allowlisted
from app.agents.providers.reliable import generate_structured_with_failover
from app.api.schemas import JobFitBatch
from app.core.config import Settings
from app.core.errors import ApiError

_PROMPT_PATH = Path(__file__).resolve().parents[1] / "agents" / "prompts" / "job_fit_v1.txt"

# Purpose-specific allowlists. Job fit needs a role summary and the skills the
# candidate confirmed. Contact details, credentials, internal identifiers and
# any unknown field are never sent.
PROFILE_FIELDS = (
    "headline", "summary", "current_title", "target_role", "years_experience",
    "location", "work_mode", "languages", "education", "certifications",
    "experience", "projects",
)
PREFERENCE_FIELDS = (
    "target_roles", "target_role", "locations", "work_modes", "employment_types",
    "salary_min", "salary_currency", "salary_period", "relocation",
)
SKILL_FIELD = ("name", "skill", "label")


def _public_profile(profile: Any) -> dict[str, Any]:
    """Allowlisted profile view for the job-fit provider call."""
    return allowlisted(profile, PROFILE_FIELDS)


def _preferences(preferences: Any) -> dict[str, Any]:
    return allowlisted(preferences, PREFERENCE_FIELDS, limit=240)


def _skills(skills: Any) -> list[str]:
    result: list[str] = []
    for item in list(skills or [])[:40]:
        if isinstance(item, str):
            value = item.strip()[:80]
        elif isinstance(item, dict):
            value = next(
                (str(item[key]).strip()[:80] for key in SKILL_FIELD if isinstance(item.get(key), str) and str(item[key]).strip()),
                "",
            )
        else:
            value = ""
        if value and value not in result:
            result.append(value)
    return result


async def rank_jobs_with_agent(
    settings: Settings,
    *,
    candidate: dict[str, Any],
    jobs: list[dict[str, Any]],
) -> tuple[dict[str, Any], str]:
    """Rank a bounded job batch with the configured provider failover."""
    compact_jobs = [
        {
            "job_id": str(job.get("id") or ""),
            "title": str(job.get("title") or "")[:240],
            "company": str(job.get("company") or "")[:160],
            "location": str(job.get("location") or "")[:160],
            "work_mode": job.get("work_mode"),
            "requirements": [str(item)[:120] for item in (job.get("requirements") or [])][:12],
            "description": str(job.get("description") or "")[:1_400],
        }
        for job in jobs[:24]
        if str(job.get("id") or "").strip()
    ]
    compact_candidate = {
        "profile": _public_profile(candidate.get("profile")),
        "preferences": _preferences(candidate.get("preferences")),
        "skills": _skills(candidate.get("skills")),
        "confirmed_evidence": _scalar(str(candidate.get("confirmed_evidence") or "")) or "",
    }
    if settings is not None and not getattr(settings, "ai_job_matching_enabled", False):
        raise ApiError(
            503,
            "ai_feature_disabled",
            "AI job matching is currently disabled. Evidence-based keyword matching remains available.",
        )
    result, provider = await generate_structured_with_failover(
        settings,
        system_prompt=_PROMPT_PATH.read_text(encoding="utf-8"),
        user_payload={"candidate": compact_candidate, "jobs": compact_jobs},
        schema_model=JobFitBatch,
        temperature=0.1,
        attempts_per_provider=1,
        allow_repair=False,
        timeout_seconds=30.0,
    )
    valid_ids = {row["job_id"] for row in compact_jobs}
    evaluations = [
        item.model_dump()
        for item in JobFitBatch.model_validate(result).evaluations
        if item.job_id in valid_ids
    ]
    return {"evaluations": evaluations}, provider
