"""Resume-check history."""
import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.schemas import (
    AtsAnalysisCreate,
)
from app.api.support import (
    utc_now,
)
from app.core.config import Settings, get_settings
from app.core.errors import ApiError
from app.database.repository import (
    client_for,
    owned_row,
    sort_rows_by_recency,
    write_activity,
)
from app.features.ats.agents import evaluate_ats_domain_gate, generate_ats_improvement_brief
from app.features.ats.ats_score import (
    CONFIRMED_ALGORITHM_VERSIONS,
    ats_source_fingerprint,
    evidence_match_status,
    score_resume,
    verify_confirmed_score,
)
from app.features.ats.confirmed_sources import (
    content_hash, read_revision, require_current_revision, revision_summary, reviewed_revision_rows,
)
from app.features.auth.service import (
    CurrentUser,
    get_current_user,
)

router = APIRouter()
logger = logging.getLogger(__name__)
# A confirmed comparison persists in one request. Provider calls are capped at
# 12 seconds, so a processing row older than 15 minutes is abandoned rather than
# an active run. The database rejects a shorter lease.
PROCESSING_LEASE = timedelta(minutes=15)


def _is_conflict(exc: Exception) -> bool:
    return isinstance(exc, ApiError) and (
        exc.code == "database_conflict" or (isinstance(exc.details, dict) and exc.details.get("code") == "23505")
    )


def _postgres_code(exc: Exception) -> str:
    """Best-effort SQLSTATE for a wrapped database error, without guessing."""
    details = getattr(exc, "details", None)
    if isinstance(details, dict) and details.get("code"):
        return str(details["code"])
    message = str(exc or "")
    for sqlstate in ("23503", "23505", "42501", "42P01", "42703", "42883"):
        if sqlstate in message:
            return sqlstate
    return ""


def _source_deleted(source: str) -> ApiError:
    """A confirmed source disappeared mid-run: a client-state conflict, not an outage."""
    label = "resume" if source == "resume_version" else "job description"
    return ApiError(
        409,
        "ats_source_deleted",
        f"The {label} for this check was deleted. Choose an available {label} and run the check again.",
        details={"source": source},
    )


def _missing_source(client, user: CurrentUser, resume_version_id: Any, job_description_id: Any) -> str | None:
    """Return the authoritative source that no longer exists for this owner.

    A failed lookup itself (for example, the database is down) returns None so a
    genuine outage stays a 503 and is never reported as a deleted source.
    """
    for source, table, identifier in (
        ("resume_version", "resume_versions", resume_version_id),
        ("job_description", "job_descriptions", job_description_id),
    ):
        try:
            rows = (
                client.table(table).select("id")
                .eq("id", str(identifier))
                .eq("user_id", str(user.id))
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:
            return None
        if not rows:
            return source
    return None


def _discard_processing(client, user: CurrentUser, analysis_id: Any) -> None:
    """Remove a processing row whose sources are gone, so no partial report remains."""
    try:
        client.table("ats_analyses").delete().eq("id", str(analysis_id)).eq(
            "user_id", str(user.id)
        ).eq("status", "processing").execute()
    except Exception:
        logger.warning("ats_discard_processing_failed analysis_id=%s", analysis_id)


def _abandon_legacy(client, user: CurrentUser, analysis_id: Any) -> None:
    """Compensate a failed legacy report: no evidence may survive a failure.

    The confirmed-source path commits through one database function. The
    legacy path inserts evidence before it completes, so it needs a stated
    compensation. The function is the same one the confirmed path uses; when it
    is unavailable the evidence is deleted first and the row is marked failed.
    """
    try:
        client.rpc(
            "ats_abandon_processing",
            {
                "p_analysis_id": str(analysis_id),
                "p_user_id": str(user.id),
                "p_error_code": "ats_persistence_failed",
                "p_error_message": "Scoring could not be persisted.",
            },
        ).execute()
        return
    except Exception:
        logger.warning("ats_abandon_rpc_failed analysis_id=%s", analysis_id)
    try:
        client.table("ats_evidence").delete().eq("analysis_id", str(analysis_id)).eq(
            "user_id", str(user.id)
        ).execute()
    except Exception:
        logger.exception("ats_legacy_evidence_cleanup_failed analysis_id=%s", analysis_id)
    try:
        client.table("ats_analyses").update(
            {
                "status": "failed",
                "breakdown": {
                    "error_code": "ats_persistence_failed",
                    "error_message": "Scoring could not be persisted.",
                },
            }
        ).eq("id", str(analysis_id)).eq("user_id", str(user.id)).eq(
            "status", "processing"
        ).execute()
    except Exception:
        logger.exception("ats_mark_failed_also_failed analysis_id=%s", analysis_id)


def _started_at(row: dict[str, Any]) -> datetime | None:
    raw = row.get("started_at") or row.get("created_at")
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=UTC)
    if not isinstance(raw, str) or not raw:
        return None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _within_lease(row: dict[str, Any], now: datetime) -> bool:
    started = _started_at(row)
    if started is None:
        return True
    return now - started < PROCESSING_LEASE


def _pair_rows(client, user: CurrentUser, revision_pair: dict[str, str]) -> list[dict[str, Any]]:
    return (
        client.table("ats_analyses").select("*")
        .eq("user_id", str(user.id))
        .eq("resume_source_revision_id", revision_pair["resume_source_revision_id"])
        .eq("job_source_revision_id", revision_pair["job_source_revision_id"])
        .execute()
        .data
        or []
    )


def _completed_for_pair(client, user: CurrentUser, revision_pair: dict[str, str]) -> dict[str, Any] | None:
    completed = [row for row in _pair_rows(client, user, revision_pair) if row.get("status") == "completed"]
    if not completed:
        return None
    return sort_rows_by_recency(completed, desc=True, preferred="completed_at")[0]


def _expire_abandoned(client, user: CurrentUser) -> None:
    client.rpc(
        "ats_expire_abandoned_processing",
        {"p_user_id": str(user.id), "p_lease_seconds": int(PROCESSING_LEASE.total_seconds())},
    )


def _in_progress() -> ApiError:
    return ApiError(
        409,
        "ats_analysis_in_progress",
        "This comparison is already running. Wait for it to finish, then open the report or try again.",
    )

def _unavailable_resume_payload(
    *,
    resume_id: Any = None,
    title: str = "Resume unavailable",
    original_filename: Any = None,
    version_number: Any = None,
    created_at: Any = None,
) -> dict[str, Any]:
    return {
        "id": resume_id,
        "title": title,
        "original_filename": original_filename,
        "version_number": version_number,
        "created_at": created_at,
        "unavailable": True,
    }


def _unavailable_job_payload() -> dict[str, Any]:
    return {
        "id": None,
        "title": "Job description unavailable",
        "company": None,
        "role_title": None,
        "input_type": None,
        "original_filename": None,
        "created_at": None,
        "unavailable": True,
    }


def _is_revision_analysis(analysis: dict[str, Any]) -> bool:
    breakdown = analysis.get("breakdown") or analysis.get("score_breakdown")
    return isinstance(breakdown, dict) and breakdown.get("algorithm_version") in CONFIRMED_ALGORITHM_VERSIONS


def _analysed_revision(client, user, analysis: dict[str, Any], kind: str) -> dict[str, Any] | None:
    id_key, ref_key = (
        ("resume_version_id", "resume_source_revision_id") if kind == "resume"
        else ("job_description_id", "job_source_revision_id")
    )
    try:
        revision = read_revision(client, user, kind, str(analysis.get(id_key)), analysis.get(ref_key))
        if kind == "resume":
            resume = owned_row(client, "resumes", revision["content"]["metadata"]["id"], user)
            if resume.get("deleted_at"):
                return None
        return revision
    except ApiError as exc:
        if exc.status_code in (404, 409):
            return None
        raise


def _immutable_source_view(client, user, analysis: dict[str, Any], include_parsed: bool) -> dict[str, Any]:
    resume = _analysed_revision(client, user, analysis, "resume")
    job = _analysed_revision(client, user, analysis, "jd")
    analysis["resume"] = resume["content"]["metadata"] if resume else _unavailable_resume_payload()
    analysis["job_description"] = job["content"]["metadata"] if job else _unavailable_job_payload()
    analysis["source_integrity"] = {
        **((analysis.get("breakdown") or {}).get("source_integrity") or {}),
        "resume_available": resume is not None,
        "job_description_available": job is not None,
    }
    if include_parsed:
        parsed: dict[str, Any] = {}
        if resume:
            sections: dict[str, list[str]] = {}
            for block in reviewed_revision_rows(resume):
                sections.setdefault(block["section"], []).append(block["text"])
            parsed["resume"] = {
                "filename": analysis["resume"].get("original_filename"),
                "extraction_status": "confirmed",
                "structured_content": {"sections": sections},
            }
        if job:
            parsed["job_description"] = {
                "filename": analysis["job_description"].get("original_filename"),
                "extraction_status": "confirmed",
                "plain_text": job["content"]["text"],
            }
        analysis["parsed_inputs"] = parsed
    return analysis


def _enrich_ats_analysis(
    client, user: CurrentUser, analysis: dict[str, Any], *, include_parsed: bool = False
) -> dict[str, Any]:
    """Attach the resume version and job description used for a stored ATS run.

    Never raises for missing related rows: list history must stay visible even when
    a linked resume/JD was deleted or a legacy analysis row is incomplete.
    """
    enriched = dict(analysis or {})
    if not enriched.get("summary") and isinstance(enriched.get("breakdown"), dict):
        enriched["summary"] = enriched["breakdown"].get("summary")
    if not enriched.get("score_breakdown") and isinstance(enriched.get("breakdown"), dict):
        enriched["score_breakdown"] = enriched["breakdown"]
    if _is_revision_analysis(enriched):
        return _immutable_source_view(client, user, enriched, include_parsed)
    version_id = enriched.get("resume_version_id")
    job_id = enriched.get("job_description_id")

    # --- Resume used ---
    try:
        if not version_id:
            enriched["resume"] = _unavailable_resume_payload(title="Resume unavailable (no version linked)")
        else:
            version = owned_row(client, "resume_versions", version_id, user)
            resume_id = version.get("resume_id")
            version_meta = {
                "original_filename": version.get("original_filename"),
                "version_number": version.get("version_number"),
                "created_at": version.get("created_at"),
            }
            try:
                resume = owned_row(client, "resumes", resume_id, user) if resume_id else None
            except ApiError:
                resume = None
            if not resume:
                enriched["resume"] = _unavailable_resume_payload(
                    resume_id=resume_id,
                    title="Resume unavailable",
                    **version_meta,
                )
            elif resume.get("deleted_at"):
                enriched["resume"] = {
                    "id": resume.get("id"),
                    "title": resume.get("title") or "Deleted resume",
                    **version_meta,
                    "unavailable": True,
                }
            else:
                enriched["resume"] = {
                    "id": resume.get("id"),
                    "title": resume.get("title"),
                    **version_meta,
                    "unavailable": False,
                }
            if include_parsed:
                enriched["parsed_inputs"] = {
                    "resume": {
                        "filename": version.get("original_filename"),
                        "extraction_status": version.get("extraction_status"),
                        "plain_text": version.get("plain_text") or "",
                        "structured_content": version.get("structured_content") or {},
                    }
                }
    except Exception as exc:
        logger.warning(
            "ats_enrich_resume_failed analysis_id=%s type=%s",
            enriched.get("id"),
            type(exc).__name__,
        )
        enriched["resume"] = _unavailable_resume_payload()

    # --- Job description used ---
    try:
        if not job_id:
            enriched["job_description"] = {
                **_unavailable_job_payload(),
                "title": "Job description unavailable (none linked)",
            }
        else:
            job = owned_row(client, "job_descriptions", job_id, user)
            enriched["job_description"] = {
                "id": job.get("id"),
                "title": job.get("title"),
                "company": job.get("company"),
                "role_title": job.get("role_title"),
                "input_type": job.get("input_type"),
                "original_filename": job.get("original_filename"),
                "created_at": job.get("created_at"),
                "unavailable": False,
            }
            if include_parsed:
                enriched.setdefault("parsed_inputs", {})["job_description"] = {
                    "filename": job.get("original_filename"),
                    "extraction_status": job.get("extraction_status"),
                    "plain_text": job.get("raw_text") or "",
                    "structured_content": job.get("structured_content") or {},
                }
    except Exception as exc:
        logger.warning(
            "ats_enrich_job_failed analysis_id=%s type=%s",
            enriched.get("id"),
            type(exc).__name__,
        )
        enriched["job_description"] = _unavailable_job_payload()
    return enriched


@router.get("/ats-analyses")
def list_ats(user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    client = client_for(settings, user)
    analyses = (
        client.table("ats_analyses")
        .select("*")
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    # Client-side recency: order_by(created_at) hides docs missing created_at.
    analyses = sort_rows_by_recency(analyses, desc=True, preferred="started_at")
    # Keep every candidate-owned run visible; never drop the list on a single bad row.
    output: list[dict[str, Any]] = []
    for row in analyses:
        try:
            output.append(_enrich_ats_analysis(client, user, row))
        except Exception as exc:
            logger.exception(
                "ats_list_enrich_row_failed analysis_id=%s type=%s",
                (row or {}).get("id"),
                type(exc).__name__,
            )
            fallback = dict(row or {})
            fallback.setdefault("resume", _unavailable_resume_payload())
            fallback.setdefault("job_description", _unavailable_job_payload())
            output.append(fallback)
    return output


@router.get("/ats-analyses/{analysis_id}")
def get_ats(
    analysis_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    return _enrich_ats_analysis(
        client, user, owned_row(client, "ats_analyses", analysis_id, user), include_parsed=True
    )


@router.delete("/ats-analyses/{analysis_id}", status_code=204)
def delete_ats(
    analysis_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Delete a candidate-owned ATS analysis and related evidence."""
    client = client_for(settings, user)
    owned_row(client, "ats_analyses", analysis_id, user)
    try:
        # Evidence is removed by the analysis foreign key in this one statement.
        # Deleting evidence first can leave a report with nothing underneath it.
        deleted = (
            client.table("ats_analyses").delete().eq("id", str(analysis_id)).eq(
                "user_id", str(user.id)
            ).execute().data
            or []
        )
        if not deleted:
            raise ApiError(404, "ats_analysis_not_found", "That resume check is no longer available.")
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            503,
            "ats_delete_failed",
            "Could not delete this resume check. Try again.",
        ) from exc
    write_activity(
        client,
        user,
        "ats_analysis_deleted",
        "Resume check deleted",
        "ats_analysis",
        str(analysis_id),
    )


@router.post("/ats-analyses", status_code=201)
async def create_ats(
    payload: AtsAnalysisCreate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    version = owned_row(client, "resume_versions", payload.resume_version_id, user)
    parent_rows = (
        client.table("resumes")
        .select("id,deleted_at")
        .eq("id", str(version.get("resume_id") or ""))
        .eq("user_id", str(user.id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not parent_rows or parent_rows[0].get("deleted_at"):
        raise ApiError(404, "resume_not_found", "The selected resume is no longer available.")
    job = owned_row(client, "job_descriptions", payload.job_description_id, user)
    if version.get("extraction_status") != "confirmed":
        raise ApiError(409, "resume_not_confirmed", "Confirm the extracted resume before scoring it.")
    if job.get("extraction_status") != "confirmed":
        raise ApiError(409, "job_description_not_confirmed", "Confirm the job description before scoring it.")

    structured = version.get("structured_content") or {}
    structured_sections = structured.get("sections") if isinstance(structured, dict) else None
    if not isinstance(structured_sections, dict):
        structured_sections = None

    resume_text = version.get("plain_text") or ""
    jd_text = job.get("raw_text") or ""
    source_integrity = None
    revision_pair: dict[str, str] = {}
    confirmed_lines = None
    blocks: dict[tuple[str, str], dict[str, Any]] = {}
    if settings.ats_confirmed_sources_enabled:
        resume_revision = require_current_revision(client, user, "resume", version)
        job_revision = require_current_revision(client, user, "jd", job)
        source_integrity = revision_summary(resume_revision, job_revision)
        revision_pair = {"resume_source_revision_id": resume_revision["id"], "job_source_revision_id": job_revision["id"]}
        if any(
            expected is not None and str(expected) != revision_pair[key]
            for key, expected in (
                ("resume_source_revision_id", payload.resume_source_revision_id),
                ("job_source_revision_id", payload.job_source_revision_id),
            )
        ):
            raise ApiError(409, "ats_source_reconfirmation_required", "A selected source changed. Review both sources again.")
        for block in reviewed_revision_rows(resume_revision):
            blocks.setdefault((block["text"], block["section"]), block)
        # Retain occurrence order for tie-breaking. The block lookup keeps the
        # first occurrence of the exact line/section pair, as the matcher does.
        confirmed_lines = [(block["text"], block["section"]) for block in reviewed_revision_rows(resume_revision)]
        resume_text = "\n".join(line for line, _ in confirmed_lines)
        jd_text = job_revision["content"]["text"]
        job = job_revision["content"]["metadata"]
        source_fp = content_hash(source_integrity)
    else:
        source_fp = ats_source_fingerprint(
            resume_text, structured, jd_text,
            resume_confirmed_at=str(version.get("candidate_confirmed_at") or ""),
            job_confirmed_at=str(job.get("candidate_confirmed_at") or ""),
        )

    if revision_pair:
        _expire_abandoned(client, user)

    existing_rows = (
        client.table("ats_analyses")
        .select("*")
        .eq("user_id", str(user.id))
        .eq("resume_version_id", str(payload.resume_version_id))
        .eq("job_description_id", str(payload.job_description_id))
        .eq("status", "completed")
        .execute()
        .data
        or []
    )
    existing = sort_rows_by_recency(existing_rows, desc=True, preferred="completed_at")
    for prior in existing if revision_pair else existing[:1]:
        prior_breakdown = prior.get("score_breakdown") if isinstance(prior.get("score_breakdown"), dict) else {}
        prior_fp = prior_breakdown.get("source_fingerprint") if isinstance(prior_breakdown, dict) else None
        if prior_fp and prior_fp == source_fp:
            return _enrich_ats_analysis(client, user, prior, include_parsed=False)
        # Content changed under the same ids — fall through and re-score.

    if revision_pair:
        now = datetime.now(UTC)
        if any(row.get("status") == "processing" and _within_lease(row, now) for row in _pair_rows(client, user, revision_pair)):
            raise _in_progress()

    try:
        score = score_resume(
            resume_text, jd_text, structured_sections=structured_sections, confirmed_lines=confirmed_lines,
        )
    except ValueError as exc:
        raise ApiError(422, "ats_input_insufficient", str(exc)) from exc
    if source_integrity:
        try:
            verify_confirmed_score(score)
        except ValueError as exc:
            raise ApiError(500, "ats_score_inconsistent", "The analysis could not be validated.") from exc

    # Single scoring path: deterministic keyword coverage only.
    # Source = JD requirement text. Evidence = exact resume quote or null.
    # Domain compatibility is a separate LLM gate; an unavailable gate is
    # explicitly unverified and must not silently reject or approve the run.
    stage2_fn = getattr(settings, "is_user_allowed_for_stage2", None)
    stage2_allowed = bool(stage2_fn(str(user.id))) if callable(stage2_fn) else True
    if stage2_allowed:
        domain_gate = await evaluate_ats_domain_gate(
            settings,
            resume_text=resume_text,
            job_description=jd_text,
            generation_id=source_fp,
        )
    else:
        domain_gate = {
            "decision": "UNVERIFIED",
            "reason": "The AI ATS domain gate is currently disabled for this account.",
            "provider": "disabled",
            "model": None,
            "status": "disabled",
            "generation_id": source_fp,
        }
    scoring_method = "Evidence-backed keyword coverage"
    persisted_score = 0 if domain_gate.get("decision") == "REJECT" else int(round(score.overall_score))
    score_breakdown = {
        **score.breakdown,
        "method": scoring_method,
        "source_fingerprint": source_fp,
        "domain_gate": domain_gate,
    }
    if source_integrity:
        score_breakdown["source_integrity"] = source_integrity
    missing_items = [
        {
            "term": item.requirement,
            "category": item.requirement_type,
            "priority": item.priority,
            "suggested_section": item.suggested_section,
            "match_strength": item.match_strength,
        }
        for item in score.evidence
        if not item.matched
    ]
    matched_items = [
        {
            "term": item.requirement,
            "evidence_line": item.resume_evidence,
            "section": item.resume_section,
            "match_strength": item.match_strength,
            "matched_alias": item.matched_alias,
        }
        for item in score.evidence
        if item.matched
    ]

    # The scoring inputs must still be authoritative when the report is written.
    # This window is separate from the database insert, which checks the foreign
    # key again and can still lose a race with a concurrent delete.
    missing_source = _missing_source(
        client, user, payload.resume_version_id, payload.job_description_id
    )
    if missing_source:
        raise _source_deleted(missing_source)

    now_iso = utc_now()
    try:
        inserted = (
            client.table("ats_analyses")
            .insert(
                {
                    "user_id": str(user.id),
                    "resume_version_id": str(payload.resume_version_id),
                    "job_description_id": str(payload.job_description_id),
                    **revision_pair,
                    "status": "processing",
                    "created_at": now_iso,
                    "started_at": now_iso,
                }
            )
            .execute()
            .data
            or []
        )
    except ApiError as exc:
        if _postgres_code(exc) == "23503":
            # A concurrent delete won the race against the foreign-key check.
            missing_source = _missing_source(
                client, user, payload.resume_version_id, payload.job_description_id
            )
            if missing_source:
                raise _source_deleted(missing_source) from exc
        if not (revision_pair and _is_conflict(exc)):
            raise
        winner = _completed_for_pair(client, user, revision_pair)
        if winner is not None:
            return _enrich_ats_analysis(client, user, winner, include_parsed=False)
        if any(
            row.get("status") == "processing" and _within_lease(row, datetime.now(UTC))
            for row in _pair_rows(client, user, revision_pair)
        ):
            raise _in_progress() from exc
        raise
    if not inserted:
        raise ApiError(503, "ats_persistence_failed", "This resume check could not be saved.")
    analysis = inserted[0]
    try:
        if any(analysis.get(key) != value for key, value in revision_pair.items()):
            raise RuntimeError("Persisted analysis is missing its source revisions.")
        evidence_rows = [
            {
                "user_id": str(user.id),
                "analysis_id": analysis["id"],
                "category": "keyword_coverage",
                "requirement_text": item.requirement,
                "requirement_type": item.requirement_type,
                "resume_evidence_text": item.resume_evidence if item.matched else None,
                "resume_section": item.resume_section if item.matched else None,
                "resume_source_reference": {
                    "resume_version_id": str(payload.resume_version_id),
                    "quoted_line": item.resume_evidence if item.matched else None,
                    "section": item.resume_section if item.matched else None,
                    "matched_alias": item.matched_alias if item.matched else None,
                },
                "job_description_source_reference": {
                    "job_description_id": str(payload.job_description_id),
                    "requirement": item.requirement,
                    "requirement_type": item.requirement_type,
                },
                "match_status": evidence_match_status(item.match_strength),
                "score_contribution": item.score_contribution,
                "rule_id": "exact_resume_quote_match_v3",
                "explanation": item.explanation,
            }
            for item in score.evidence
        ]
        if source_integrity:
            for row, item in zip(evidence_rows, score.evidence, strict=True):
                row["rule_id"] = "confirmed_resume_block_match_v1"
                block = blocks.get((item.resume_evidence, item.resume_section))
                if item.matched and block is None:
                    raise RuntimeError("A matched evidence row does not belong to the confirmed corpus.")
                row["resume_source_reference"].update(
                    source_revision_id=revision_pair["resume_source_revision_id"],
                    block_id=block["id"] if block else None,
                    origin=block["origin"] if block else None,
                    extraction_block_id=block["extraction_block_id"] if block else None,
                )
                row["job_description_source_reference"]["source_revision_id"] = revision_pair["job_source_revision_id"]
        if evidence_rows and not source_integrity:
            client.table("ats_evidence").insert(evidence_rows).execute()

        if stage2_allowed:
            brief = await generate_ats_improvement_brief(
                settings,
                overall_score=persisted_score,
                missing_terms=score.missing_terms,
                matched_count=len(score.matched_terms),
                total_terms=len(score.evidence),
                role_title=job.get("role_title") or job.get("title"),
                company=job.get("company"),
                missing_items=missing_items,
                matched_items=matched_items,
                structured_parameter_scores=None,
                domain_gate=domain_gate,
                resume_section_summary=score.section_summary,
                generation_id=str(analysis.get("id")),
            )
        else:
            brief = {
                "status": "disabled",
                "provider": None,
                "model": None,
                "overall_inference": None,
                "focus_areas": [],
                "priority_actions": [],
                "section_guidance": [],
                "do_not_claim": [],
                "detail": "ATS AI improvement brief is disabled for this account.",
            }

        summary_payload = {
            "method": scoring_method,
            "matched": len(score.matched_terms),
            "missing": len(score.missing_terms),
            "total": len(score.evidence),
            "missing_terms": score.missing_terms,
            "partial_terms": score.partial_terms or [],
            "critical_missing": [
                item.requirement
                for item in score.evidence
                if item.priority == "critical" and not item.matched
            ],
            "preferred_missing": [
                item.requirement
                for item in score.evidence
                if item.priority == "preferred" and not item.matched
            ],
            "required_score": score.required_score,
            "preferred_score": score.preferred_score,
            "section_summary": score.section_summary or {},
            "domain_gate": domain_gate,
            "overall_inference": brief.get("overall_inference"),
            "focus_areas": brief.get("focus_areas") or [],
            "priority_actions": brief.get("priority_actions") or [],
            "section_guidance": brief.get("section_guidance") or [],
            "do_not_claim": brief.get("do_not_claim") or [],
            "inference_provider": brief.get("provider"),
            "inference_model": brief.get("model"),
            "report_status": brief.get("report_status", "unavailable"),
            "report_generation_id": brief.get("generation_id"),
            "disclaimer": (
                "The score is evidence-backed keyword coverage. The narrative report is LLM-generated only. "
                "This is not a hiring prediction; never add experience that is not in the resume."
            ),
        }
        score_breakdown["summary"] = summary_payload

        if source_integrity:
            committed = client.rpc(
                "ats_commit_confirmed_analysis",
                {
                    "p_analysis_id": analysis["id"],
                    "p_user_id": str(user.id),
                    "p_overall_score": int(round(persisted_score)),
                    "p_breakdown": score_breakdown,
                    "p_evidence": evidence_rows,
                },
            )
            if not isinstance(committed, dict) or not isinstance(committed.get("analysis"), dict):
                raise RuntimeError("Confirmed analysis commit returned no analysis.")
            completed = committed["analysis"]
            if completed.get("status") != "completed":
                raise RuntimeError("Confirmed analysis did not complete.")
            if isinstance(completed.get("breakdown"), dict):
                completed.setdefault("score_breakdown", completed["breakdown"])
        else:
            completed_rows = (
                client.table("ats_analyses")
                .update(
                    {
                        "status": "completed",
                        "overall_score": int(round(persisted_score)),
                        "breakdown": score_breakdown,
                        "completed_at": utc_now(),
                    }
                )
                .eq("id", analysis["id"])
                .eq("user_id", str(user.id))
                .eq("status", "processing")
                .execute()
                .data
                or []
            )
            if not completed_rows:
                raise RuntimeError(f"ats_analysis_update_returned_empty analysis_id={analysis.get('id')}")
            completed = completed_rows[0]
        completed.setdefault("summary", summary_payload)
        completed.setdefault("score_breakdown", score_breakdown)
    except Exception as exc:
        logger.exception(
            "ats_persistence_failed analysis_id=%s type=%s",
            analysis.get("id"),
            type(exc).__name__,
        )
        missing_source = _missing_source(
            client, user, payload.resume_version_id, payload.job_description_id
        )
        if missing_source:
            _discard_processing(client, user, analysis.get("id"))
            raise _source_deleted(missing_source) from exc
        _abandon_legacy(client, user, analysis.get("id"))
        if revision_pair:
            # A competing request or a lost completion response can leave a
            # completed result for the same immutable inputs.
            try:
                winner = (
                    client.table("ats_analyses").select("*")
                    .eq("user_id", str(user.id))
                    .eq("resume_source_revision_id", revision_pair["resume_source_revision_id"])
                    .eq("job_source_revision_id", revision_pair["job_source_revision_id"])
                    .eq("status", "completed").limit(1).execute().data
                )
                if winner:
                    return _enrich_ats_analysis(client, user, winner[0], include_parsed=False)
            except ApiError:
                logger.warning("ats_completed_retry_lookup_failed analysis_id=%s", analysis["id"])
        raise ApiError(500, "ats_persistence_failed", "This resume check could not be saved.") from exc

    write_activity(
        client,
        user,
        "ats_analysis_completed",
        "Resume check completed",
        "ats_analysis",
        completed["id"],
    )
    # Return the same shape as GET list/detail so the UI can show resume + JD used.
    return _enrich_ats_analysis(client, user, completed, include_parsed=False)


@router.get("/ats-analyses/{analysis_id}/evidence")
def list_ats_evidence(
    analysis_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    analysis = owned_row(client, "ats_analyses", analysis_id, user)
    rows = (
        client.table("ats_evidence")
        .select("*")
        .eq("analysis_id", str(analysis_id))
        .eq("user_id", str(user.id))
        .order("created_at")
        .execute()
        .data
        or []
    )
    if _is_revision_analysis(analysis) and not _analysed_revision(client, user, analysis, "resume"):
        for row in rows:
            row.update(resume_evidence_text=None, source_reference=None, resume_source_reference=None)
    return rows


