
from __future__ import annotations

from collections.abc import Iterable
from typing import Any
from uuid import UUID


from app.core.errors import ApiError
from app.database.repository import owned_row
from app.features.document_parsing.service import extract_skill_candidates, skill_source_text
from app.features.interview.question_bank import has_questions, normalize_skill, questions_for

_GENERIC_TERMS = {"experience", "required", "preferred", "knowledge", "team", "work", "skills", "years"}


def _unique(values: Iterable[object], limit: int = 24) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for raw in values:
        value = str(raw or "").strip()[:160]
        key = normalize_skill(value)
        if value and key and key not in seen and key not in _GENERIC_TERMS:
            seen.add(key)
            result.append(value)
        if len(result) >= limit:
            break
    return result
def _strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [part.strip() for part in value.replace("\n", ",").replace(";", ",").split(",") if part.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return []
def _section_values(structured: object, names: tuple[str, ...]) -> list[str]:
    if not isinstance(structured, dict):
        return []
    sources = [structured, structured.get("sections")]
    values: list[str] = []
    for source in sources:
        if not isinstance(source, dict):
            continue
        for key, value in source.items():
            if any(name in str(key).casefold() for name in names):
                values.extend(_strings(value))
    return values
def _candidate_skills(resume: dict[str, Any], profile_skills: list[dict[str, Any]]) -> list[str]:
    explicit = [row.get("name") or row.get("normalized_name") for row in profile_skills]
    structured = _section_values(resume.get("structured_content"), ("skill", "technolog", "tool"))
    sections = (resume.get("structured_content") or {}).get("sections") if isinstance(resume.get("structured_content"), dict) else {}
    if not isinstance(sections, dict):
        sections = {}
    skill_blob, from_skills_section = skill_source_text(
        plain_text=str(resume.get("plain_text") or ""),
        sections=sections,
    )
    plain = extract_skill_candidates(
        skill_blob,
        limit=40,
        allow_bare_short_lines=from_skills_section or bool(structured),
    )
    return _unique([*explicit, *structured, *plain])
def _job_terms(job: dict[str, Any]) -> list[str]:
    structured = _section_values(job.get("structured_content"), ("requirement", "qualification", "skill", "technolog", "tool"))
    # Prefer list/label-style extraction â€” never bare short-line sweeps of the whole JD.
    plain = extract_skill_candidates(str(job.get("raw_text") or ""), limit=40, allow_bare_short_lines=False)
    return _unique([*structured, *plain])
def _question(question: str, skill: str | None, difficulty: str | None, source: str) -> dict[str, Any]:
    return {
        "question": question.strip()[:800],
        "skill": skill[:160] if skill else None,
        "difficulty": difficulty if difficulty in {"easy", "medium", "hard"} else "medium",
        "source": source,
    }
def _bank_questions(skills: list[str], per_skill: int = 1) -> list[dict[str, Any]]:
    return [
        _question(text, skill, difficulty, "question_bank")
        for skill in skills
        for text, difficulty in questions_for(skill, per_skill)
    ]
def _project_questions(projects: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: list[dict[str, Any]] = []
    seen: set[str] = set()
    for project in projects:
        name = str(project.get("title") or project.get("name") or "").strip()[:240]
        if not name or name.casefold() in seen:
            continue
        seen.add(name.casefold())
        description = str(project.get("description") or "").strip()[:260]
        questions = [
            _question(f"Walk through the architecture of {name} and your responsibilities.", None, "medium", "candidate_context"),
            _question(f"What was the most difficult technical decision in {name}, and how did you evaluate it?", None, "medium", "candidate_context"),
            _question(f"What would you improve next in {name}?", None, "medium", "candidate_context"),
        ]
        if description:
            questions.append(_question(f"How does this project detail affect your design choices: {description}", None, "medium", "candidate_context"))
        groups.append({"project_name": name, "questions": questions})
    return groups[:8]
async def generate_interview_preparation(
    client: Any,
    user: Any,
    *,
    resume_version_id: UUID,
    job_description_id: UUID,
) -> dict[str, Any]:
    user_id = str(user.id)
    resume_rows = client.table("resume_versions").select("*").eq("id", str(resume_version_id)).eq("user_id", user_id).limit(1).execute().data or []
    job_rows = client.table("job_descriptions").select("*").eq("id", str(job_description_id)).eq("user_id", user_id).limit(1).execute().data or []
    if not resume_rows or not job_rows:
        raise ApiError(404, "preparation_source_not_found", "The selected preparation source was not found.")
    resume, job = resume_rows[0], job_rows[0]
    parent = owned_row(client, "resumes", resume["resume_id"], user)
    if (parent.get("deleted_at") or job.get("deleted_at")
        or resume.get("extraction_status") != "confirmed" or job.get("extraction_status") != "confirmed"):
        raise ApiError(409, "confirmed_sources_required", "Confirm both the resume and job description before preparing for an interview.")
    skills_rows = client.table("candidate_skills").select("name").eq("user_id", user_id).execute().data or []
    project_rows = client.table("candidate_projects").select("name,description").eq("user_id", user_id).order("created_at").execute().data or []
    candidate_skills = _candidate_skills(resume, skills_rows)
    job_skills = _job_terms(job)
    # Avoid order_by(created_at): Some rows may drop docs missing that field.
    analyses = (
        client.table("ats_analyses")
        .select("id,overall_score,created_at,completed_at,started_at")
        .eq("user_id", user_id)
        .eq("resume_version_id", str(resume_version_id))
        .eq("job_description_id", str(job_description_id))
        .eq("status", "completed")
        .execute()
        .data
        or []
    )
    from app.database.repository import sort_rows_by_recency

    analyses = sort_rows_by_recency(analyses, desc=True, preferred="completed_at")[:1]
    analysis = analyses[0] if analyses else None
    matched: list[str] = []
    missing: list[str] = []
    if analysis:
        evidence = client.table("ats_evidence").select("finding,match_status").eq("user_id", user_id).eq("analysis_id", str(analysis["id"])).execute().data or []
        matched = _unique((row.get("finding") or row.get("requirement_text")) for row in evidence if row.get("match_status") in {"strong_match", "partial_match"})
        missing = _unique((row.get("finding") or row.get("requirement_text")) for row in evidence if row.get("match_status") == "not_found")
    if not matched and not missing:
        candidate_keys = {normalize_skill(skill) for skill in candidate_skills}
        matched = [skill for skill in job_skills if normalize_skill(skill) in candidate_keys]
        missing = [skill for skill in job_skills if normalize_skill(skill) not in candidate_keys]
    role = str(job.get("role_title") or job.get("title") or "the target role").strip()[:200]

    technical = _bank_questions(matched, per_skill=2)[:16]
    missing_questions = _bank_questions(missing, per_skill=2)[:16]
    resume_qs = _bank_questions(candidate_skills, per_skill=1)[:12]
    coding_skill = next((skill for skill in [*matched, *job_skills] if has_questions(skill)), None)
    coding = []
    if coding_skill:
        coding = [
            _question(f"Write a small {coding_skill} solution, then explain edge cases and complexity.", coding_skill, "easy", "candidate_context"),
            _question(f"Design a testable {coding_skill} exercise for {role} and explain the test cases first.", coding_skill, "medium", "candidate_context"),
        ]
    hr_questions = [
        _question(f"Tell me about yourself and connect only your documented experience to {role}.", None, "easy", "candidate_context"),
        _question(f"Why are you interested in {role}?", None, "easy", "candidate_context"),
        _question("Describe a team conflict and how you resolved it, using a real example.", None, "medium", "candidate_context"),
    ]

    coverage = len(matched) / max(1, len(matched) + len(missing)) * 100
    ats_score = float(analysis.get("overall_score") or 0) if analysis else 0.0
    readiness_score = round((ats_score * 0.6) + (coverage * 0.4), 1) if analysis else round(coverage, 1)
    return {
        "resume_version_id": str(resume_version_id),
        "job_description_id": str(job_description_id),
        "target_role": role,
        "resume_questions": resume_qs[:12],
        "project_questions": _project_questions(project_rows),
        "technical_questions": technical,
        "jd_questions": _bank_questions(_unique([*matched, *job_skills]), per_skill=1)[:16],
        "missing_skill_questions": missing_questions[:20],
        "coding_questions": coding,
        "hr_questions": hr_questions,
        "study_topics": [
            {"topic": skill, "priority": "high" if index < 3 else "medium" if index < 7 else "low", "reason": "This requirement was not found in the selected confirmed resume evidence."}
            for index, skill in enumerate(missing[:12])
        ],
        "interview_readiness": {
            "score": readiness_score,
            "ats_score": ats_score,
            "matched_skills": matched,
            "missing_skills": missing,
            "summary": f"Preparation uses {len(matched)} matched and {len(missing)} not-found requirements from the selected evidence.",
            "source_analysis_id": str(analysis["id"]) if analysis else None,
        },
    }

