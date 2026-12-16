import re
from dataclasses import asdict, dataclass
from typing import Any

from app.features.document_parsing.service import sha256_bytes


@dataclass(frozen=True)
class ResumeBlock:
    block_id: str
    section_key: str
    text: str
    source_hash: str
    line_index: int = 0
    immutable_id: str = ""
@dataclass(frozen=True)
class ResumeFact:
    fact_type: str
    normalized_value: str
    display_value: str
    source_block_id: str
def normalize_text(value: str) -> str:
    return " ".join(value.split())
def source_hash(value: str) -> str:
    return sha256_bytes(normalize_text(value).encode("utf-8"))
def _section_lines(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value] if value.strip() else []
    if isinstance(value, list):
        return [str(item) for item in value if str(item).strip()]
    return []
def build_blocks(structured_content: dict[str, Any]) -> list[ResumeBlock]:
    sections = structured_content.get("sections")
    if not isinstance(sections, dict):
        return []
    blocks: list[ResumeBlock] = []
    for section_key, value in sections.items():
        safe_section = re.sub(r"[^a-z0-9_-]", "-", str(section_key).lower()).strip("-")
        for index, text in enumerate(_section_lines(value), start=1):
            normalized = normalize_text(text)
            digest = source_hash(normalized)
            blocks.append(
                ResumeBlock(
                    block_id=f"{safe_section}-{index}",
                    section_key=safe_section,
                    text=normalized,
                    source_hash=digest,
                    line_index=index - 1,
                    immutable_id=f"{safe_section}:{digest[:12]}",
                )
            )
    return blocks
def _fact_values(block: ResumeBlock) -> list[tuple[str, str]]:
    values: list[tuple[str, str]] = []
    if block.section_key == "skills":
        for value in re.split(r"[,|;/]", block.text):
            if value.strip():
                values.append(("skill", value.strip()))
    if block.section_key in {"experience", "projects", "education", "certifications", "languages"}:
        for value in re.findall(r"\b(?:[A-Z][\w.+#-]*)(?:\s+[A-Z][\w.+#-]*){0,4}\b", block.text):
            values.append(("entity", value))
    for value in re.findall(r"(?<!\w)(?:\d+(?:\.\d+)?%?|(?:19|20)\d{2})(?!\w)", block.text):
        values.append(("number_or_date", value))
    for value in re.findall(r"https?://\S+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", block.text):
        values.append(("contact_or_url", value.rstrip(".,;")))
    return values
def build_fact_inventory(blocks: list[ResumeBlock]) -> list[ResumeFact]:
    seen: set[tuple[str, str, str]] = set()
    facts: list[ResumeFact] = []
    for block in blocks:
        for fact_type, value in _fact_values(block):
            normalized = normalize_text(value).casefold()
            key = (fact_type, normalized, block.block_id)
            if normalized and key not in seen:
                seen.add(key)
                facts.append(ResumeFact(fact_type, normalized, value, block.block_id))
    return facts
_NEGATION_RE = re.compile(
    r"(?:have not|haven't|has not|hasn't|never|not yet|no experience(?:\s+with)?|without|not familiar(?:\s+with)?|do not|don't)\s+[^.;!\n]+",
    re.IGNORECASE,
)
_PLANNED_RE = re.compile(
    r"(?:planning to learn|plan to learn|currently learning|learning|studying|exploring|want to learn|interested in learning|aspiring to)\s+[^.;!\n]+",
    re.IGNORECASE,
)
_ADVISORY_RE = re.compile(r"\b(?:advis(?:ed|ing)|consult(?:ed|ing)|consultant|evaluat(?:ed|ing))\b", re.IGNORECASE)
_HANDS_ON_RE = re.compile(r"\b(?:architected|built|implemented|engineered|developed|owned|operated)\b", re.IGNORECASE)


def extract_verified_skills(blocks: list[ResumeBlock]) -> list[dict[str, str]]:
    """Extract affirmative skills from skills blocks, excluding negated or planned clauses."""
    verified: list[dict[str, str]] = []
    seen: set[str] = set()
    for block in blocks:
        if block.section_key != "skills":
            continue
        cleaned = _NEGATION_RE.sub(" ", block.text)
        cleaned = _PLANNED_RE.sub(" ", cleaned)
        cleaned = re.sub(r"^\s*skills\s*:\s*", "", cleaned, flags=re.IGNORECASE)
        for raw in re.split(r"[,|;/]", cleaned):
            skill = normalize_text(raw).strip(" .")
            key = skill.casefold()
            if skill and len(skill) <= 60 and key not in seen:
                seen.add(key)
                verified.append({"skill": skill, "source_block_id": block.block_id})
    return verified


def extract_supported_statements(blocks: list[ResumeBlock]) -> list[dict[str, Any]]:
    """Build statement-level evidence metadata so rewrites stay bound to block boundaries."""
    statements: list[dict[str, Any]] = []
    for block in blocks:
        has_negation = bool(_NEGATION_RE.search(block.text))
        has_planned = bool(_PLANNED_RE.search(block.text))
        is_advisory_only = bool(_ADVISORY_RE.search(block.text) and not _HANDS_ON_RE.search(block.text))
        statements.append(
            {
                "block_id": block.block_id,
                "section_key": block.section_key,
                "text": block.text,
                "has_negated_clause": has_negation,
                "has_planned_clause": has_planned,
                "is_advisory_only": is_advisory_only,
            }
        )
    return statements


def evidence_bundle(
    structured_content: dict[str, Any], requested_sections: list[str]
) -> tuple[list[ResumeBlock], list[ResumeFact], dict[str, Any]]:
    blocks = build_blocks(structured_content)
    selected = [block for block in blocks if block.section_key in requested_sections]
    facts = build_fact_inventory(blocks)
    payload = {
        "selected_blocks": [asdict(block) for block in selected],
        "verified_facts": [asdict(fact) for fact in facts],
        "verified_skills": extract_verified_skills(blocks),
        "supported_statements": extract_supported_statements(blocks),
    }
    return blocks, facts, payload
