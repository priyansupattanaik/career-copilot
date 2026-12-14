"""Confirmed scoring inputs, stored independently from editable working documents."""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict, deque
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from app.core.errors import ApiError
from app.database.repository import owned_row
from app.features.ats.ats_score import CONFIRMED_ALGORITHM_VERSION

REVISION_SCHEMA = "ats-confirmed-source-v1"
EVIDENCE_SCHEMA = "ats-block-evidence-v1"
REVISION_TABLE = "ats_source_revisions"
ORIGIN_LABELS = {"original_extracted", "candidate_added", "candidate_modified", "origin_unavailable"}


def content_hash(content: Any) -> str:
    payload = json.dumps(content, sort_keys=True, ensure_ascii=True, allow_nan=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def reviewed_lines(structured: Any) -> list[tuple[str, str]]:
    sections = structured.get("sections") if isinstance(structured, dict) else None
    if not isinstance(sections, dict):
        return []
    return [
        (line.strip(), section)
        for section, entries in sorted(sections.items())
        if isinstance(entries, list)
        for entry in entries if isinstance(entry, str)
        for line in entry.splitlines() if line.strip()
    ]


def provenance_blocks(structured: Any, baseline: Any) -> list[dict[str, Any]]:
    confirmed = reviewed_lines(structured)
    original = reviewed_lines(baseline)
    positions: dict[tuple[str, str], deque[int]] = defaultdict(deque)
    by_text: dict[str, list[int]] = defaultdict(list)
    by_prefix: dict[tuple[str, str], list[int]] = defaultdict(list)
    for index, line in enumerate(original):
        positions[line].append(index)
        text, section = line
        by_text[text].append(index)
        by_prefix[(text.split()[0], section)].append(index)
    # Reserve unchanged occurrences before checking possible edits.
    exact = [positions[line].popleft() if positions[line] else None for line in confirmed]
    unused = set(range(len(original))) - {index for index in exact if index is not None}
    blocks = []
    for index, (text, section) in enumerate(confirmed):
        reference = exact[index]
        if reference is not None:
            origin = "original_extracted"
        elif not isinstance(baseline, dict):
            origin = "origin_unavailable"
        else:
            # Keep any genuinely linked excerpt distinguishable from its edited
            # descendant. Ambiguous rewrites have no claimed original quote.
            same_text = [pos for pos in by_text[text] if pos in unused]
            candidates = by_prefix[(text.split()[0], section)]
            edits = [
                pos for pos in candidates if pos in unused and (
                    original[pos][0].startswith(text + " ") or text.startswith(original[pos][0] + " ")
                )
            ] if len(candidates) <= 64 else []
            if len(same_text) == 1:
                reference = same_text[0]
            elif len(edits) == 1:
                reference = edits[0]
            origin = "candidate_modified" if reference is not None else "candidate_added"
            if reference is not None:
                unused.remove(reference)
        blocks.append({
            "id": f"block-{index + 1}",
            "section": section,
            "text": text,
            "origin": origin,
            "extraction_block_id": f"extracted-{reference + 1}" if reference is not None else None,
        })
    return blocks


def source_content(kind: str, source: dict[str, Any]) -> Any:
    if kind == "jd":
        return source.get("raw_text") or ""
    return reviewed_lines(source.get("structured_content"))


def source_pointer(kind: str) -> str:
    return "resume_version_id" if kind == "resume" else "job_description_id"


def review_view(source: dict[str, Any], kind: str, enabled: bool) -> dict[str, Any]:
    result = {key: value for key, value in source.items() if key != "extraction_baseline"}
    if enabled:
        result.update(scoring_policy=REVISION_SCHEMA, review_input_hash=content_hash(source_content(kind, source)))
    return result


def require_review_hash(source: dict[str, Any], kind: str, expected: str | None) -> None:
    if expected is not None and content_hash(source_content(kind, source)) != expected:
        raise ApiError(409, "ats_source_reconfirmation_required", "The reviewed source changed. Reopen it and confirm again.")


def create_revision(client, user, kind: str, source: dict[str, Any], metadata: dict[str, Any]) -> dict[str, Any]:
    authoritative = source_content(kind, source)
    if not authoritative:
        raise ApiError(422, "ats_source_empty", "Review at least one line of text before confirming this source.")
    structured = source.get("structured_content") or {}
    baseline = source.get("extraction_baseline")
    payload = {
        "schema": REVISION_SCHEMA,
        "kind": kind,
        "input_hash": content_hash(authoritative),
        "extraction_version": baseline.get("schema_version") if kind == "resume" and isinstance(baseline, dict) else None,
        "metadata": metadata,
    }
    if kind == "resume":
        payload["blocks"] = provenance_blocks(structured, baseline)
    else:
        payload["text"] = authoritative
    uid = str(user.id)
    document_id = str(source["id"])
    digest = content_hash(payload)
    identifier = str(uuid5(NAMESPACE_URL, f"career-copilot:ats:{uid}:{kind}:{document_id}:{digest}"))
    result = {
        "id": identifier,
        "user_id": uid,
        source_pointer(kind): document_id,
        "content_hash": digest,
        "content": payload,
    }
    try:
        return _checked_revision(owned_row(client, REVISION_TABLE, identifier, user), kind, document_id)
    except ApiError as exc:
        if exc.status_code != 404:
            raise
    try:
        saved = client.table(REVISION_TABLE).insert(result).execute().data or []
    except ApiError as exc:
        # A concurrent insert, or a successful insert whose response was lost,
        # can be safely reconciled by the deterministic owner-scoped ID.
        try:
            return _checked_revision(owned_row(client, REVISION_TABLE, identifier, user), kind, document_id)
        except ApiError as recovery:
            if recovery.status_code != 404:
                raise
            raise exc from recovery
    if not saved:
        raise ApiError(503, "ats_revision_write_failed", "The confirmed source could not be saved.")
    return _checked_revision(saved[0], kind, document_id)


def _checked_revision(revision: dict[str, Any], kind: str, source_id: str) -> dict[str, Any]:
    content = revision.get("content")
    if (
        revision.get(source_pointer(kind)) != source_id
        or not isinstance(content, dict)
        or content.get("kind") != kind
        or content.get("schema") != REVISION_SCHEMA
        or revision.get("content_hash") != content_hash(content)
    ):
        raise ApiError(409, "ats_revision_inconsistent", "The confirmed source does not match this analysis.")
    return revision


def read_revision(client, user, kind: str, source_id: str, revision_id: Any) -> dict[str, Any]:
    if not revision_id:
        raise ApiError(404, "ats_revision_unavailable", "The confirmed source revision is unavailable.")
    return _checked_revision(owned_row(client, REVISION_TABLE, revision_id, user), kind, source_id)


def require_current_revision(client, user, kind: str, source: dict[str, Any]) -> dict[str, Any]:
    if not source.get("confirmed_source_revision_id"):
        raise ApiError(409, "ats_source_reconfirmation_required", "Review and confirm this source again before analysis.")
    revision = read_revision(client, user, kind, str(source["id"]), source["confirmed_source_revision_id"])
    if revision["content"].get("input_hash") != content_hash(source_content(kind, source)):
        raise ApiError(409, "ats_source_reconfirmation_required", "The reviewed source changed. Confirm it again before analysis.")
    return revision


def reviewed_revision_rows(revision: dict[str, Any]) -> list[dict[str, Any]]:
    return revision["content"]["blocks"]


def confirm_source(client, user, kind: str, source: dict[str, Any], metadata: dict[str, Any], stamp: str) -> dict[str, Any]:
    revision = create_revision(client, user, kind, source, metadata)
    table = "resume_versions" if kind == "resume" else "job_descriptions"
    updated = (
        client.table(table)
        .update({
            "extraction_status": "confirmed",
            "candidate_confirmed_at": stamp,
            "confirmed_source_revision_id": revision["id"],
        })
        .eq("id", str(source["id"]))
        .eq("user_id", str(user.id))
    )
    # Competing confirmation or edit must not replace the selected input.
    # ATS also checks the persisted input hash to catch writes from other callers.
    if source.get("confirmed_source_revision_id"):
        updated.eq("confirmed_source_revision_id", source["confirmed_source_revision_id"])
    else:
        updated.is_("confirmed_source_revision_id", "null")
    rows = updated.execute().data or []
    if not rows or rows[0].get("confirmed_source_revision_id") != revision["id"]:
        raise ApiError(409, "ats_source_reconfirmation_required", "Review and confirm the current source again.")
    if revision["content"]["input_hash"] != content_hash(source_content(kind, rows[0])):
        raise ApiError(409, "ats_source_reconfirmation_required", "The reviewed source changed. Confirm it again.")
    return rows[0]


def resume_metadata(resume: dict[str, Any], version: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": resume["id"], "title": resume.get("title"), "original_filename": version.get("original_filename"),
        "version_number": version.get("version_number"), "created_at": version.get("created_at"),
    }


def job_metadata(job: dict[str, Any]) -> dict[str, Any]:
    return {
        key: job.get(key)
        for key in ("id", "title", "role_title", "company", "original_filename", "input_type", "created_at")
    }


def revision_summary(resume: dict[str, Any], job: dict[str, Any]) -> dict[str, Any]:
    return {
        "schema": EVIDENCE_SCHEMA,
        "algorithm": CONFIRMED_ALGORITHM_VERSION,
        "resume_revision_id": resume["id"],
        "job_description_revision_id": job["id"],
        "extraction_version": resume["content"].get("extraction_version"),
    }
