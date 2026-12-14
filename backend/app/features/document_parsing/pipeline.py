
from __future__ import annotations

import asyncio
import re
from typing import Any

from app.core.config import Settings
from app.features.document_parsing.parsing.llm_sections import extract_sections_enriched
from app.features.document_parsing.parsing.sections import (
    canonicalize_sections,
    resume_review_state,
    reviewable_resume_sections,
)
from app.features.document_parsing.parsing.text_extract import extract_text_meta
from app.features.document_parsing.semantic_json import build_semantic_json


def _clean_structured(
    result: dict[str, Any], schema_version: str, *, source_text: str | None = None
) -> dict[str, Any]:
    sections = result.get("sections") if isinstance(result.get("sections"), dict) else {}
    sections = {
        str(key): [str(item).strip() for item in (values or []) if str(item).strip()]
        for key, values in sections.items()
        if values
    }
    # Canonicalize keys (academic_projects → projects, technical_skills → skills)
    # so profile fill and ATS section strength stay consistent.
    sections = canonicalize_sections(sections)
    warnings = [str(w).strip() for w in (result.get("warnings") or []) if str(w).strip()]
    # URLs are source facts, not model-generated fields. Preserve every URL
    # found in extracted text in a dedicated section for review/profile import.
    source_for_links = source_text or "\n".join(
        [item for values in sections.values() for item in values]
        + [str(item) for item in (result.get("unclassified_blocks") or [])]
    )
    links = sorted(
        {
            match.rstrip(".,;:)]}")
            for match in re.findall(
                r"(?:https?://|www\.)[^\s<>\"']+|(?:linkedin|github)\.com/[^\s<>\"']+",
                source_for_links,
                flags=re.IGNORECASE,
            )
        }
    )
    if links:
        sections["links"] = links
    document_type = "job_description" if schema_version.startswith("jd-") else "resume"
    return {
        "schema_version": schema_version,
        "sections": sections,
        "semantic_json": build_semantic_json(sections, document_type=document_type),
        "warnings": warnings,
        "extraction_method": str(result.get("extraction_method") or "simple_parse_v1"),
    }
async def parse_document_bytes(
    content: bytes,
    *,
    mime_type: str,
    settings: Settings,
    schema_version: str = "resume-extraction-v1",
) -> tuple[str, dict[str, Any]]:
    # PDF/DOCX extraction is synchronous and can initialize CPU-heavy models.
    # Keep it off the async server event loop so health/auth requests remain
    # responsive while a document is being parsed.
    confirmed_review = getattr(settings, "ats_confirmed_sources_enabled", False)
    policy = (
        getattr(settings, "pdf_review_extractor", "pypdf")
        if confirmed_review
        else getattr(settings, "pdf_extractor", "auto")
    )
    plain_text, extraction = await asyncio.to_thread(
        extract_text_meta, content, mime_type, reading_order=confirmed_review, policy=policy
    )
    if confirmed_review and schema_version.startswith("resume-"):
        sections = reviewable_resume_sections(plain_text)
        review = resume_review_state(sections)
        return plain_text, {
            "schema_version": "resume-extraction-v2",
            "sections": sections,
            "semantic_json": build_semantic_json(sections, document_type="resume"),
            "warnings": list(review["warnings"]) + list(extraction.get("warnings") or []),
            "extraction_method": "reviewable_layout_v2",
            "extraction": {**extraction, "review": review},
        }
    extracted = await extract_sections_enriched(
        plain_text,
        settings,
        schema_version=schema_version,
        # Upload/review must not depend on a remote model. The candidate can
        # review deterministic sections immediately; AI enrichment belongs in
        # explicitly AI-powered actions after the source has been persisted.
        prefer_llm=False,
    )
    structured = _clean_structured(extracted, schema_version, source_text=plain_text)
    structured["extraction"] = extraction
    for warning in extraction.get("warnings") or []:
        if warning not in structured["warnings"]:
            structured["warnings"].append(warning)
    return plain_text, structured
async def parse_source_blocks(blocks, settings: Settings) -> dict[str, Any]:
    source_text = "\n".join(getattr(block, "text", "") for block in (blocks or []) if getattr(block, "text", "").strip())
    extracted = await extract_sections_enriched(source_text, settings, prefer_llm=False)
    return _clean_structured(extracted, str(extracted.get("schema_version") or "resume-extraction-v1"))
