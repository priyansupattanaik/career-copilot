
from __future__ import annotations

import logging
import re
from typing import Any

from app.agents.providers.groq_client import PROMPTS_DIR
from app.agents.providers.reliable import generate_structured_with_failover
from app.core.config import Settings
from app.core.errors import ApiError
from app.features.learning.agents.crew.models import YoutubeLessonPlanResult
from app.features.learning.article_catalog import build_reading_resources, is_allowed_article_url
from app.features.learning.prerequisite_graph import validate_and_order_topic_graph
from app.features.learning.taxonomy import SKILLS, resolve_skill
from app.features.learning.youtube_api import search_youtube_videos
from app.features.learning.youtube_catalog import (
    ALGORITHM_VERSION,
    build_grounded_resource,
    is_allowed_youtube_url,
    normal_skill,
)

logger = logging.getLogger(__name__)
_PROMPT_PATH = PROMPTS_DIR / "learning_youtube_path_v1.txt"
_GAP_STATUSES = {"not_found", "partial_match"}
# Cap media per gap so the UI stays scannable: videos first, then reading.
_MAX_VIDEO_RESOURCES = 2
_MAX_READING_RESOURCES = 2


def tool_extract_ats_gaps(context: dict[str, Any]) -> dict[str, Any]:
    evidence = context.get("evidence_rows") or []
    required_gaps: list[str] = []
    preferred_gaps: list[str] = []
    demonstrated: list[str] = []
    seen: set[str] = set()
    for row in evidence:
        if not isinstance(row, dict):
            continue
        status = str(row.get("match_status") or "")
        term = str(row.get("requirement_text") or "").strip()
        if not term:
            continue
        if status in {"strong_match", "matched"}:
            demonstrated.append(term)
            continue
        if status not in _GAP_STATUSES:
            continue
        key = normal_skill(term)
        if key in seen:
            continue
        seen.add(key)
        if str(row.get("requirement_type") or "").lower() == "preferred" or status == "partial_match":
            preferred_gaps.append(term)
        else:
            required_gaps.append(term)
    gaps = (required_gaps + preferred_gaps)[:10]
    return {
        "allowed_gaps": gaps,
        "demonstrated_skills": demonstrated[:30],
        "gap_count": len(gaps),
        "source_analysis_id": context.get("source_analysis_id"),
        "role_title": context.get("role_title"),
        "algorithm_version": ALGORITHM_VERSION,
    }


def _deterministic_lesson_plan(allowed_gaps: list[str], role_title: str | None) -> YoutubeLessonPlanResult:
    """ATS-gap plan with search queries only — never invents video IDs or article URLs."""
    role = (role_title or "").strip()
    recommendations = []
    for index, gap in enumerate(allowed_gaps):
        skill = str(gap).strip()
        if not skill:
            continue
        recommendations.append(
            {
                "skill_gap": skill,
                "title": f"Review {skill}",
                "objective": (
                    f"Your resume did not establish {skill}"
                    + (f" for {role}" if role else "")
                    + ". Develop or refresh this topic using suggested searches, and add resume evidence only if you have real experience."
                ),
                "youtube_search_query": f"{skill} tutorial for beginners",
                "article_search_query": f"{skill} tutorial guide article",
                "estimated_minutes": 45 if index < 4 else 60,
                "difficulty": "foundational" if index < 4 else "applied",
            }
        )
    return YoutubeLessonPlanResult.model_validate({"recommendations": recommendations})


async def tool_plan_youtube_lessons(settings: Settings, context: dict[str, Any]) -> dict[str, Any]:
    allowed_gaps: list[str] = list(context.get("allowed_gaps") or [])
    if not allowed_gaps:
        return {"provider": "none", "plan": YoutubeLessonPlanResult(recommendations=[]).model_dump()}
    payload = {
        "allowed_gaps": allowed_gaps,
        "role_title": context.get("role_title"),
        "instructions": (
            "Create one learning step per allowed gap with both a youtube_search_query "
            "and an article_search_query (blogs/docs). "
            "Never invent video IDs or article URLs. Only produce search queries and learning copy."
        ),
    }
    if not _PROMPT_PATH.is_file():
        raise ApiError(500, "missing_learning_prompt", "The learning planner prompt is missing.")
    if not getattr(settings, "ai_learning_planner_enabled", False):
        fallback = _deterministic_lesson_plan(allowed_gaps, str(context.get("role_title") or "") or None)
        return {"provider": "deterministic_ats_gaps", "plan": fallback.model_dump()}
    try:
        system_prompt = _PROMPT_PATH.read_text(encoding="utf-8")
        result, provider = await generate_structured_with_failover(
            settings,
            system_prompt=system_prompt,
            user_payload=payload,
            schema_model=YoutubeLessonPlanResult,
            temperature=0.2,
        )
        result = YoutubeLessonPlanResult.model_validate(result)
        return {"provider": provider, "plan": result.model_dump()}
    except Exception as exc:
        logger.warning("learning_planner_fallback error=%s", type(exc).__name__)
        fallback = _deterministic_lesson_plan(allowed_gaps, str(context.get("role_title") or "") or None)
        return {"provider": "deterministic_ats_gaps", "plan": fallback.model_dump()}


def _is_safe_resource_url(url: str) -> bool:
    text = str(url or "").strip()
    return is_allowed_youtube_url(text) or is_allowed_article_url(text)


async def _resources_for_gap(
    settings: Settings,
    *,
    gap: str,
    youtube_query: str,
    article_query: str | None,
    preferred_title: str | None,
) -> list[dict[str, Any]]:
    """Materialize video + reading resources for one ATS gap (no invented deep links)."""
    videos = await search_youtube_videos(settings, query=youtube_query, gap=gap)
    video_resources = build_grounded_resource(
        gap=gap,
        search_query=youtube_query,
        preferred_title=preferred_title,
        api_videos=videos,
    )
    video_resources = [
        r for r in video_resources if is_allowed_youtube_url(str(r.get("url") or ""))
    ][:_MAX_VIDEO_RESOURCES]

    reading_resources = build_reading_resources(
        gap=gap,
        article_search_query=article_query or f"{gap} tutorial guide article",
        preferred_title=preferred_title,
    )
    reading_resources = [
        r for r in reading_resources if is_allowed_article_url(str(r.get("url") or ""))
    ][:_MAX_READING_RESOURCES]

    # Videos first (watch), then blogs/articles/docs (read).
    combined = [*video_resources, *reading_resources]
    return [r for r in combined if _is_safe_resource_url(str(r.get("url") or ""))]


def _build_item(
    *,
    gap: str,
    title: str,
    objective: str,
    difficulty: str,
    minutes: int,
    resources: list[dict[str, Any]],
    planner_provider: Any,
    settings: Settings,
    position: int,
) -> dict[str, Any]:
    kinds = [r.get("resource_type") for r in resources]
    has_video = any(
        k in {"youtube_video", "youtube_search"} for k in kinds
    )
    has_reading = any(
        k in {"article_search", "docs_search", "article", "blog"} for k in kinds
    )
    return {
        "position": position,
        "title": title[:200],
        "objective": objective[:800],
        # Keep legacy item_type for existing clients; mixed media is in resources + metadata.
        "item_type": "skill_gap",
        "difficulty": difficulty,
        "estimated_minutes": minutes,
        "metadata": {
            "source": "ats_evidence",
            "requirement": gap,
            "algorithm_version": ALGORITHM_VERSION,
            "match_status_filter": sorted(_GAP_STATUSES),
            "planner_provider": planner_provider,
            "youtube_api_configured": bool(settings.youtube_configured),
            "resource_kinds": kinds,
            "has_video_resources": has_video,
            "has_reading_resources": has_reading,
            "resource_verification": (
                "verified_api"
                if any(r.get("resource_type") == "youtube_video" for r in resources)
                else "search_link_only"
            ),
            "grounding": "ats_evidence_only",
        },
        "resources": resources,
    }


async def tool_validate_and_materialize(settings: Settings, context: dict[str, Any]) -> dict[str, Any]:
    allowed_gaps: list[str] = list(context.get("allowed_gaps") or [])
    allowed_map = {normal_skill(g): g for g in allowed_gaps}
    plan = context.get("plan") or {}
    raw_items = plan.get("recommendations") if isinstance(plan, dict) else []
    if not isinstance(raw_items, list):
        raw_items = []
    accepted: list[dict[str, Any]] = []
    rejected: list[str] = []
    used: set[str] = set()
    api_hits = 0
    reading_steps = 0
    for index, raw in enumerate(raw_items, start=1):
        if not isinstance(raw, dict):
            rejected.append(f"item_{index}:not_object")
            continue
        gap_raw = str(raw.get("skill_gap") or "").strip()
        key = normal_skill(gap_raw)
        if key not in allowed_map:
            rejected.append(f"{gap_raw or f'item_{index}'}:gap_not_in_ats_evidence")
            continue
        if key in used:
            rejected.append(f"{gap_raw}:duplicate_gap")
            continue
        gap = allowed_map[key]
        yt_query = str(raw.get("youtube_search_query") or "").strip()
        article_query = str(raw.get("article_search_query") or "").strip() or None
        if not yt_query or not article_query:
            rejected.append(f"{gap}:llm_missing_search_query")
            continue
        gap_tokens = {t for t in re.findall(r"[a-z0-9+#.]{2,}", normal_skill(gap))}
        query_tokens = {t for t in re.findall(r"[a-z0-9+#.]{2,}", normal_skill(yt_query))}
        if gap_tokens and not (gap_tokens & query_tokens):
            rejected.append(f"{gap}:llm_query_not_grounded")
            continue
        if article_query:
            art_tokens = {t for t in re.findall(r"[a-z0-9+#.]{2,}", normal_skill(article_query))}
            if gap_tokens and not (gap_tokens & art_tokens):
                rejected.append(f"{gap}:llm_article_query_not_grounded")
                continue
        resources = await _resources_for_gap(
            settings,
            gap=gap,
            youtube_query=yt_query,
            article_query=article_query,
            preferred_title=str(raw.get("title") or "").strip() or None,
        )
        if not resources:
            rejected.append(f"{gap}:no_safe_learning_resource")
            continue
        if any(r.get("resource_type") == "youtube_video" for r in resources):
            api_hits += 1
        if any(
            r.get("resource_type") in {"article_search", "docs_search", "article", "blog"}
            for r in resources
        ):
            reading_steps += 1
        try:
            minutes = int(raw.get("estimated_minutes") or 60)
        except (TypeError, ValueError):
            rejected.append(f"{gap}:llm_invalid_duration")
            continue
        if not 15 <= minutes <= 240:
            rejected.append(f"{gap}:llm_invalid_duration")
            continue
        difficulty = str(raw.get("difficulty") or "foundational").strip().lower()
        if difficulty not in {"foundational", "applied", "advanced"}:
            rejected.append(f"{gap}:llm_invalid_difficulty")
            continue
        objective = str(raw.get("objective") or "").strip()
        if len(objective) < 10:
            rejected.append(f"{gap}:llm_missing_objective")
            continue
        title = str(raw.get("title") or "").strip()
        if len(title) < 3:
            rejected.append(f"{gap}:llm_missing_title")
            continue
        accepted.append(
            _build_item(
                gap=gap,
                title=title,
                objective=objective,
                difficulty=difficulty,
                minutes=minutes,
                resources=resources,
                planner_provider=context.get("planner_provider"),
                settings=settings,
                position=len(accepted) + 1,
            )
        )
        used.add(key)
    difficulty_order = {"foundational": 0, "applied": 1, "advanced": 2}
    demonstrated_ids = {
        spec.skill_id
        for term in (context.get("demonstrated_skills") or [])
        if (spec := resolve_skill(str(term))) is not None
    }
    # Build DAG over resolved taxonomy skills + fallback difficulty ordering for non-taxonomy gaps.
    skill_ids: dict[int, str | None] = {}
    id_to_indices: dict[str, list[int]] = {}
    topic_graph: dict[str, list[str]] = {}
    for idx, item in enumerate(accepted):
        req = str((item.get("metadata") or {}).get("requirement") or "")
        spec = resolve_skill(req)
        sid = spec.skill_id if spec else None
        skill_ids[idx] = sid
        if sid:
            id_to_indices.setdefault(sid, []).append(idx)
            topic_graph.setdefault(
                sid,
                [
                    dep
                    for dep in SKILLS[sid].foundations
                    if dep not in demonstrated_ids
                ],
            )
    topo_rank: dict[str, int] = {}
    if topic_graph:
        topo_order = validate_and_order_topic_graph(topic_graph, known_skills=set(SKILLS.keys()))
        topo_rank = {sid: pos for pos, sid in enumerate(topo_order)}

    for idx, item in enumerate(accepted):
        sid = skill_ids.get(idx)
        prereq_names: list[str] = []
        if sid and sid in SKILLS:
            for dep_id in SKILLS[sid].foundations:
                if dep_id in SKILLS and dep_id not in demonstrated_ids:
                    prereq_names.append(SKILLS[dep_id].canonical_name)
        item.setdefault("metadata", {})["prerequisites"] = prereq_names

    ordered_indices = sorted(
        range(len(accepted)),
        key=lambda i: (
            0 if skill_ids.get(i) in topo_rank else 1,
            topo_rank.get(skill_ids.get(i) or "", 999),
            difficulty_order.get(str(accepted[i].get("difficulty") or "foundational"), 0),
            i,
        ),
    )
    accepted = [accepted[i] for i in ordered_indices][:10]
    for index, item in enumerate(accepted, start=1):
        item["position"] = index
    return {
        "items": accepted,
        "rejected": rejected,
        "algorithm_version": ALGORITHM_VERSION,
        "accepted_count": len(accepted),
        "youtube_api_video_steps": api_hits,
        "reading_resource_steps": reading_steps,
        "youtube_api_configured": bool(settings.youtube_configured),
    }
