
from __future__ import annotations

import re
from typing import Any

from app.features.document_parsing.parsing.llm_sections import (
    _looks_like_heading,
    _slug_kind,
    extract_sections_structural,
)

HEADING_ALIASES: dict[str, frozenset[str]] = {
    "contact": frozenset({"contact", "personal_details", "personal_information", "basic_information"}),
    "summary": frozenset({"summary", "profile", "professional_summary", "about_me"}),
    "skills": frozenset(
        {
            "skills",
            "technical_skills",
            "core_competencies",
            "technologies",
            "tech_stack",
            "tools",
            "technical_stack",
        }
    ),
    "experience": frozenset(
        {
            "experience",
            "work_experience",
            "professional_experience",
            "employment",
            "work_history",
            "internships",
            "internship",
        }
    ),
    "education": frozenset({"education", "academic_background", "academic_details", "qualifications"}),
    "projects": frozenset(
        {
            "projects",
            "personal_projects",
            "academic_projects",
            "project_experience",
            "key_projects",
        }
    ),
    "certifications": frozenset(
        {
            "certifications",
            "certificates",
            "licenses",
            "courses",
            "coursework",
            "training",
            "online_courses",
            "technical_certification",
            "technical_certifications",
            "certificate",
        }
    ),
    "languages": frozenset({"languages", "spoken_languages"}),
    "links": frozenset({"links", "profiles", "online_profiles", "embedded_links"}),
}


def reviewable_resume_sections(text: str) -> dict[str, list[str]]:
    """Keep every nonempty content line, considering only recognized headings."""
    sections: dict[str, list[str]] = {}
    current = "unclassified"
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        heading, delimiter, content = line.partition(":")
        # Match the entire heading so prose containing a keyword stays content.
        key = canonical_section_key(heading if delimiter else line)
        # A programming language list inside Technical Skills is a category, not a new section.
        if current == "skills" and key == "languages" and delimiter and re.search(
            r"(?i)\b(?:python|javascript|typescript|java|rust|golang|kotlin|php|ruby|scala|sql)\b|C[+#]", content
        ):
            sections.setdefault(current, []).append(line)
            continue
        if key in HEADING_ALIASES or key == "core_skills":
            current = "skills" if key == "core_skills" else key
            if not delimiter or not content.strip():
                continue
            line = content.strip()
        sections.setdefault(current, []).append(line)
    return sections


def resume_review_state(sections: dict[str, list[str]]) -> dict[str, Any]:
    """Describe how trustworthy the reviewed section grouping is.

    Truthful states only: nothing here estimates a confidence score. A
    document whose headings were not recognized is reported as such instead of
    being silently grouped under one section and scored as if the grouping were
    established.
    """
    content = {key: values for key, values in (sections or {}).items() if values}
    total = sum(len(values) for values in content.values())
    unclassified = len(content.get("unclassified") or [])
    recognized = sorted(key for key in content if key in HEADING_ALIASES or key == "core_skills")
    warnings: list[str] = []

    if total == 0:
        state = "no_content"
        warnings.append("No reviewable text was found. Add the content you want scored.")
    elif not recognized:
        state = "section_ownership_unrecognized"
        warnings.append(
            "No recognized section headings were found, so section ownership is not established. "
            "Group the text before relying on section-level evidence."
        )
    elif len(recognized) == 1 and total >= 5 and len(content[recognized[0]]) * 10 >= total * 8:
        # A heading was recognized, but practically every line landed under it.
        # On a scrambled or multi-column source this means ownership was never
        # established, so the review screen says so instead of presenting the
        # grouping as reliable.
        state = "section_ownership_requires_review"
        warnings.append(
            f"{len(content[recognized[0]])} of {total} reviewed lines sit under the single heading "
            f"'{recognized[0]}'. Section ownership is not established; check that each line is in the right group."
        )
    elif unclassified and unclassified * 2 >= total:
        state = "section_ownership_requires_review"
        warnings.append(
            f"{unclassified} of {total} reviewed lines are outside a recognized section. "
            "Confirm which section they belong to."
        )
    elif unclassified:
        state = "unclassified_content_present"
        warnings.append(f"{unclassified} reviewed line(s) are outside a recognized section and are not scored by section.")
    else:
        state = "reviewed_structure_available"

    return {
        "state": state,
        "recognized_sections": recognized,
        "unclassified_lines": unclassified,
        "total_lines": total,
        "warnings": warnings,
    }


def _slug_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (value or "").casefold()).strip("_")


def canonical_section_key(value: str) -> str:
    raw = (value or "").strip().casefold()
    slug = _slug_key(raw)
    for canonical, aliases in HEADING_ALIASES.items():
        if raw == canonical or slug == canonical:
            return canonical
        if raw in aliases or slug in aliases:
            return canonical
    return slug or raw


def canonicalize_sections(sections: dict[str, Any] | None) -> dict[str, list[Any]]:
    """Merge section buckets under canonical keys (skills, projects, …)."""
    if not isinstance(sections, dict):
        return {}
    out: dict[str, list[Any]] = {}
    for key, values in sections.items():
        ckey = canonical_section_key(str(key))
        bucket = out.setdefault(ckey, [])
        if isinstance(values, list):
            for item in values:
                text = str(item).strip() if item is not None else ""
                if text:
                    bucket.append(text)
        elif values is not None and str(values).strip():
            bucket.append(str(values).strip())
    return {key: values for key, values in out.items() if values}


def match_section_heading(line: str) -> str | None:
    if not _looks_like_heading(line):
        return None
    return _slug_kind(line.rstrip(":").strip())


def extract_sections(text: str, schema_version: str = "resume-extraction-v1") -> dict[str, Any]:
    """Return structural extraction with section keys canonicalized."""
    raw = extract_sections_structural(text, schema_version)
    sections = canonicalize_sections(raw.get("sections") if isinstance(raw, dict) else None)
    return {
        "schema_version": (raw.get("schema_version") if isinstance(raw, dict) else None) or schema_version,
        "sections": sections,
        "unclassified_blocks": list((raw or {}).get("unclassified_blocks") or []),
        "warnings": list((raw or {}).get("warnings") or []),
        "corrections": dict((raw or {}).get("corrections") or {}),
        "detected_headings": list((raw or {}).get("detected_headings") or []),
        "extraction_method": (raw or {}).get("extraction_method") or "structural_layout_v1",
    }
