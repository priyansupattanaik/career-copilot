"""Deterministic 12-stage curriculum planner for Learning Path Phase 3 (Intelligent Learning)."""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from app.core.errors import ApiError
from app.features.learning.curriculum_templates import (
    CURRICULUM_VERSION,
    ROLE_TEMPLATES,
    practice_for_skill,
    self_check_for_skill,
)
from app.features.learning.prerequisite_graph import (
    MAX_GRAPH_TOPICS,
    resolve_foundation_closure,
)
from app.features.learning.resource_catalog import (
    RESOURCE_CATALOG_VERSION,
    resources_for_skill,
)
from app.features.learning.taxonomy import (
    SKILLS,
    TAXONOMY_VERSION,
    resolve_skill,
)

PLANNER_VERSION = "lp-planner-v2"
PROGRESS_CONTRACT_VERSION = "v3"
SUPPORTED_LEVELS = {"beginner", "intermediate", "experienced"}

_NON_LEARNING_CONSTRAINT_RE = re.compile(
    r"\b(visa|sponsorship|work\s+authorization|authorized\s+to\s+work|eligible\s+to\s+work|"
    r"citizenship|citizen|permanent\s+resident|green\s+card|security\s+clearance|clearance|"
    r"relocation|willing\s+to\s+relocate|full[\s-]?time|part[\s-]?time|contract\s+role|"
    r"salary|compensation|hourly\s+rate|401\(?k\)?|benefits?|health\s+insurance|pto|"
    r"onsite|on[\s-]?site|remote\s+only|hybrid\s+schedule)\b",
    re.IGNORECASE,
)


def is_non_learning_constraint(term: str) -> bool:
    cleaned = re.sub(r"\s+", " ", str(term or "").strip())
    if not cleaned:
        return True
    return bool(_NON_LEARNING_CONSTRAINT_RE.search(cleaned))


def compute_request_fingerprint(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _minutes_for_level(base_minutes: int, starting_level: str) -> int:
    if starting_level == "beginner":
        return min(180, base_minutes + 15)
    if starting_level == "experienced":
        return max(20, base_minutes - 15)
    return base_minutes


def build_curriculum_proposal(
    *,
    mode: str,
    starting_level: str = "beginner",
    skill_query: str | None = None,
    role_id: str | None = None,
    known_skills: list[str] | None = None,
    preferred_resource_type: str = "mixed",
    weekly_hours: int | None = None,
    evidence_rows: list[dict[str, Any]] | None = None,
    selected_topics: list[str] | None = None,
    job_requirements: list[str] | None = None,
    source_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a deterministic, candidate-reviewable curriculum proposal.

    Never auto-commits to DB and never infers proficiency from ATS/interview scores.
    """
    level = (starting_level or "beginner").strip().lower()
    if level not in SUPPORTED_LEVELS:
        raise ApiError(422, "invalid_starting_level", "starting_level must be beginner, intermediate, or experienced.")

    familiar_ids: set[str] = set()
    for term in known_skills or []:
        spec = resolve_skill(term)
        if spec is not None:
            familiar_ids.add(spec.skill_id)

    gap_sources: dict[str, dict[str, str]] = {}
    demonstrated_ids: set[str] = set()
    target_skill_ids: list[str] = []
    unsupported_terms: list[str] = []
    excluded_constraints: list[str] = []
    familiar_omitted_from_template: list[dict[str, str]] = []
    title = "Study plan"
    goal_summary = ""
    source_limitations: list[str] = [
        "Time estimates are planning estimates only, not guaranteed learning durations.",
        "Recorded completion does not certify skill mastery.",
    ]

    if mode == "learn_skill":
        spec = resolve_skill(skill_query)
        if spec is None:
            return {
                "supported": False,
                "mode": mode,
                "reason": "unsupported_skill",
                "requested_goal": skill_query,
                "message": f"'{skill_query or ''}' is outside the bounded {TAXONOMY_VERSION} skill catalog. No fictional curriculum was generated.",
                "unsupported_terms": [skill_query] if skill_query else [],
                "topics": [],
            }
        target_skill_ids = [spec.skill_id]
        title = f"Learn {spec.canonical_name}"
        goal_summary = spec.description
    elif mode == "prepare_role":
        tpl = ROLE_TEMPLATES.get((role_id or "").strip().lower())
        if tpl is None:
            return {
                "supported": False,
                "mode": mode,
                "reason": "unsupported_role",
                "requested_goal": role_id,
                "message": f"Role template '{role_id or ''}' is not in the supported catalog. Pick a supported role template.",
                "unsupported_terms": [role_id] if role_id else [],
                "topics": [],
            }
        remaining = [sid for sid in tpl.skill_ids if sid not in familiar_ids]
        if remaining:
            target_skill_ids = remaining
            for sid in tpl.skill_ids:
                if sid in familiar_ids:
                    familiar_omitted_from_template.append({"skill_id": sid, "reason": "candidate_reported_familiarity"})
        else:
            target_skill_ids = list(tpl.skill_ids)
            source_limitations.append("All template topics were marked familiar; full template retained for review.")
        title = tpl.title
        goal_summary = tpl.target_outcome
    elif mode in {"ats_report", "job_handoff"}:
        raw_terms: list[str] = []
        if mode == "ats_report":
            # Prioritize missing requirements, preserving source order within each tier.
            tiers = {"required": 0, "preferred": 1}
            rows = sorted(evidence_rows or [], key=lambda row: (
                tiers.get(row.get("requirement_type"), 2),
                row.get("match_status") == "partial_match",
            ))
            for row in rows:
                status = str(row.get("match_status") or "").lower()
                term = str(row.get("requirement_text") or "").strip()
                if not term:
                    continue
                spec = resolve_skill(term)
                if status in {"strong_match", "matched"} and spec:
                    demonstrated_ids.add(spec.skill_id)
                elif status in {"not_found", "partial_match"}:
                    key = spec.skill_id if spec else f"unmapped:{term.lower()[:40]}"
                    if key not in gap_sources:
                        gap_sources[key] = {
                            "gap_status": status,
                            "gap_priority": row.get("requirement_type") or "unspecified",
                            "source_term": term,
                        }
                        raw_terms.append(term)
        else:
            for req in job_requirements or []:
                term = str(req or "").strip()
                if term:
                    raw_terms.append(term)

        seen_targets: set[str] = set()
        for term in raw_terms:
            if is_non_learning_constraint(term):
                if term not in excluded_constraints:
                    excluded_constraints.append(term)
                continue
            spec = resolve_skill(term)
            if spec is None:
                if term not in unsupported_terms:
                    unsupported_terms.append(term)
                continue
            if spec.skill_id in demonstrated_ids:
                continue
            if spec.skill_id not in seen_targets:
                seen_targets.add(spec.skill_id)
                target_skill_ids.append(spec.skill_id)
        if not target_skill_ids and not unsupported_terms:
            return {
                "supported": True,
                "mode": mode,
                "no_suggestions": True,
                "title": "No learning gaps identified",
                "goal_summary": "No missing or partial technical requirements were found in the selected source.",
                "topics": [],
                "unsupported_terms": [],
                "source_limitations": source_limitations,
            }
        if not target_skill_ids and unsupported_terms:
            # Keep unknown terms honest: offer suggested searches without inventing fake taxonomy prerequisites
            source_limitations.append("Requested terms are outside the reviewed skill taxonomy; suggested searches only.")
        role_label = (source_meta or {}).get("role_title") or "Selected Source"
        title = f"Study plan · {role_label}"
        goal_summary = "Targeted review plan from owned requirement evidence. Missing resume evidence does not prove lack of skill."
    else:
        raise ApiError(422, "invalid_creation_mode", f"Unsupported creation mode '{mode}'.")

    # Apply candidate topic selection filter when confirming/customizing
    if selected_topics is not None:
        selected_set = {t.strip() for t in selected_topics if t and t.strip()}
        target_skill_ids = [sid for sid in target_skill_ids if sid in selected_set]
        unsupported_terms = [term for term in unsupported_terms if f"unmapped:{term.lower()[:40]}" in selected_set]

    ordered_ids, active_prereqs, closure_omitted = resolve_foundation_closure(
        target_skill_ids,
        familiar_skill_ids=familiar_ids | demonstrated_ids,
    )
    for omission in closure_omitted:
        if omission["skill_id"] in demonstrated_ids and omission["skill_id"] not in familiar_ids:
            omission["reason"] = "ats_strong_match"
    omitted_seen = {o["skill_id"] for o in familiar_omitted_from_template}
    omitted_foundations = [*familiar_omitted_from_template, *(o for o in closure_omitted if o["skill_id"] not in omitted_seen)]

    topics: list[dict[str, Any]] = []
    for idx, sid in enumerate(ordered_ids, start=1):
        spec = SKILLS[sid]
        base_mins = 45 if sid in active_prereqs and not active_prereqs[sid] else 60
        est_mins = _minutes_for_level(base_mins, level)
        topics.append({
            "position": idx,
            "topic_key": sid,
            "title": f"Review {spec.canonical_name}" if mode in {"ats_report", "job_handoff"} else spec.canonical_name,
            "canonical_name": spec.canonical_name,
            "domain": spec.domain,
            "objective": spec.objectives[0],
            "difficulty": level,
            "estimated_minutes": est_mins,
            "prerequisite_keys": active_prereqs.get(sid, []),
            "is_required": True,
            "practice_task": practice_for_skill(sid, spec.canonical_name),
            "self_check": self_check_for_skill(sid, spec.canonical_name),
            "resources": resources_for_skill(
                skill_id=sid,
                canonical_name=spec.canonical_name,
                preferred_resource_type=preferred_resource_type,
            ),
            "metadata": {
                "taxonomy_version": TAXONOMY_VERSION,
                "curriculum_version": CURRICULUM_VERSION,
                "planner_version": PLANNER_VERSION,
                "resource_catalog_version": RESOURCE_CATALOG_VERSION,
                "requirement": spec.canonical_name,
                "advisory_prerequisites": active_prereqs.get(sid, []),
            },
        })

    # If ATS/Job had unsupported technical terms beyond taxonomy, append bounded suggested-search topics (up to MAX_GRAPH_TOPICS)
    for term in unsupported_terms:
        if len(topics) >= MAX_GRAPH_TOPICS:
            source_limitations.append(f"Topic list capped at {MAX_GRAPH_TOPICS} items.")
            break
        if mode in {"ats_report", "job_handoff"}:
            idx = len(topics) + 1
            topics.append({
                "position": idx,
                "topic_key": f"unmapped:{term.lower()[:40]}",
                "title": f"Review {term}",
                "canonical_name": term,
                "domain": "unmapped",
                "objective": f"Develop or refresh {term} using suggested searches; your resume did not establish this requirement.",
                "difficulty": level,
                "estimated_minutes": _minutes_for_level(45, level),
                "prerequisite_keys": [],
                "is_required": True,
                "practice_task": practice_for_skill(None, term),
                "self_check": self_check_for_skill(None, term),
                "resources": resources_for_skill(
                    skill_id=None,
                    canonical_name=term,
                    preferred_resource_type=preferred_resource_type,
                ),
                "metadata": {
                    "taxonomy_version": TAXONOMY_VERSION,
                    "curriculum_version": CURRICULUM_VERSION,
                    "planner_version": PLANNER_VERSION,
                    "requirement": term,
                    "unmapped_from_taxonomy": True,
                },
            })

    if mode == "ats_report":
        # A prerequisite must precede its first dependent, even when it has lower priority.
        by_key = {topic["topic_key"]: topic for topic in topics}
        ranked = {}

        def include(key: str) -> None:
            if key in ranked or key not in by_key:
                return
            topic = by_key[key]
            for dependency in topic["prerequisite_keys"]:
                include(dependency)
            topic["metadata"].update(gap_sources.get(key, {"gap_status": "foundation"}))
            topic["position"] = len(ranked) + 1
            ranked[key] = topic

        for key in gap_sources:
            if key in target_skill_ids or key.startswith("unmapped:"):
                include(key)
        topics = list(ranked.values())

    proposal_body = {
        "supported": True,
        "mode": mode,
        "title": title,
        "goal_summary": goal_summary,
        "starting_level": level,
        "weekly_hours": weekly_hours,
        "preferred_resource_type": preferred_resource_type,
        "curriculum_version": CURRICULUM_VERSION,
        "taxonomy_version": TAXONOMY_VERSION,
        "planner_version": PLANNER_VERSION,
        "progress_contract_version": PROGRESS_CONTRACT_VERSION,
        "omitted_foundations": omitted_foundations,
        "unsupported_terms": unsupported_terms,
        "excluded_constraints": excluded_constraints,
        "source_limitations": source_limitations,
        "source_meta": source_meta or {},
        "topics": topics,
        "topic_count": len(topics),
    }
    proposal_body["proposal_fingerprint"] = compute_request_fingerprint({
        "mode": mode,
        "starting_level": level,
        "topic_keys": [t["topic_key"] for t in topics],
        "source_id": (source_meta or {}).get("source_id"),
    })
    return proposal_body
