"""Learning-owned adapter for normalizing persisted ATS evidence across schema versions."""

from __future__ import annotations

from typing import Any

from app.features.auth.service import CurrentUser

_VALID_MATCH_STATUSES = {"not_found", "partial_match", "matched", "strong_match"}


def _clean_term(value: Any) -> str:
    text = " ".join(str(value or "").split()).strip()
    if not text:
        return ""
    return text


def normalize_ats_evidence_row(row: dict[str, Any]) -> dict[str, Any] | None:
    """Translate a baseline or migrated ats_evidence row into planner-safe evidence.

    - Migrated (ats-phase5-integrity.sql): uses `requirement_text` + `explanation`.
    - Baseline (supabase-schema.sql): uses `finding` when `requirement_text` is absent.
    """
    if not isinstance(row, dict):
        return None
    req = _clean_term(row.get("requirement_text"))
    format_kind = "migrated_requirement_text"
    if not req:
        finding = _clean_term(row.get("finding"))
        # Do not reinterpret long multi-sentence narrative prose as a skill name.
        if not finding or len(finding) > 120 or finding.count(".") >= 2:
            return None
        req = finding
        format_kind = "baseline_finding"

    raw_status = str(row.get("match_status") or "").strip().lower()
    match_status = raw_status if raw_status in _VALID_MATCH_STATUSES else "unknown"
    explanation = _clean_term(row.get("explanation")) or None
    category = _clean_term(row.get("category")) or None
    source_reference = _clean_term(row.get("source_reference") or row.get("job_description_source_reference")) or None

    return {
        "requirement_text": req,
        "match_status": match_status,
        "requirement_type": row.get("requirement_type") if row.get("requirement_type") in ("required", "preferred") else None,
        "category": category,
        "explanation": explanation,
        "source_reference": source_reference,
        "evidence_format": format_kind,
    }


def load_owned_ats_evidence(client: Any, *, analysis_id: Any, user: CurrentUser) -> list[dict[str, Any]]:
    """Query ats_evidence with select(*) for schema-version safety and normalize rows."""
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
    normalized: list[dict[str, Any]] = []
    for row in rows:
        item = normalize_ats_evidence_row(row)
        if item is not None:
            normalized.append(item)
    return normalized
