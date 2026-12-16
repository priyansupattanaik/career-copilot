from __future__ import annotations

from pathlib import Path
from typing import Any

from app.agents.payload import _scalar, allowlisted
from app.agents.providers.reliable import generate_structured_with_failover
from app.api.schemas import JobFitBatch
from app.core.config import Settings
from app.core.errors import ApiError
from app.features.career_matching import score_job
from app.features.interview.agent.safeguards import sanitize_untrusted_interview_text
from app.features.job_listing import eligibility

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
            "requirements": [
                sanitize_untrusted_interview_text(str(item), max_chars=120) or ""
                for item in (job.get("requirements") or [])
            ][:12],
            "description": sanitize_untrusted_interview_text(str(job.get("description") or ""), max_chars=1_400) or "",
        }
        for job in jobs[:24]
        if str(job.get("id") or "").strip()
    ]
    skill_set = {s.casefold() for s in _skills(candidate.get("skills"))}
    evidence_text = _scalar(str(candidate.get("confirmed_evidence") or "")) or ""
    det_by_id: dict[str, dict[str, Any]] = {}
    for job in jobs[:24]:
        jid = str(job.get("id") or "").strip()
        if jid:
            scored = score_job(job, skill_set, evidence_text)
            elig = eligibility(job)
            det_by_id[jid] = {
                "deterministic_match_score": scored["match_score"],
                "eligibility_status": "confirmed" if elig.get("status") == "eligible" else "unknown",
            }
    compact_candidate = {
        "profile": _public_profile(candidate.get("profile")),
        "preferences": _preferences(candidate.get("preferences")),
        "skills": _skills(candidate.get("skills")),
        "confirmed_evidence": evidence_text,
    }
    if settings is not None and not getattr(settings, "ai_job_matching_enabled", False):
        raise ApiError(
            503,
            "ai_feature_disabled",
            "AI job matching is currently disabled. Evidence-based keyword matching remains available.",
        )
    try:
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
        evaluations = []
        for item in JobFitBatch.model_validate(result).evaluations:
            if item.job_id not in valid_ids:
                continue
            d = item.model_dump()
            meta = det_by_id.get(item.job_id, {})
            d["deterministic_match_score"] = meta.get("deterministic_match_score", d.get("score"))
            d["eligibility_status"] = meta.get("eligibility_status", "unknown")
            evaluations.append(d)
        return {"evaluations": evaluations}, provider
    except Exception as exc:
        err_kind = type(exc).__name__
        fallback_evals = [
            {
                "job_id": jid,
                "score": meta["deterministic_match_score"],
                "deterministic_match_score": meta["deterministic_match_score"],
                "eligibility_status": meta["eligibility_status"],
                "strengths": [],
                "gaps": [],
                "rationale": f"Deterministic keyword match fallback ({err_kind}).",
            }
            for jid, meta in det_by_id.items()
        ]
        return {"evaluations": fallback_evals}, "deterministic_fallback"
