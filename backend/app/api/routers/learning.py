"""Study plans generated from a resume check."""
import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.schemas import (
    LearningItemProgressPatch,
    LearningPathCreate,
    LearningPathGenerate,
    LearningPlanCommitRequest,
    LearningPlanPreviewRequest,
    LearningResourceProgressPatch,
)
from app.api.support import (
    utc_now,
)
from app.core.config import Settings, get_settings
from app.core.errors import ApiError
from app.database.repository import (
    client_for,
    owned_row,
    owned_rows,
    write_activity,
)
from app.features.auth.service import (
    CurrentUser,
    get_current_user,
)
from app.features.career_matching import (
    ALGORITHM_VERSION as CAREER_MATCH_ALGORITHM_VERSION,
)
from app.features.learning.ats_adapter import load_owned_ats_evidence
from app.features.learning.curriculum_templates import CURRICULUM_VERSION, list_role_templates
from app.features.learning.planner import (
    PROGRESS_CONTRACT_VERSION,
    build_curriculum_proposal,
    compute_request_fingerprint,
)
from app.features.learning.resource_catalog import RESOURCE_CATALOG_VERSION
from app.features.learning.service import generate_learning_path_from_ats
from app.features.learning.taxonomy import TAXONOMY_VERSION, list_supported_skills
from app.features.learning.watch_progress import (
    apply_watch_patch,
    build_ats_source_snapshot,
    complete_resource,
    empty_watch_fields,
    is_exact_video_resource,
    item_percent,
    item_status_from_percent,
    path_rollup,
    watch_fields_for_write,
    with_watch_defaults,
)

router = APIRouter()
logger = logging.getLogger(__name__)

def _sort_learning_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        items,
        key=lambda row: (
            row.get("position") is None,
            int(row["position"]) if isinstance(row.get("position"), (int, float)) else 10**9,
            str(row.get("id") or ""),
        ),
    )


def _load_learning_resources_for_items(client, user: CurrentUser, item_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
    by_item: dict[str, list[dict[str, Any]]] = {}
    if not item_ids:
        return by_item
    resources = (
        client.table("learning_resources")
        .select("*")
        .eq("user_id", str(user.id))
        .in_("learning_item_id", item_ids)
        .execute()
        .data
        or []
    )
    for resource in resources:
        row = with_watch_defaults(resource)
        by_item.setdefault(str(resource.get("learning_item_id") or ""), []).append(row)
    return by_item


def _persist_path_rollup(
    client,
    user: CurrentUser,
    path_id: str,
    items: list[dict[str, Any]],
    *,
    contract_version: str = "v2",
) -> dict[str, Any]:
    rollup = path_rollup(items, contract_version=contract_version)
    client.table("learning_paths").update({
        "progress_percentage": rollup["progress_percentage"],
        "status": rollup["status"],
        "watch_summary": rollup["watch_summary"],
        "updated_at": utc_now(),
    }).eq("id", str(path_id)).eq("user_id", str(user.id)).execute()
    return rollup


def _first_row(result: Any) -> dict[str, Any] | None:
    data = getattr(result, "data", None)
    if isinstance(data, list) and data:
        row = data[0]
        return row if isinstance(row, dict) else None
    return None


@router.get("/learning-paths")
def list_learning(user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    """List learning paths with lightweight item summaries for list-card counts.

    Full resources are loaded only on GET /learning-paths/{path_id}.
    """
    client = client_for(settings, user)
    paths = owned_rows(client, "learning_paths", user, "created_at")
    if not paths:
        return paths
    path_ids = {str(path.get("id")) for path in paths if path.get("id")}
    # One user-scoped query — avoid per-path round-trips and unchunked in_ limits.
    all_items = (
        client.table("learning_items")
        .select("id,learning_path_id,status,title,position")
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    item_ids = [
        str(item.get("id"))
        for item in all_items
        if item.get("id") and str(item.get("learning_path_id") or "") in path_ids
    ]
    by_item_resources = _load_learning_resources_for_items(client, user, item_ids)
    by_path: dict[str, list[dict[str, Any]]] = {}
    contract_by_path = {str(p.get("id") or ""): str(p.get("progress_contract_version") or "v2") for p in paths}
    for item in all_items:
        pid = str(item.get("learning_path_id") or "")
        if pid not in path_ids:
            continue
        row = dict(item)
        resources = by_item_resources.get(str(item.get("id")), [])
        row["learning_resources"] = resources
        row["watch_percent"] = item_percent(row)
        if resources and contract_by_path.get(pid) != "v3":
            row["status"] = item_status_from_percent(row["watch_percent"])
        by_path.setdefault(pid, []).append(row)
    for path in paths:
        pid = str(path.get("id") or "")
        items = _sort_learning_items(by_path.get(pid, []))
        rollup = path_rollup(items, contract_version=str(path.get("progress_contract_version") or "v2"))
        path["item_count"] = len(items)
        path["progress_percentage"] = rollup["progress_percentage"]
        path["status"] = rollup["status"] if items else (path.get("status") or "active")
        path["watch_summary"] = rollup["watch_summary"]
        # Lightweight items (no resources) so the list UI can show step counts.
        path["items"] = [
            {
                "id": item.get("id"),
                "title": item.get("title"),
                "status": item.get("status") or "pending",
                "position": item.get("position"),
                "watch_percent": item.get("watch_percent") or 0,
            }
            for item in items
        ]
    return paths


@router.get("/learning-paths/catalog")
def get_learning_catalog(user: CurrentUser = Depends(get_current_user)):
    """Return bounded versioned skill taxonomy and role templates."""
    return {
        "taxonomy_version": TAXONOMY_VERSION,
        "curriculum_version": CURRICULUM_VERSION,
        "resource_catalog_version": RESOURCE_CATALOG_VERSION,
        "skills": list_supported_skills(),
        "role_templates": list_role_templates(),
    }


def _resolve_preview_inputs(client, user: CurrentUser, payload: LearningPlanPreviewRequest) -> tuple[list[dict[str, Any]], list[str], dict[str, Any]]:
    evidence_rows: list[dict[str, Any]] = []
    job_requirements: list[str] = []
    source_meta: dict[str, Any] = {}

    if payload.mode == "ats_report":
        if payload.source_analysis_id:
            analyses = (
                client.table("ats_analyses")
                .select("*")
                .eq("id", str(payload.source_analysis_id))
                .eq("user_id", str(user.id))
                .limit(1)
                .execute()
                .data
                or []
            )
            if not analyses:
                raise ApiError(404, "ats_analysis_not_found", "The selected resume check was not found.")
            if str(analyses[0].get("status") or "").lower() != "completed":
                raise ApiError(409, "completed_ats_required", "Finish a resume check before building a study plan.")
        else:
            analyses = (
                client.table("ats_analyses")
                .select("*")
                .eq("user_id", str(user.id))
                .eq("status", "completed")
                .order("created_at", desc=True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if not analyses:
                raise ApiError(409, "completed_ats_required", "Finish a resume check before building a study plan.")
        analysis = analyses[0]
        resume_version_id = analysis.get("resume_version_id")
        if not resume_version_id:
            raise ApiError(409, "completed_ats_required", "Finish a resume check before building a study plan.")
        version = owned_row(client, "resume_versions", resume_version_id, user)
        resume = owned_row(client, "resumes", version["resume_id"], user)
        role_title = None
        jd_id = analysis.get("job_description_id")
        if jd_id:
            try:
                jd = owned_row(client, "job_descriptions", jd_id, user)
                role_title = str(jd.get("role_title") or jd.get("title") or "").strip() or None
            except Exception:
                role_title = None
        evidence_rows = load_owned_ats_evidence(client, analysis_id=analysis["id"], user=user)
        source_meta = {
            "source_type": "ats_analysis",
            "source_id": str(analysis["id"]),
            "role_title": role_title or resume.get("title"),
            "overall_score": analysis.get("overall_score"),
        }
    elif payload.mode == "job_handoff":
        if not payload.job_id:
            raise ApiError(422, "job_id_required", "Select a job listing to preview job-aligned learning.")
        jobs = (
            client.table("jobs")
            .select("*")
            .eq("id", str(payload.job_id))
            .limit(1)
            .execute()
            .data
            or []
        )
        if not jobs:
            raise ApiError(404, "job_not_found", "The selected job listing was not found.")
        job = jobs[0]
        # Extract ONLY technical/professional requirements (never sponsorship, location, or rank).
        raw_reqs = job.get("requirements") if isinstance(job.get("requirements"), list) else []
        job_requirements = [str(r).strip() for r in raw_reqs if str(r).strip()]
        source_meta = {
            "source_type": "job_listing",
            "source_id": str(job.get("id")),
            "role_title": job.get("title"),
            "availability": job.get("availability") or "unknown",
        }
    return evidence_rows, job_requirements, source_meta


@router.post("/learning-paths/preview")
def preview_learning_plan(
    payload: LearningPlanPreviewRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Build a candidate-reviewable curriculum proposal without writing to the database."""
    client = client_for(settings, user)
    evidence_rows, job_requirements, source_meta = _resolve_preview_inputs(client, user, payload)
    return build_curriculum_proposal(
        mode=payload.mode,
        starting_level=payload.starting_level,
        skill_query=payload.skill_query,
        role_id=payload.role_id,
        known_skills=payload.known_skills,
        preferred_resource_type=payload.preferred_resource_type,
        weekly_hours=payload.weekly_hours,
        evidence_rows=evidence_rows,
        selected_topics=payload.selected_topics,
        job_requirements=job_requirements,
        source_meta=source_meta,
    )


@router.post("/learning-paths/commit", status_code=201)
def commit_learning_plan(
    payload: LearningPlanCommitRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Server-authoritative validation and atomic commit of a candidate-reviewed curriculum plan."""
    client = client_for(settings, user)
    evidence_rows, job_requirements, source_meta = _resolve_preview_inputs(client, user, payload)
    proposal = build_curriculum_proposal(
        mode=payload.mode,
        starting_level=payload.starting_level,
        skill_query=payload.skill_query,
        role_id=payload.role_id,
        known_skills=payload.known_skills,
        preferred_resource_type=payload.preferred_resource_type,
        weekly_hours=payload.weekly_hours,
        evidence_rows=evidence_rows,
        selected_topics=payload.selected_topics,
        job_requirements=job_requirements,
        source_meta=source_meta,
    )
    if not proposal.get("supported") or not proposal.get("topics"):
        raise ApiError(422, "no_learning_topics", str(proposal.get("message") or "No valid learning topics were produced."))
    if payload.expected_proposal_fingerprint and payload.expected_proposal_fingerprint != proposal.get("proposal_fingerprint"):
        raise ApiError(409, "proposal_changed", "The curriculum proposal changed before confirmation. Please review and confirm again.")

    topics = proposal["topics"]
    req_fingerprint = compute_request_fingerprint({
        "mode": payload.mode,
        "starting_level": payload.starting_level,
        "skill_query": payload.skill_query,
        "role_id": payload.role_id,
        "source_id": source_meta.get("source_id"),
        "selected_topics": [t["topic_key"] for t in topics],
    })
    commit_payload = {
        "user_id": str(user.id),
        "title": proposal["title"],
        "target_skill": topics[0]["canonical_name"],
        "description": proposal["goal_summary"],
        "source_type": source_meta.get("source_type") or "candidate_selected",
        "source_id": source_meta.get("source_id"),
        "source_snapshot": source_meta or None,
        "algorithm_version": proposal["planner_version"],
        "creation_mode": payload.mode,
        "curriculum_version": proposal["curriculum_version"],
        "starting_level": payload.starting_level,
        "request_fingerprint": req_fingerprint,
        "curriculum_snapshot": {
            "omitted_foundations": proposal.get("omitted_foundations") or [],
            "unsupported_terms": proposal.get("unsupported_terms") or [],
            "source_limitations": proposal.get("source_limitations") or [],
            "proposal_fingerprint": proposal["proposal_fingerprint"],
        },
        "preferences": {
            "starting_level": payload.starting_level,
            "preferred_resource_type": payload.preferred_resource_type,
            "weekly_hours": payload.weekly_hours,
            "known_skills": payload.known_skills,
        },
        "status": "active",
        "progress_percent": 0,
        "watch_summary": {
            "resource_count": sum(len(t.get("resources") or []) for t in topics),
            "completed_resources": 0,
            "required_topic_count": len(topics),
            "completed_required_topics": 0,
            "practice_completed_count": 0,
            "watched_percent": 0,
            "last_watched_at": None,
            "last_resource_id": None,
            "last_resource_title": None,
            "last_item_id": None,
        },
        "idempotency_key": (payload.idempotency_key or "").strip() or None,
        "progress_contract_version": PROGRESS_CONTRACT_VERSION,
        "updated_at": utc_now(),
        "items": [
            {
                "title": t["title"],
                "objective": t["objective"],
                "difficulty": t["difficulty"],
                "estimated_minutes": t["estimated_minutes"],
                "item_type": "curriculum_topic",
                "topic_key": t["topic_key"],
                "prerequisite_keys": t["prerequisite_keys"],
                "is_required": t["is_required"],
                "is_skipped": False,
                "familiarity_reported": False,
                "practice_task": t["practice_task"],
                "practice_completed": False,
                "self_check": t["self_check"],
                "self_check_completed": False,
                "metadata": t["metadata"],
                "status": "pending",
                "progress_percent": 0,
                "item_order": t["position"],
                "resources": [
                    {**res, **empty_watch_fields()}
                    for res in (t.get("resources") or [])
                ],
            }
            for t in topics
        ],
    }
    committed = client.rpc("learning_commit_generated_path", {"p_payload": commit_payload})
    if isinstance(committed, dict) and committed.get("idempotency_mismatch"):
        raise ApiError(409, "idempotency_payload_mismatch", "Idempotency key already used with different request content.")
    if not isinstance(committed, dict) or not isinstance(committed.get("path"), dict):
        raise ApiError(500, "learning_path_commit_failed", "Curriculum plan could not be committed atomically.")
    path_row = committed["path"]
    if committed.get("idempotent_replay"):
        replayed = get_learning(UUID(str(path_row["id"])), user, settings)
        return {**replayed, "idempotent_replay": True}
    stored_items = []
    for item in committed.get("items") or []:
        row = dict(item)
        row["learning_resources"] = [with_watch_defaults(r) for r in (row.get("learning_resources") or [])]
        row["watch_percent"] = item_percent(row)
        stored_items.append(row)
    rollup = path_rollup(stored_items, contract_version=PROGRESS_CONTRACT_VERSION)
    return {
        **path_row,
        "idempotent_replay": False,
        "items": stored_items,
        "item_count": len(stored_items),
        "progress_percentage": rollup["progress_percentage"],
        "watch_summary": rollup["watch_summary"],
    }


@router.get("/learning-paths/{path_id}")
def get_learning(
    path_id: UUID, user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    client = client_for(settings, user)
    path = owned_row(client, "learning_paths", path_id, user)
    items = _sort_learning_items(
        client.table("learning_items")
        .select("*")
        .eq("learning_path_id", str(path_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    item_ids = [str(item.get("id")) for item in items if item.get("id")]
    by_item = _load_learning_resources_for_items(client, user, item_ids)
    is_v3 = str(path.get("progress_contract_version") or "v2") == "v3"
    attached: list[dict[str, Any]] = []
    for item in items:
        row = dict(item)
        resources = by_item.get(str(item.get("id")), [])
        row["learning_resources"] = resources
        row["watch_percent"] = item_percent(row)
        if resources and not is_v3:
            row["status"] = item_status_from_percent(row["watch_percent"])
        attached.append(row)
    rollup = path_rollup(attached, contract_version=str(path.get("progress_contract_version") or "v2"))
    path["items"] = attached
    path["item_count"] = len(attached)
    path["progress_percentage"] = rollup["progress_percentage"]
    path["status"] = rollup["status"] if attached else (path.get("status") or "active")
    path["watch_summary"] = rollup["watch_summary"]
    return path


@router.delete("/learning-paths/{path_id}", status_code=204)
def delete_learning_path(
    path_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Delete a candidate-owned learning path and cascade items/resources."""
    client = client_for(settings, user)
    owned_row(client, "learning_paths", path_id, user)
    items = (
        client.table("learning_items")
        .select("id")
        .eq("learning_path_id", str(path_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    item_ids = [str(item.get("id")) for item in items if item.get("id")]
    if item_ids:
        client.table("learning_resources").delete().eq("user_id", str(user.id)).in_(
            "learning_item_id", item_ids
        ).execute()
    client.table("learning_items").delete().eq("learning_path_id", str(path_id)).eq(
        "user_id", str(user.id)
    ).execute()
    client.table("learning_paths").delete().eq("id", str(path_id)).eq("user_id", str(user.id)).execute()
    write_activity(
        client,
        user,
        "learning_path_deleted",
        "Study plan deleted",
        "learning_path",
        str(path_id),
    )


@router.post("/learning-paths", status_code=201)
def create_learning(
    payload: LearningPathCreate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    row = (
        client_for(settings, user)
        .table("learning_paths")
        .insert({
            **payload.model_dump(),
            "status": "active",
            "progress_percentage": 0,
            "user_id": str(user.id),
        })
        .execute()
        .data[0]
    )
    return {
        **row,
        "items": [],
        "item_count": 0,
        "creation_mode": "metadata_only_empty_shell",
    }


@router.post("/learning-paths/generate", status_code=201)
async def generate_learning_path(
    payload: LearningPathGenerate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Create a YouTube-backed learning path from a completed ATS analysis only.

    Crew (sequential, CrewAI-compatible):
      1) ATS gap analyst (deterministic evidence extract)
      2) YouTube curriculum planner (Groq LLM or deterministic) — queries only
      3) Resource validator: YouTube Data API exact videos (no invented IDs)
    """
    client = client_for(settings, user)
    if payload.source_analysis_id:
        analyses = (
            client.table("ats_analyses")
            .select("*")
            .eq("id", str(payload.source_analysis_id))
            .eq("user_id", str(user.id))
            .limit(1)
            .execute()
            .data
            or []
        )
        if not analyses:
            raise ApiError(404, "ats_analysis_not_found", "The selected resume check was not found.")
        if str(analyses[0].get("status") or "").lower() != "completed":
            raise ApiError(409, "completed_ats_required", "Finish a resume check before building a study plan.")
    else:
        analyses = (
            client.table("ats_analyses")
            .select("*")
            .eq("user_id", str(user.id))
            .eq("status", "completed")
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not analyses:
            raise ApiError(409, "completed_ats_required", "Finish a resume check before building a study plan.")
    analysis = analyses[0]
    resume_version_id = analysis.get("resume_version_id")
    if not resume_version_id:
        raise ApiError(
            409,
            "completed_ats_required",
            "Finish a resume check before building a study plan.",
        )
    version = owned_row(client, "resume_versions", resume_version_id, user)
    resume = owned_row(client, "resumes", version["resume_id"], user)
    # Optional role context from linked JD (never invents a role)
    role_title: str | None = None
    jd: dict[str, Any] | None = None
    jd_id = analysis.get("job_description_id")
    if jd_id:
        try:
            jd = owned_row(client, "job_descriptions", jd_id, user)
            role_title = str(jd.get("role_title") or jd.get("title") or "").strip() or None
        except Exception:
            jd = None
            role_title = None
    evidence = load_owned_ats_evidence(client, analysis_id=analysis["id"], user=user)
    effective_settings = (
        settings
        if settings.is_user_allowed_for_stage3(str(user.id))
        else settings.model_copy(update={"ai_learning_planner_enabled": False})
    )
    generated = await generate_learning_path_from_ats(
        effective_settings,
        evidence_rows=evidence,
        source_analysis_id=str(analysis["id"]),
        role_title=role_title,
    )
    items = list(generated.get("items") or [])
    crew_meta = generated.get("crew") if isinstance(generated.get("crew"), dict) else {}
    if crew_meta.get("success") is False:
        raise ApiError(
            502,
            "learning_path_generation_failed",
            str(crew_meta.get("message") or "Could not build a study plan. Check the resume check and try again."),
        )
    if not items:
        raise ApiError(
            422,
            "no_learning_gaps",
            "This resume check did not list missing words, so there is nothing to study.",
        )
    algorithm_version = str(generated.get("algorithm_version") or CAREER_MATCH_ALGORITHM_VERSION)
    source_snapshot = build_ats_source_snapshot(
        analysis=analysis,
        resume=resume,
        job=jd,
        evidence_rows=evidence,
        role_title=role_title,
    )
    role_label = source_snapshot.get("role_title") or resume.get("title") or "your resume"
    idempotency_key = (payload.idempotency_key or "").strip() or None
    initial_watch_summary = {
        "resource_count": sum(len(it.get("resources") or []) for it in items),
        "completed_resources": 0,
        "watched_percent": 0,
        "last_watched_at": None,
        "last_resource_id": None,
        "last_resource_title": None,
        "last_item_id": None,
    }
    commit_payload = {
        "user_id": str(user.id),
        "title": f"Study plan · {role_label}",
        "target_skill": str((items[0].get("metadata") or {}).get("requirement") or "") or None,
        "description": (
            "Study plan from ATS requirements not established in this resume check. "
            "Suggested searches and lessons are listed per step; access conditions may vary."
        ),
        "source_type": "ats_analysis",
        "source_id": str(analysis["id"]),
        "source_snapshot": source_snapshot,
        "algorithm_version": algorithm_version,
        "status": "active",
        "progress_percent": 0,
        "watch_summary": initial_watch_summary,
        "request_fingerprint": compute_request_fingerprint({"source_analysis_id": str(analysis["id"]), "items": [it.get("title") for it in items]}),
        "idempotency_key": idempotency_key,
        "progress_contract_version": "v2",
        "updated_at": utc_now(),
        "items": [
            {
                "title": item.get("title"),
                "objective": item.get("objective"),
                "difficulty": item.get("difficulty"),
                "estimated_minutes": item.get("estimated_minutes"),
                "item_type": item.get("item_type") or "skill_gap",
                "metadata": item.get("metadata") if isinstance(item.get("metadata"), dict) else {},
                "status": "pending",
                "progress_percent": 0,
                "item_order": item.get("position") or idx,
                "resources": [
                    {**res, **empty_watch_fields()}
                    for res in (item.get("resources") or [])
                ],
            }
            for idx, item in enumerate(items, start=1)
        ],
    }
    committed = client.rpc("learning_commit_generated_path", {"p_payload": commit_payload})
    if isinstance(committed, dict) and committed.get("idempotency_mismatch"):
        raise ApiError(409, "idempotency_payload_mismatch", "Idempotency key already used with different request content.")
    if not isinstance(committed, dict) or not isinstance(committed.get("path"), dict):
        raise ApiError(500, "learning_path_commit_failed", "Study plan could not be committed atomically.")
    path = committed["path"]
    if committed.get("idempotent_replay"):
        replayed = get_learning(UUID(str(path["id"])), user, settings)
        return {
            **replayed,
            "idempotent_replay": True,
            "crew": generated.get("crew"),
            "grounding": {
                "source": "completed_ats_analysis",
                "analysis_id": str(analysis["id"]),
                "policy": (
                    "youtube_api_or_search_plus_educational_article_search_"
                    "no_invented_video_ids_or_article_urls"
                ),
            },
        }
    stored_items = []
    for item in committed.get("items") or []:
        row = dict(item)
        row["learning_resources"] = [with_watch_defaults(r) for r in (row.get("learning_resources") or [])]
        row["watch_percent"] = item_percent(row)
        stored_items.append(row)
    rollup = path_rollup(stored_items)
    path["progress_percentage"] = rollup["progress_percentage"]
    path["watch_summary"] = rollup["watch_summary"]
    return {
        **path,
        "idempotent_replay": False,
        "items": stored_items,
        "item_count": len(stored_items),
        "algorithm_version": algorithm_version,
        "source_snapshot": source_snapshot,
        "crew": generated.get("crew"),
        "grounding": {
            "source": "completed_ats_analysis",
            "analysis_id": str(analysis["id"]),
            "policy": (
                "youtube_api_or_search_plus_educational_article_search_"
                "no_invented_video_ids_or_article_urls"
            ),
        },
    }


@router.patch("/learning-paths/{path_id}/items/{item_id}")
def update_learning_item(
    path_id: UUID,
    item_id: UUID,
    payload: LearningItemProgressPatch,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    path_row = owned_row(client, "learning_paths", path_id, user)
    contract_version = str(path_row.get("progress_contract_version") or "v2")
    item = (
        client.table("learning_items")
        .select("*")
        .eq("id", str(item_id))
        .eq("learning_path_id", str(path_id))
        .eq("user_id", str(user.id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not item:
        raise ApiError(404, "learning_item_not_found", "The learning item was not found.")
    now = utc_now()
    resources = (
        client.table("learning_resources")
        .select("*")
        .eq("learning_item_id", str(item_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    next_status = payload.status or str(item[0].get("status") or "pending")
    if payload.is_skipped:
        next_status = "pending"
    if next_status == "completed" and payload.status == "completed":
        for resource in resources:
            completed = complete_resource(resource, now=now)
            client.table("learning_resources").update(watch_fields_for_write(completed)).eq(
                "id", str(resource.get("id"))
            ).eq("user_id", str(user.id)).execute()
    item_patch: dict[str, Any] = {}
    if payload.status is not None or payload.is_skipped is not None:
        item_patch["status"] = next_status
        item_patch["completed_at"] = now if next_status == "completed" else None
        item_patch["watch_percent"] = 100 if next_status == "completed" else (item_percent({"learning_resources": resources}) if next_status != "pending" else 0)
    if payload.practice_completed is not None:
        item_patch["practice_completed"] = payload.practice_completed
        item_patch["practice_completed_at"] = now if payload.practice_completed else None
    if payload.self_check_completed is not None:
        item_patch["self_check_completed"] = payload.self_check_completed
    if payload.is_skipped is not None:
        item_patch["is_skipped"] = payload.is_skipped
    if payload.familiarity_reported is not None:
        item_patch["familiarity_reported"] = payload.familiarity_reported
    if not item_patch:
        item_patch["status"] = next_status
    updated_result = client.table("learning_items").update(item_patch).eq("id", str(item_id)).eq("user_id", str(user.id)).execute()
    updated = _first_row(updated_result) or {**item[0], **item_patch}
    all_items = (
        client.table("learning_items")
        .select("*")
        .eq("learning_path_id", str(path_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    item_ids = [str(row.get("id")) for row in all_items if row.get("id")]
    by_item = _load_learning_resources_for_items(client, user, item_ids)
    attached = []
    for row in all_items:
        packed = dict(row)
        packed["learning_resources"] = by_item.get(str(row.get("id")), [])
        if str(row.get("id")) == str(item_id):
            packed.update(item_patch)
            if payload.status == "completed":
                packed["learning_resources"] = [complete_resource(r, now=now) for r in packed["learning_resources"]]
        packed["watch_percent"] = 100 if packed.get("status") == "completed" else item_percent(packed)
        attached.append(packed)
    rollup = _persist_path_rollup(client, user, str(path_id), attached, contract_version=contract_version)
    return {**updated, "progress_percentage": rollup["progress_percentage"], "watch_summary": rollup["watch_summary"]}


@router.patch("/learning-paths/{path_id}/resources/{resource_id}")
def update_learning_resource_progress(
    path_id: UUID,
    resource_id: UUID,
    payload: LearningResourceProgressPatch,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Persist accurate watch/read progress atomically via row-locked RPC."""
    client = client_for(settings, user)
    path_row = owned_row(client, "learning_paths", path_id, user)
    res_row = owned_row(client, "learning_resources", resource_id, user)
    has_video_telemetry = (
        payload.position_seconds is not None
        or payload.duration_seconds is not None
        or payload.watched_ranges is not None
    )
    if has_video_telemetry and not is_exact_video_resource(res_row):
        raise ApiError(
            422,
            "invalid_resource_telemetry",
            "Playback telemetry is only supported for specific playable video resources.",
        )
    res_meta = res_row.get("metadata") if isinstance(res_row.get("metadata"), dict) else {}
    current_gen = int(res_meta.get("progress_generation") or 0)
    if payload.progress_generation is None:
        if current_gen > 0:
            raise ApiError(
                409,
                "stale_progress_update",
                "This progress update is older than the latest reset on this resource.",
            )
    elif payload.progress_generation > current_gen:
        raise ApiError(
            409,
            "progress_generation_mismatch",
            "This progress update names a generation that has not been issued.",
        )
    elif payload.progress_generation < current_gen:
        raise ApiError(
            409,
            "stale_progress_update",
            "This progress update is older than the latest reset on this resource.",
        )
    contract_version = str(path_row.get("progress_contract_version") or "v2")
    rpc_payload = {
        "user_id": str(user.id),
        "path_id": str(path_id),
        "resource_id": str(resource_id),
        **payload.model_dump(exclude_unset=True),
    }
    try:
        updated_raw = client.rpc("learning_record_resource_progress", {"p_payload": rpc_payload})
    except ApiError as exc:
        detail_text = str(exc.detail or "").lower()
        if "invalid_resource_telemetry" in detail_text:
            raise ApiError(422, "invalid_resource_telemetry", "Playback telemetry is only supported for specific playable video resources.") from exc
        if "progress_generation_mismatch" in detail_text:
            raise ApiError(409, "progress_generation_mismatch", "This progress update names a generation that has not been issued.") from exc
        if "stale_progress_update" in detail_text:
            raise ApiError(409, "stale_progress_update", "This progress update is older than the latest reset on this resource.") from exc
        raise
    if not isinstance(updated_raw, dict):
        raise ApiError(500, "learning_progress_failed", "Resource progress could not be recorded.")
    updated_resource = with_watch_defaults(updated_raw)
    item_id = str(updated_resource.get("learning_item_id") or "")
    now = utc_now()

    all_items = (
        client.table("learning_items")
        .select("*")
        .eq("learning_path_id", str(path_id))
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    item_ids = [str(row.get("id")) for row in all_items if row.get("id")]
    by_item = _load_learning_resources_for_items(client, user, item_ids)
    by_item[item_id] = [
        updated_resource if str(row.get("id")) == str(resource_id) else row
        for row in (by_item.get(item_id) or [updated_resource])
    ]
    attached: list[dict[str, Any]] = []
    current_item: dict[str, Any] | None = None
    for row in all_items:
        packed = dict(row)
        packed["learning_resources"] = by_item.get(str(row.get("id")), [])
        packed["watch_percent"] = item_percent(packed)
        if contract_version != "v3":
            packed["status"] = item_status_from_percent(packed["watch_percent"])
            if packed["status"] != row.get("status"):
                client.table("learning_items").update({
                    "status": packed["status"],
                    "watch_percent": packed["watch_percent"],
                    "completed_at": now if packed["status"] == "completed" else None,
                }).eq("id", str(row.get("id"))).eq("user_id", str(user.id)).execute()
        elif packed["watch_percent"] != row.get("watch_percent"):
            client.table("learning_items").update({
                "watch_percent": packed["watch_percent"],
            }).eq("id", str(row.get("id"))).eq("user_id", str(user.id)).execute()
        attached.append(packed)
        if str(row.get("id")) == item_id:
            current_item = packed
    rollup = _persist_path_rollup(client, user, str(path_id), attached, contract_version=contract_version)
    return {
        **updated_resource,
        "item_status": (current_item or {}).get("status"),
        "item_watch_percent": (current_item or {}).get("watch_percent"),
        "progress_percentage": rollup["progress_percentage"],
        "watch_summary": rollup["watch_summary"],
    }

