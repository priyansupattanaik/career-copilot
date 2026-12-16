"""Deterministic, evidence-preserving fallback for Resume Improvement.

Generates safe, non-trivial improvements only when supported by verified
resume blocks, and passes every candidate suggestion through ``validate_suggestion``.
"""

from __future__ import annotations

import re
from typing import Any

from app.api.schemas import ProviderSuggestion
from app.features.resume_management.evidence import (
    ResumeBlock,
    extract_verified_skills,
    normalize_text,
)
from app.features.resume_management.validation import (
    _ADVISORY_RE,
    _NEGATION_CLAUSE_RE,
    _PLANNED_CLAUSE_RE,
    validate_suggestion,
)

_FILLER_REPLACEMENTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bresponsible for\s+managing\b", re.IGNORECASE), "Managed"),
    (re.compile(r"\bresponsible for\s+building\b", re.IGNORECASE), "Built"),
    (re.compile(r"\bresponsible for\s+developing\b", re.IGNORECASE), "Developed"),
    (re.compile(r"\bresponsible for\s+maintaining\b", re.IGNORECASE), "Maintained"),
    (re.compile(r"\bresponsible for\s+", re.IGNORECASE), "Delivered "),
    (re.compile(r"\bworked on\s+", re.IGNORECASE), "Developed "),
    (re.compile(r"\bhelped to\s+", re.IGNORECASE), ""),
    (re.compile(r"\bin order to\s+", re.IGNORECASE), "to "),
    (re.compile(r"\bduties included\s+", re.IGNORECASE), "Executed "),
    (re.compile(r"\btasked with\s+", re.IGNORECASE), "Executed "),
    (re.compile(r"\binvolved in\s+", re.IGNORECASE), "Contributed to "),
    (re.compile(r"\bassisted in\s+", re.IGNORECASE), "Supported "),
    (re.compile(r"\bsuccessfully\s+", re.IGNORECASE), ""),
]

_DATE_OR_HEADER_RE = re.compile(
    r"^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\s*[–-]|.{0,80}·.{0,80})$",
    re.IGNORECASE,
)


def _meaningful_token_diff(a: str, b: str) -> bool:
    toks_a = {t.strip(".,;:!?").lower() for t in a.split() if t.strip(".,;:!?")}
    toks_b = {t.strip(".,;:!?").lower() for t in b.split() if t.strip(".,;:!?")}
    return len(toks_a ^ toks_b) >= 2


def _jd_aligned_skills(
    verified_skills: list[dict[str, str]],
    summary_text: str,
    jd_text: str | None,
    limit: int = 4,
) -> list[dict[str, str]]:
    summary_lower = summary_text.casefold()
    candidates = [
        item for item in verified_skills if item["skill"].casefold() not in summary_lower
    ]
    if not candidates:
        return []
    if jd_text:
        jd_lower = jd_text.casefold()
        prioritized = [item for item in candidates if item["skill"].casefold() in jd_lower]
        if prioritized:
            return prioritized[:limit]
    return candidates[:limit]


def generate_deterministic_improvements(
    blocks: list[ResumeBlock],
    requested_sections: set[str],
    jd_text: str | None = None,
) -> list[ProviderSuggestion]:
    """Generate validated deterministic improvements when LLM output yields none."""
    block_map = {block.block_id: block for block in blocks}
    verified_skills = extract_verified_skills(blocks)
    candidates: list[ProviderSuggestion] = []

    if "summary" in requested_sections and verified_skills:
        summary_block = next((b for b in blocks if b.section_key == "summary"), None)
        if summary_block and not _NEGATION_CLAUSE_RE.search(summary_block.text) and not _PLANNED_CLAUSE_RE.search(summary_block.text):
            aligned = _jd_aligned_skills(verified_skills, summary_block.text, jd_text)
            if aligned:
                skill_names = [item["skill"] for item in aligned]
                skill_refs = list(dict.fromkeys(item["source_block_id"] for item in aligned))
                joined = (
                    f"{', '.join(skill_names[:-1])}, and {skill_names[-1]}"
                    if len(skill_names) > 1
                    else skill_names[0]
                )
                base = summary_block.text.rstrip(" .")
                proposed = f"{base}, specializing in {joined}."
                candidates.append(
                    ProviderSuggestion(
                        section_key="summary",
                        source_block_id=summary_block.block_id,
                        source_text=summary_block.text,
                        proposed_text=proposed,
                        reason="Surfaces verified affirmative skills aligned to the target role without altering duration or scope.",
                        suggestion_type="rewrite",
                        evidence_references=[summary_block.block_id, *skill_refs],
                    )
                )

    for target_section in ("experience", "projects"):
        if target_section not in requested_sections:
            continue
        for block in blocks:
            if block.section_key != target_section:
                continue
            if _DATE_OR_HEADER_RE.match(block.text) or len(block.text.split()) < 6:
                continue
            if _ADVISORY_RE.search(block.text) or _NEGATION_CLAUSE_RE.search(block.text) or _PLANNED_CLAUSE_RE.search(block.text):
                continue
            updated = block.text
            for pattern, replacement in _FILLER_REPLACEMENTS:
                updated = pattern.sub(replacement, updated)
            updated = normalize_text(updated)
            if updated and updated[0].islower():
                updated = updated[0].upper() + updated[1:]
            if updated != block.text and _meaningful_token_diff(block.text, updated):
                candidates.append(
                    ProviderSuggestion(
                        section_key=target_section,
                        source_block_id=block.block_id,
                        source_text=block.text,
                        proposed_text=updated,
                        reason="Removes redundant phrasing while preserving all verified facts, numbers, and boundaries.",
                        suggestion_type="rewrite",
                        evidence_references=[block.block_id],
                    )
                )
                break

    if "skills" in requested_sections and verified_skills:
        for block in blocks:
            if block.section_key != "skills":
                continue
            if _NEGATION_CLAUSE_RE.search(block.text) or _PLANNED_CLAUSE_RE.search(block.text):
                continue
            raw_items = [normalize_text(item).strip(" .") for item in re.split(r"[,|;/]", re.sub(r"^\s*skills\s*:\s*", "", block.text, flags=re.IGNORECASE)) if normalize_text(item).strip(" .")]
            deduped: list[str] = []
            seen_sk: set[str] = set()
            for item in raw_items:
                k = item.casefold()
                if k not in seen_sk:
                    seen_sk.add(k)
                    deduped.append(item)
            if len(deduped) < 2:
                continue
            if jd_text:
                jd_lower = jd_text.casefold()
                reordered = [s for s in deduped if s.casefold() in jd_lower] + [s for s in deduped if s.casefold() not in jd_lower]
            else:
                reordered = deduped
            proposed_skills = ", ".join(reordered)
            if proposed_skills != block.text and (len(deduped) < len(raw_items) or reordered != raw_items):
                candidates.append(
                    ProviderSuggestion(
                        section_key="skills",
                        source_block_id=block.block_id,
                        source_text=block.text,
                        proposed_text=proposed_skills,
                        reason="Prioritizes verified JD-aligned skills first and removes duplicates without adding unverified skills.",
                        suggestion_type="rewrite",
                        evidence_references=[block.block_id],
                    )
                )
                break

    validated: list[ProviderSuggestion] = []
    for suggestion in candidates:
        res = validate_suggestion(suggestion, block_map, requested_sections)
        if res.status != "blocked" and (
            suggestion.section_key == "skills" and normalize_text(suggestion.source_text) != normalize_text(suggestion.proposed_text)
            or _meaningful_token_diff(suggestion.source_text, suggestion.proposed_text)
        ):
            validated.append(suggestion)
    return validated
