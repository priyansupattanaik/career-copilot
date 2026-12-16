import copy
import uuid
from datetime import UTC, datetime
from difflib import SequenceMatcher
from typing import Any

from app.agents.providers import GroqClient, NvidiaClient
from app.agents.registry import agents_status
from app.api.schemas import ResumeImprovementCreate, ResumeSuggestionDecision
from app.core.config import Settings
from app.core.errors import ApiError
from app.database.repository import owned_row, write_activity
from app.features.auth.service import CurrentUser
from app.features.ats.confirmed_sources import confirm_source, resume_metadata
from app.features.document_parsing.service import DOCX_MIME, sha256_bytes
from app.features.resume_improvement.agents.crew import (
    crew_capability,
    run_resume_improvement_crew,
)
from app.features.resume_management.deterministic_improvements import (
    generate_deterministic_improvements,
)
from app.features.resume_management.evidence import ResumeBlock, build_blocks, evidence_bundle
from app.features.resume_management.exports import render_docx
from app.features.resume_management.improvement_repository import (
    completed_analysis,
    confirmed_jd,
    confirmed_version,
    create_run,
    get_run,
    get_suggestion,
    insert_suggestions,
    list_run_suggestions,
    now_iso,
    update_run,
)
from app.features.resume_management.validation import is_source_stale, validate_suggestion


def capabilities(settings: Settings) -> dict[str, Any]:
    from app.agents.providers.routing import preferred_llm_provider, preferred_llm_providers

    provider = NvidiaClient(settings).capability()
    groq = GroqClient(settings).capability()
    status = agents_status(settings)
    crew = crew_capability(settings)
    preferred = preferred_llm_provider(settings)
    ordered = preferred_llm_providers(settings)
    selected_model = (
        groq.get("model")
        if preferred == "groq" and groq.get("configured")
        else provider.get("model")
        if provider.get("configured")
        else groq.get("model")
    )
    enabled = bool(getattr(settings, "ai_resume_improvement_enabled", False))
    return {
        "nvidia_configured": provider["configured"] and enabled,
        "selected_model": selected_model if enabled else None,
        "preferred_provider": preferred,
        "provider_order": ordered if enabled else [],
        "improvement_available": bool(ordered) and enabled,
        "ai_feature_enabled": enabled,
        "export_formats": ["pdf", "docx"],
        "ats_context_available": True,
        "manual_editing_available": False,
        "groq_configured": groq.get("configured") and enabled,
        "groq_model": groq.get("model") if enabled else None,
        "agents": status["agents"],
        "agent_count": status["agent_count"],
        "crew": crew,
        "orchestration": "crewai_compatible_sequential",
    }
async def generate_improvements(
    client, settings: Settings, user: CurrentUser, payload: ResumeImprovementCreate
) -> dict[str, Any]:
    stage2_fn = getattr(settings, "is_user_allowed_for_stage2", None)
    stage2_allowed = bool(stage2_fn(str(user.id))) if callable(stage2_fn) else True
    if not getattr(settings, "ai_resume_improvement_enabled", False) or not stage2_allowed:
        raise ApiError(
            503,
            "ai_feature_disabled",
            "AI resume improvements are currently disabled. Manual editing and export remain available.",
        )
    version = confirmed_version(client, payload.resume_version_id, user)
    blocks, _, context = evidence_bundle(version.get("structured_content") or {}, list(payload.section_keys))
    selected = context["selected_blocks"]
    if not selected:
        raise ApiError(
            422, "no_supported_source_blocks", "The selected sections contain no confirmed source blocks."
        )
    if sum(len(item["text"]) for item in selected) > settings.improvement_max_source_chars:
        raise ApiError(413, "improvement_source_too_large", "Select fewer or smaller resume sections.")
    jd = confirmed_jd(client, payload.job_description_id, user) if payload.job_description_id else None
    ats_evidence: list[dict[str, Any]] = []
    if payload.ats_analysis_id:
        analysis, ats_rows = completed_analysis(client, payload.ats_analysis_id, user)
        if analysis["resume_version_id"] != str(payload.resume_version_id):
            raise ApiError(
                409, "ats_resume_mismatch", "The selected ATS evidence belongs to a different resume version."
            )
        ats_evidence = [
            {
                "requirement": row.get("requirement_text"),
                "match_status": row.get("match_status"),
                "resume_evidence": row.get("resume_evidence_text"),
            }
            for row in ats_rows
        ]
    from app.agents.providers.routing import preferred_llm_provider

    active_provider = preferred_llm_provider(settings)
    active_model = (settings.groq_model if active_provider == "groq" else settings.nvidia_model) or "unconfigured"
    run = create_run(
        client,
        user,
        {
            "resume_version_id": str(payload.resume_version_id),
            "job_description_id": str(payload.job_description_id) if payload.job_description_id else None,
            "ats_analysis_id": str(payload.ats_analysis_id) if payload.ats_analysis_id else None,
            "status": "pending",
            "provider": active_provider,
            "model": active_model,
            "prompt_version": settings.nvidia_prompt_version,
            "requested_sections": list(payload.section_keys),
        },
    )
    try:
        update_run(client, run["id"], user, {"status": "generating"})
        context["job_description"] = (
            {
                "structured_content": jd.get("structured_content") or {},
                "text": (jd.get("raw_text") or "")[: settings.improvement_max_jd_chars],
            }
            if jd
            else None
        )
        context["ats_evidence"] = ats_evidence
        from dataclasses import asdict
        context["_blocks"] = [asdict(b) for b in blocks]
        result, crew_audit = await run_resume_improvement_crew(
            settings,
            context,
            allowed_sections=set(payload.section_keys),
        )
        update_run(client, run["id"], user, {"status": "validating"})
        block_map = {block.block_id: block for block in blocks}
        stored: list[dict[str, Any]] = []
        blocked = 0
        fallback_used = False
        candidate_suggestions = list(result.suggestions)
        if not candidate_suggestions:
            jd_raw = (jd.get("raw_text") or "")[: settings.improvement_max_jd_chars] if jd else None
            candidate_suggestions = generate_deterministic_improvements(
                blocks,
                set(payload.section_keys),
                jd_text=jd_raw,
            )
            fallback_used = bool(candidate_suggestions)
        for suggestion in candidate_suggestions:
            validation = validate_suggestion(suggestion, block_map, set(payload.section_keys))
            if validation.status == "blocked":
                blocked += 1
                continue
            stored.append(
                {
                    "user_id": str(user.id),
                    "run_id": run["id"],
                    "analysis_id": str(payload.ats_analysis_id) if payload.ats_analysis_id else None,
                    "resume_version_id": str(payload.resume_version_id),
                    "section_key": suggestion.section_key,
                    "source_block_id": suggestion.source_block_id,
                    "source_text_hash": validation.source_hash,
                    "original_text": suggestion.source_text,
                    "suggested_text": suggestion.proposed_text,
                    "reason": suggestion.reason,
                    "suggestion_type": suggestion.suggestion_type,
                    "evidence_references": suggestion.evidence_references,
                    "validation_status": validation.status,
                    "validation_issues": validation.issues,
                    "decision": "pending",
                }
            )
        suggestions = insert_suggestions(client, stored)
        crew_received = len(result.suggestions)
        rejection_reasons: list[dict[str, Any]] = []
        for task in crew_audit.tasks:
            if task.name == "validate_suggestions" and isinstance(task.output, dict):
                crew_received = int(task.output.get("received") or crew_received)
                if isinstance(task.output.get("issues"), list):
                    rejection_reasons = task.output["issues"]
        summary = {
            "received": crew_received,
            "available": len(suggestions),
            "blocked": max(0, crew_received - len(suggestions)) if not fallback_used else crew_received,
            "fallback_used": fallback_used,
            "rejection_reasons": rejection_reasons[:20],
            "orchestration": crew_audit.runtime,
            "crew_process": crew_audit.process,
            "crew_tasks": [
                {"name": t.name, "status": t.status, "agent": t.agent_role} for t in crew_audit.tasks
            ],
        }
        run = update_run(
            client,
            run["id"],
            user,
            {"status": "completed", "validation_summary": summary, "completed_at": now_iso()},
        )
        crew_meta = {
            "runtime": crew_audit.runtime,
            "process": crew_audit.process,
            "tasks": summary["crew_tasks"],
            "message": crew_audit.message,
        }
        if not suggestions:
            return {
                "run": run,
                "suggestions": [],
                "message": "No safe improvements were generated from the available evidence.",
                "crew": crew_meta,
            }
        return {"run": run, "suggestions": suggestions, "crew": crew_meta}
    except ApiError as exc:
        update_run(
            client, run["id"], user, {"status": "failed", "error_code": exc.code, "completed_at": now_iso()}
        )
        raise
    except Exception as exc:
        update_run(
            client,
            run["id"],
            user,
            {"status": "failed", "error_code": "improvement_failed", "completed_at": now_iso()},
        )
        raise ApiError(
            500, "improvement_failed", "The resume improvement request could not be completed."
        ) from exc
def decide_suggestion(
    client, user: CurrentUser, suggestion_id: str, payload: ResumeSuggestionDecision
) -> dict[str, Any]:
    suggestion = get_suggestion(client, suggestion_id, user)
    if suggestion.get("validation_status") not in {"passed", "warning"}:
        raise ApiError(409, "suggestion_not_selectable", "This suggestion cannot be selected.")
    issues = list(suggestion.get("validation_issues") or [])
    if payload.decision == "edited" and "candidate_entered_confirmed" not in issues:
        issues.append("candidate_entered_confirmed")
    values = {
        "decision": payload.decision,
        "candidate_text": payload.candidate_text if payload.decision == "edited" else None,
        "decided_at": None if payload.decision == "pending" else now_iso(),
        "validation_issues": issues,
    }
    return (
        client.table("resume_suggestions")
        .update(values)
        .eq("id", suggestion_id)
        .eq("user_id", str(user.id))
        .execute()
        .data[0]
    )
def _replace_block(structured: dict[str, Any], block: ResumeBlock, value: str) -> None:
    section = (structured.get("sections") or {}).get(block.section_key)
    if not isinstance(section, list):
        raise ApiError(409, "stale_resume_version", "The resume structure changed. Regenerate suggestions.")
    index = block.line_index if 0 <= block.line_index < len(section) else int(block.block_id.rsplit("-", 1)[1]) - 1
    if index < 0 or index >= len(section):
        raise ApiError(409, "stale_resume_version", "The resume structure changed. Regenerate suggestions.")
    section[index] = value
def _plain_text(structured: dict[str, Any]) -> str:
    values = [str(item) for item in structured.get("unclassified_blocks") or []]
    for section, lines in (structured.get("sections") or {}).items():
        values.append(str(section).replace("_", " ").title())
        values.extend(str(line) for line in lines if str(line).strip())
    return "\n".join(values).strip()
def _merge_structured_preserve_identity(
    source: dict[str, Any], incoming: dict[str, Any]
) -> dict[str, Any]:
    if not isinstance(incoming.get("sections"), dict):
        raise ApiError(422, "invalid_resume_structure", "The resume must contain structured sections.")
    source_sections = source.get("sections") if isinstance(source.get("sections"), dict) else {}
    incoming_sections = incoming.get("sections") or {}
    merged_sections: dict[str, Any] = {}
    for key in list(source_sections.keys()) + [
        k for k in incoming_sections.keys() if k not in source_sections
    ]:
        if key in incoming_sections:
            value = incoming_sections[key]
            lines = [str(item).strip() for item in value] if isinstance(value, list) else [str(value).strip()]
            lines = [line for line in lines if line]
            if lines:
                merged_sections[key] = lines
        elif key in source_sections:
            merged_sections[key] = source_sections[key]
    unclassified = incoming.get("unclassified_blocks")
    if not isinstance(unclassified, list):
        unclassified = source.get("unclassified_blocks") or []
    unclassified = [str(item).strip() for item in unclassified if str(item).strip()]
    return {
        "schema_version": incoming.get("schema_version")
        or source.get("schema_version")
        or "resume-extraction-v1",
        "sections": merged_sections,
        "unclassified_blocks": unclassified,
        "warnings": source.get("warnings") or [],
    }
def update_existing_resume_content(
    client,
    user: CurrentUser,
    source_version_id: str,
    structured_content: dict[str, Any],
    *,
    change_metadata: dict[str, Any] | None = None,
    improvement_run_id: str | None = None,
) -> dict[str, Any]:
    source = confirmed_version(client, source_version_id, user)
    merged = _merge_structured_preserve_identity(source.get("structured_content") or {}, structured_content)
    if merged == (source.get("structured_content") or {}):
        raise ApiError(409, "resume_unchanged", "Make a change before saving the existing resume.")
    prior_meta = source.get("change_metadata") if isinstance(source.get("change_metadata"), dict) else {}
    meta = {
        **prior_meta,
        **(change_metadata or {}),
        "in_place_edit": True,
        "candidate_confirmed": True,
        "content_edited_at": datetime.now(UTC).isoformat(),
        "edited_from_version_id": source["id"],
        "resume_id": source["resume_id"],
    }
    values: dict[str, Any] = {
        "structured_content": merged,
        "plain_text": _plain_text(merged),
        "extraction_status": "confirmed",
        "candidate_confirmed_at": datetime.now(UTC).isoformat(),
        "change_metadata": meta,
        "source_type": "edited",
    }
    if improvement_run_id:
        values["improvement_run_id"] = improvement_run_id
    rows = (
        client.table("resume_versions")
        .update(values)
        .eq("id", source["id"])
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    if not rows:
        raise ApiError(500, "resume_version_update_failed", "The existing resume could not be updated.")
    record = rows[0]
    # In-place content changes keep the same version id; drop related analyses so
    # the next ATS run cannot return a stale score keyed only on version+JD ids.
    try:
        analyses = (
            client.table("ats_analyses")
            .select("id")
            .eq("user_id", str(user.id))
            .eq("resume_version_id", str(record["id"]))
            .execute()
            .data
            or []
        )
        if any(row.get("id") for row in analyses):
            # One delete. The evidence foreign key cascades inside that statement.
            client.table("ats_analyses").delete().eq("user_id", str(user.id)).eq(
                "resume_version_id", str(record["id"])
            ).execute()
    except Exception as exc:
        # Fail closed: success with stale ATS evidence is worse than a hard error.
        raise ApiError(
            503,
            "ats_invalidation_failed",
            "Resume content was updated but related ATS analyses could not be cleared. Retry the update.",
        ) from exc
    write_activity(
        client,
        user,
        "resume_version_updated",
        "Existing resume updated in place",
        "resume_version",
        record["id"],
    )
    return record
def apply_suggestions(
    client,
    settings: Settings,
    user: CurrentUser,
    run_id: str,
    *,
    apply_mode: str = "in_place",
) -> dict[str, Any]:
    run = get_run(client, run_id, user)
    if run.get("status") != "completed":
        raise ApiError(409, "run_not_completed", "Only a completed improvement run can be applied.")
    source = confirmed_version(client, run["resume_version_id"], user)
    suggestions = [
        item
        for item in list_run_suggestions(client, run_id, user)
        if (item.get("decision") or item.get("status")) in {"accepted", "edited"}
    ]
    if not suggestions:
        raise ApiError(
            409,
            "no_approved_suggestions",
            "Accept or edit at least one suggestion before applying changes.",
        )
    if any(not item.get("source_block_id") or not item.get("source_text_hash") for item in suggestions):
        raise ApiError(
            409,
            "stale_resume_version",
            "One or more suggestions are missing source block metadata. Regenerate suggestions.",
        )
    if len({item["source_block_id"] for item in suggestions}) != len(suggestions):
        raise ApiError(
            409, "conflicting_suggestions", "Choose only one approved change for each source block."
        )
    block_map = {block.block_id: block for block in build_blocks(source["structured_content"])}
    updated = copy.deepcopy(source["structured_content"])
    for suggestion in suggestions:
        block = block_map.get(suggestion["source_block_id"])
        if not block or is_source_stale(suggestion["source_text_hash"], block.text):
            client.table("resume_suggestions").update({"status": "stale"}).eq(
                "id", suggestion["id"]
            ).eq("user_id", str(user.id)).execute()
            raise ApiError(409, "stale_resume_version", "The source resume changed. Regenerate suggestions.")
        decision = suggestion.get("decision") or suggestion.get("status")
        replacement = (
            suggestion.get("candidate_text") or suggestion["suggested_text"]
            if decision == "edited"
            else suggestion["suggested_text"]
        )
        _replace_block(updated, block, replacement)
    applied_meta = {
        "applied_suggestion_ids": [item["id"] for item in suggestions],
        "candidate_confirmed_edit_ids": [
            item["id"]
            for item in suggestions
            if (item.get("decision") or item.get("status")) == "edited"
        ],
        "improvement_run_id": run_id,
    }
    if apply_mode != "new_version":
        record = update_existing_resume_content(
            client,
            user,
            source["id"],
            updated,
            change_metadata=applied_meta,
            improvement_run_id=run_id,
        )
        if settings.ats_confirmed_sources_enabled:
            resume = owned_row(client, "resumes", source["resume_id"], user)
            record = confirm_source(
                client,
                user,
                "resume",
                record,
                resume_metadata(resume, record),
                str(record.get("candidate_confirmed_at") or datetime.now(UTC).isoformat()),
            )
        return {
            "resume_version": record,
            "applied_suggestion_ids": [item["id"] for item in suggestions],
            "apply_mode": "in_place",
        }
    count = (
        client.table("resume_versions")
        .select("id", count="exact", head=True)
        .eq("resume_id", source["resume_id"])
        .execute()
        .count
        or 0
    )
    version_id = str(uuid.uuid4())
    version_number = count + 1
    content = render_docx(updated)
    path = f"{user.id}/resumes/{source['resume_id']}/versions/{version_id}/{uuid.uuid4()}.docx"
    try:
        client.storage.from_(settings.document_bucket).upload(
            path, content, {"content-type": DOCX_MIME, "upsert": "false"}
        )
        record = (
            client.table("resume_versions")
            .insert(
                {
                    "id": version_id,
                    "resume_id": source["resume_id"],
                    "user_id": str(user.id),
                    "version_number": version_number,
                    "source_type": "edited",
                    "original_filename": source.get("original_filename") or f"resume-v{version_number}.docx",
                    "storage_path": path,
                    "mime_type": DOCX_MIME,
                    "size_bytes": len(content),
                    "sha256": sha256_bytes(content),
                    "plain_text": _plain_text(updated),
                    "structured_content": updated,
                    "extraction_status": "confirmed",
                    "candidate_confirmed_at": datetime.now(UTC).isoformat(),
                    "created_from_version_id": source["id"],
                    "improvement_run_id": run_id,
                    "change_metadata": {**applied_meta, "in_place_edit": False},
                }
            )
            .execute()
            .data[0]
        )
    except Exception as exc:
        try:
            client.storage.from_(settings.document_bucket).remove([path])
        except Exception:
            pass
        raise ApiError(
            500, "resume_version_create_failed", "The improved resume version could not be created."
        ) from exc
    if settings.ats_confirmed_sources_enabled:
        resume = owned_row(client, "resumes", source["resume_id"], user)
        record = confirm_source(
            client,
            user,
            "resume",
            record,
            resume_metadata(resume, record),
            str(record.get("candidate_confirmed_at") or datetime.now(UTC).isoformat()),
        )
    write_activity(
        client,
        user,
        "resume_version_created",
        "Improved resume version created",
        "resume_version",
        version_id,
    )
    return {
        "resume_version": record,
        "applied_suggestion_ids": [item["id"] for item in suggestions],
        "apply_mode": "new_version",
    }
def compare_versions(client, user: CurrentUser, left_id: str, right_id: str) -> dict[str, Any]:
    left = owned_row(client, "resume_versions", left_id, user)
    right = owned_row(client, "resume_versions", right_id, user)
    if left["resume_id"] != right["resume_id"]:
        raise ApiError(409, "resume_mismatch", "Versions must belong to the same resume.")
    left_blocks = {block.block_id: block for block in build_blocks(left["structured_content"])}
    right_blocks = {block.block_id: block for block in build_blocks(right["structured_content"])}
    changes = []
    for block_id in sorted(set(left_blocks) | set(right_blocks)):
        before = left_blocks.get(block_id)
        after = right_blocks.get(block_id)
        before_text, after_text = before.text if before else "", after.text if after else ""
        if before_text == after_text:
            status = "unchanged"
        elif not before_text:
            status = "added"
        elif not after_text:
            status = "removed"
        else:
            status = "modified"
        changes.append(
            {
                "block_id": block_id,
                "section_key": (after or before).section_key,
                "status": status,
                "before": before_text,
                "after": after_text,
                "similarity": round(SequenceMatcher(None, before_text, after_text).ratio(), 3),
            }
        )
    return {"source_version": left, "target_version": right, "changes": changes}
