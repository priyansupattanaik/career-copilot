"""Deterministic prerequisite DAG validation and foundation closure using graphlib.TopologicalSorter."""

from __future__ import annotations

from graphlib import CycleError, TopologicalSorter
from typing import Iterable

from app.core.errors import ApiError
from app.features.learning.taxonomy import SKILLS

MAX_GRAPH_TOPICS = 10


def validate_and_order_topic_graph(
    topic_prereqs: dict[str, Iterable[str]],
    *,
    known_skills: set[str] | None = None,
) -> list[str]:
    """Validate an explicit topic prerequisite graph and return deterministic topological order.

    Rejects:
    - unknown prerequisite references
    - self-dependencies
    - duplicate dependencies
    - cycles (via TopologicalSorter)
    - graphs exceeding MAX_GRAPH_TOPICS
    """
    if len(topic_prereqs) > MAX_GRAPH_TOPICS:
        raise ApiError(400, "curriculum_graph_too_large", f"Curriculum graph exceeds max {MAX_GRAPH_TOPICS} topics.")
    nodes = set(topic_prereqs.keys())
    valid_universe = nodes | set(SKILLS.keys()) | set(known_skills or set())
    cleaned: dict[str, tuple[str, ...]] = {}
    for node, deps in topic_prereqs.items():
        dep_list = list(deps)
        seen: set[str] = set()
        ordered_deps: list[str] = []
        for dep in dep_list:
            if dep == node:
                raise ApiError(400, "curriculum_self_dependency", f"Topic '{node}' cannot depend on itself.")
            if dep in seen:
                raise ApiError(400, "curriculum_duplicate_dependency", f"Duplicate prerequisite '{dep}' on '{node}'.")
            if dep not in valid_universe:
                raise ApiError(400, "curriculum_unknown_prerequisite", f"Unknown prerequisite '{dep}' referenced by '{node}'.")
            seen.add(dep)
            if dep in nodes:
                ordered_deps.append(dep)
        cleaned[node] = tuple(sorted(ordered_deps))

    sorter: TopologicalSorter[str] = TopologicalSorter()
    for node in sorted(cleaned.keys()):
        sorter.add(node, *cleaned[node])
    try:
        return list(sorter.static_order())
    except CycleError as exc:
        raise ApiError(400, "curriculum_cycle_detected", f"Prerequisite cycle detected: {exc.args}") from exc


def resolve_foundation_closure(
    target_skill_ids: list[str],
    *,
    familiar_skill_ids: set[str] | None = None,
) -> tuple[list[str], dict[str, list[str]], list[dict[str, str]]]:
    """Compute required foundation closure for target skills, omitting candidate-familiar foundations.

    Returns:
    - ordered_skill_ids: deterministic topological order of included skills
    - active_prereqs: map of included skill_id -> included prerequisite skill_ids
    - omitted_foundations: list of {skill_id, reason} for advisory familiarity omissions
    """
    familiar = set(familiar_skill_ids or set())
    included: set[str] = set()
    omitted: list[dict[str, str]] = []
    omitted_seen: set[str] = set()

    def _visit(sid: str, is_target: bool) -> None:
        if sid not in SKILLS:
            raise ApiError(400, "unsupported_skill", f"Skill '{sid}' is not in the supported taxonomy.")
        if not is_target and sid in familiar:
            if sid not in omitted_seen:
                omitted_seen.add(sid)
                omitted.append({"skill_id": sid, "reason": "candidate_reported_familiarity"})
            return
        if sid in included:
            return
        included.add(sid)
        for dep in SKILLS[sid].foundations:
            _visit(dep, is_target=False)

    for tid in target_skill_ids:
        _visit(tid, is_target=True)
        if len(included) >= MAX_GRAPH_TOPICS:
            break

    active_prereqs = {
        sid: [dep for dep in SKILLS[sid].foundations if dep in included]
        for sid in included
    }
    ordered = validate_and_order_topic_graph(active_prereqs)
    return ordered[:MAX_GRAPH_TOPICS], active_prereqs, omitted
