
from __future__ import annotations

import re
from typing import Any

from app.features.document_parsing.parsing.llm_sections import (
    _BULLET_RE,
    _group_items,
    _looks_like_contact,
    _looks_like_heading,
    _looks_like_resume_name,
    _slug_kind,
)

HEADING_ALIASES: dict[str, frozenset[str]] = {
    "contact": frozenset(
        {
            "contact",
            "contact_information",
            "personal_details",
            "personal_information",
            "basic_information",
        }
    ),
    "summary": frozenset(
        {
            "summary",
            "profile",
            "summary_profile",
            "summary_and_profile",
            "professional_summary",
            "professional_profile",
            "about_me",
            "objective",
            "career_objective",
            "executive_summary",
            "career_summary",
        }
    ),
    "skills": frozenset(
        {
            "skills",
            "core_skills",
            "technical_skills",
            "core_competencies",
            "technical_competencies",
            "technologies",
            "skills_technologies",
            "skills_and_technologies",
            "tech_stack",
            "tools",
            "technical_stack",
            "tools_technologies",
            "tools_and_technologies",
        }
    ),
    "experience": frozenset(
        {
            "experience",
            "work_experience",
            "professional_experience",
            "relevant_experience",
            "employment",
            "employment_history",
            "work_history",
            "career_history",
            "research_experience",
            "work_and_research_experience",
            "research_and_work_experience",
            "professional_and_research_experience",
            "industry_and_research_experience",
            "employment_and_research_experience",
            "internships",
            "internship",
        }
    ),
    "education": frozenset(
        {
            "education",
            "academic_background",
            "academic_details",
            "academic_qualifications",
            "educational_background",
            "qualifications",
        }
    ),
    "projects": frozenset(
        {
            "projects",
            "personal_projects",
            "academic_projects",
            "project_experience",
            "key_projects",
            "selected_projects",
            "notable_projects",
            "technical_projects",
        }
    ),
    "certifications": frozenset(
        {
            "certifications",
            "certificates",
            "licenses",
            "licenses_certifications",
            "licenses_and_certifications",
            "certifications_licenses",
            "certifications_and_licenses",
            "courses",
            "coursework",
            "relevant_coursework",
            "training",
            "online_courses",
            "technical_certification",
            "technical_certifications",
            "certificate",
        }
    ),
    "awards": frozenset(
        {
            "awards",
            "honors",
            "honours",
            "awards_honors",
            "awards_and_honors",
            "honors_awards",
            "honors_and_awards",
            "achievements",
            "awards_achievements",
            "awards_and_achievements",
            "scholarships",
            "distinctions",
        }
    ),
    "publications": frozenset(
        {
            "publications",
            "selected_publications",
            "research_publications",
            "papers",
            "peer_reviewed_publications",
            "books",
            "books_and_publications",
        }
    ),
    "languages": frozenset({"languages", "spoken_languages", "language_skills"}),
    "volunteer": frozenset(
        {
            "volunteer",
            "volunteering",
            "volunteer_experience",
            "volunteer_work",
            "leadership",
            "volunteer_leadership",
            "volunteer_and_leadership",
            "leadership_experience",
            "leadership_and_activities",
            "community_service",
            "activities",
            "extracurricular",
            "extracurricular_activities",
            "extra_curricular",
        }
    ),
    "references": frozenset({"references", "referees", "professional_references"}),
    "links": frozenset({"links", "profiles", "online_profiles", "embedded_links"}),
}

_MAX_HEADING_CHARS = 45
_MAX_HEADING_WORDS = 4
_MAX_CUSTOM_SINGLE_WORD_LEN = 18
_ISBN_RE = re.compile(r"\bisbn\b|isbn[-\s:]*\d", re.I)
_YEAR_OR_DATE_RANGE_RE = re.compile(
    r"(?:19|20)\d{2}"
    r"|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    r"\.?\s*(?:'?\d{2,4}|$)"
    r"|\b(?:present|current|ongoing)\b",
    re.I,
)
_MONTH_YEAR_COMPACT_RE = re.compile(
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    r"(?:19|20)\d{2}",
    re.I,
)
_ROLE_COMPANY_SEP_RE = re.compile(r"[|–—]|\s-\s")
_ROLE_HINT_RE = re.compile(
    r"\b(?:engineer|developer|architect|manager|lead|senior|staff|principal|intern|"
    r"scientist|analyst|consultant|director|vp|president|founder|co-founder|"
    r"softwareengineer|appplatformteam|platformteam|databricks|google|amazon|meta|microsoft|apple)\b",
    re.I,
)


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


def _compact_alpha(value: str) -> str:
    return re.sub(r"[^a-z]", "", (value or "").lower())


# Kerning-split PDF headings ("Educa Tion", "A W ARDS") compare equal once
# spaces and punctuation are removed. First alias wins if two compact forms collide.
_ALIAS_COMPACT: dict[str, str] = {}
for _canonical_name, _aliases in HEADING_ALIASES.items():
    for _alias in (_canonical_name, *_aliases):
        _ALIAS_COMPACT.setdefault(_compact_alpha(_alias), _canonical_name)


def canonical_section_key(value: str) -> str:
    raw = (value or "").strip().casefold()
    slug = _slug_key(raw)
    for canonical, aliases in HEADING_ALIASES.items():
        if raw == canonical or slug == canonical:
            return canonical
        if raw in aliases or slug in aliases:
            return canonical
    candidate = (value or "").strip()
    # Only short heading-like lines. A sentence must not collapse into a section name.
    if candidate and len(candidate) <= 45 and not candidate.endswith("."):
        mapped = _ALIAS_COMPACT.get(_compact_alpha(candidate))
        if mapped:
            return mapped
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


def _looks_like_heading_strict(line: str) -> bool:
    stripped = (line or "").strip()
    if not stripped:
        return False
    if _BULLET_RE.match(stripped) or _looks_like_contact(stripped):
        return False
    if _ISBN_RE.search(stripped):
        return False
    if ":" in stripped:
        left, _, right = stripped.partition(":")
        if right.strip():
            # Reject colons followed by content (e.g. "ISBN: 978-..." or prose).
            return False
        stripped_label = left.strip()
    else:
        stripped_label = stripped
    if not stripped_label:
        return False
    if len(stripped_label) > _MAX_HEADING_CHARS or len(stripped_label.split()) > _MAX_HEADING_WORDS:
        return False
    if _YEAR_OR_DATE_RANGE_RE.search(stripped_label) or _MONTH_YEAR_COMPACT_RE.search(stripped_label):
        return False
    if _ROLE_COMPANY_SEP_RE.search(stripped_label):
        return False
    # Canonical aliases are always trusted (including slash forms like "Skills / Technologies").
    if canonical_section_key(stripped_label) in HEADING_ALIASES:
        return True
    if not _looks_like_heading(stripped):
        return False
    if _ROLE_HINT_RE.search(stripped_label):
        return False
    if re.search(r"\d", stripped_label):
        return False
    if len(stripped_label.split()) == 1:
        if len(stripped_label) >= _MAX_CUSTOM_SINGLE_WORD_LEN:
            return False
        if re.search(r"[a-z][A-Z]", stripped_label):
            return False
    return True


def _is_canonical_heading(line: str) -> bool:
    stripped = (line or "").strip()
    if not stripped or _ISBN_RE.search(stripped):
        return False
    if ":" in stripped:
        left, _, right = stripped.partition(":")
        if right.strip():
            return False
        stripped = left.strip()
    if len(stripped) > _MAX_HEADING_CHARS or len(stripped.split()) > _MAX_HEADING_WORDS:
        return False
    return canonical_section_key(stripped) in HEADING_ALIASES


def match_section_heading(line: str) -> str | None:
    if not _looks_like_heading_strict(line):
        return None
    label = line.rstrip(":").strip()
    canonical = canonical_section_key(label)
    if canonical in HEADING_ALIASES:
        return canonical
    return _slug_kind(label)


def extract_sections(text: str, schema_version: str = "resume-extraction-v1") -> dict[str, Any]:
    """Return structural extraction with strict heading checks and canonical keys."""
    raw: dict[str, list[str]] = {}
    unclassified: list[str] = []
    current: str | None = None
    seen_headings: list[str] = []
    pending_blank = False
    first_content_line = True
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            pending_blank = True
            continue
        if re.fullmatch(r"[-_=]{5,}", line):
            continue
        if first_content_line and _looks_like_resume_name(line):
            raw.setdefault("contact", []).append(line)
            current = "contact"
            first_content_line = False
            pending_blank = False
            continue
        is_canonical = _is_canonical_heading(line)
        is_strict_custom = (
            not is_canonical
            and _looks_like_heading_strict(line)
            and (line.isupper() or line.endswith(":"))
            and (pending_blank or current is None or current == "contact")
        )
        if is_canonical or is_strict_custom:
            label = line.rstrip(":").strip()
            canonical = canonical_section_key(label)
            kind = canonical if canonical in HEADING_ALIASES else _slug_kind(label)
            current = kind
            raw.setdefault(current, [])
            if label not in seen_headings:
                seen_headings.append(label)
            pending_blank = False
            first_content_line = False
            continue
        if current is None and _looks_like_contact(line):
            raw.setdefault("contact", []).append(line)
            pending_blank = False
            first_content_line = False
            continue
        if current is None:
            unclassified.append(line)
            pending_blank = False
            first_content_line = False
            continue
        if pending_blank and raw[current] and raw[current][-1] != "":
            raw[current].append("")
        pending_blank = False
        first_content_line = False
        raw[current].append(line)

    sections_raw: dict[str, list[str]] = {}
    for key, lines in raw.items():
        items = _group_items(key, [ln for ln in lines if ln is not None])
        if items:
            sections_raw[key] = items
    warnings: list[str] = []
    if not sections_raw:
        warnings.append("No section structure detected; review the full extracted text.")
    if unclassified and not sections_raw:
        sections_raw["body"] = unclassified
        unclassified = []
        warnings.append("Content stored under body because headings were not detected.")
    sections = canonicalize_sections(sections_raw)
    return {
        "schema_version": schema_version,
        "sections": sections,
        "unclassified_blocks": unclassified,
        "warnings": warnings,
        "corrections": {},
        "detected_headings": seen_headings,
        "extraction_method": "structural_layout_v1",
    }
