import re
from dataclasses import dataclass

from app.api.schemas import ProviderSuggestion
from app.features.resume_management.evidence import ResumeBlock, normalize_text, source_hash

NUMBER_PATTERN = re.compile(r"(?<!\w)(?:\d+(?:\.\d+)?%?|(?:19|20)\d{2})(?!\w)")
CONTACT_PATTERN = re.compile(r"https?://\S+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\+?\d[\d ()-]{7,}\d")
PROPER_TOKEN_PATTERN = re.compile(r"\b(?:[A-Z][a-z]+[A-Z]\w*|[A-Z]{2,}|[A-Z][\w.+#-]+)\b")
COMMON_CAPITALIZED = {
    # Standard resume action verbs (never company/skill proper nouns)
    "Accelerated",
    "Achieved",
    "Administered",
    "Analyzed",
    "Applied",
    "Architected",
    "Automated",
    "Built",
    "Collaborated",
    "Consolidated",
    "Constructed",
    "Containerized",
    "Coordinated",
    "Created",
    "Delivered",
    "Deployed",
    "Designed",
    "Developed",
    "Directed",
    "Documented",
    "Drove",
    "Enabled",
    "Engineered",
    "Enhanced",
    "Established",
    "Executed",
    "Expanded",
    "Facilitated",
    "Formulated",
    "Generated",
    "Guided",
    "Handled",
    "Hardened",
    "Headed",
    "Hosted",
    "Identified",
    "Implemented",
    "Improved",
    "Increased",
    "Initiated",
    "Integrated",
    "Launched",
    "Led",
    "Maintained",
    "Managed",
    "Mentored",
    "Modernized",
    "Monitored",
    "Operated",
    "Optimized",
    "Orchestrated",
    "Organized",
    "Overhauled",
    "Owned",
    "Partnered",
    "Performed",
    "Pioneered",
    "Planned",
    "Presented",
    "Prioritized",
    "Produced",
    "Productionized",
    "Programmed",
    "Provided",
    "Published",
    "Redesigned",
    "Reduced",
    "Refactored",
    "Resolved",
    "Restructured",
    "Revamped",
    "Scaled",
    "Secured",
    "Simplified",
    "Solved",
    "Spearheaded",
    "Standardized",
    "Streamlined",
    "Strengthened",
    "Structured",
    "Supervised",
    "Supported",
    "Tested",
    "Trained",
    "Transformed",
    "Troubleshot",
    "Unified",
    "Upgraded",
    "Used",
    "Validated",
    "Verified",
    "Worked",
    "Wrote",
    # Common non-entity prose / role / descriptor words at sentence start or in headings
    "An",
    "And",
    "As",
    "At",
    "Backend",
    "By",
    "Core",
    "Cross-functional",
    "Data",
    "Distributed",
    "End-to-end",
    "Engineer",
    "Engineering",
    "Experienced",
    "For",
    "From",
    "Frontend",
    "Full",
    "Hands-on",
    "High-availability",
    "High-throughput",
    "In",
    "Infrastructure",
    "Into",
    "Junior",
    "Low-latency",
    "Modern",
    "Multi-year",
    "Of",
    "On",
    "Operational",
    "Over",
    "Passionate",
    "Principal",
    "Production",
    "Proven",
    "Reliable",
    "Resilient",
    "Results-driven",
    "Scalable",
    "Seasoned",
    "Senior",
    "Server-side",
    "Software",
    "Staff",
    "Strong",
    "Systems",
    "Technical",
    "The",
    "To",
    "Versatile",
    "With",
}
@dataclass(frozen=True)
class ValidationResult:
    status: str
    issues: list[str]
    source_hash: str
def _tokens(value: str) -> set[str]:
    return {token.strip(".").casefold() for token in re.findall(r"[A-Za-z][A-Za-z0-9.+#-]*", value) if token.strip(".")}
_NEGATION_CLAUSE_RE = re.compile(
    r"(?:have not|haven't|has not|hasn't|never|not yet|no experience(?:\s+with)?|without|not familiar(?:\s+with)?|do not|don't)\s+[^.;!\n]+",
    re.IGNORECASE,
)
_PLANNED_CLAUSE_RE = re.compile(
    r"(?:planning to learn|plan to learn|currently learning|learning|studying|exploring|want to learn|interested in learning|aspiring to)\s+[^.;!\n]+",
    re.IGNORECASE,
)
_ADVISORY_RE = re.compile(r"\b(?:advis(?:ed|ing)|consult(?:ed|ing)|consultant|evaluat(?:ed|ing))\b", re.IGNORECASE)
_HANDS_ON_RE = re.compile(r"\b(?:architected|built|implemented|engineered|developed|owned|operated)\b", re.IGNORECASE)
_QUALIFIER_RE = re.compile(r"\b(?:advis(?:ed|ing)|consult(?:ed|ing)|consultant|evaluat(?:ed|ing)|not\s+used|never\s+used|no\s+experience|planning\s+to|learning|studying)\b", re.IGNORECASE)


_CLAUSE_STOPWORDS = {
    "a", "an", "and", "as", "at", "be", "but", "by", "currently", "do", "don't", "experience",
    "exploring", "familiar", "for", "from", "has", "hasn't", "have", "haven't", "in", "interested",
    "into", "is", "it", "learn", "learning", "never", "next", "no", "not", "of", "on", "or",
    "plan", "planning", "production", "quarter", "studying", "that", "the", "to", "used", "want",
    "with", "without", "yet", "aspiring",
}


def _clause_tokens(pattern: re.Pattern[str], text: str) -> set[str]:
    tokens: set[str] = set()
    for match in pattern.finditer(text or ""):
        tokens.update(_tokens(match.group(0)))
    return tokens - _CLAUSE_STOPWORDS


def _affirmative_tokens(text: str) -> set[str]:
    cleaned = _NEGATION_CLAUSE_RE.sub(" ", text or "")
    cleaned = _PLANNED_CLAUSE_RE.sub(" ", cleaned)
    return _tokens(cleaned)


def _resolve_block(ref: str, blocks: dict[str, ResumeBlock]) -> ResumeBlock | None:
    if ref in blocks:
        return blocks[ref]
    for blk in blocks.values():
        if blk.immutable_id and blk.immutable_id == ref:
            return blk
    return None


def validate_suggestion(
    suggestion: ProviderSuggestion,
    blocks: dict[str, ResumeBlock],
    requested_sections: set[str],
) -> ValidationResult:
    issues: list[str] = []
    block = _resolve_block(suggestion.source_block_id, blocks)
    if block is None:
        return ValidationResult("blocked", ["unknown_source_block"], "")
    current_hash = source_hash(block.text)
    if normalize_text(suggestion.source_text) != normalize_text(block.text):
        issues.append("source_text_mismatch")
    if block.section_key != suggestion.section_key or suggestion.section_key not in requested_sections:
        issues.append("unsupported_section")
    if suggestion.section_key in {"contact", "links"} or CONTACT_PATTERN.search(suggestion.proposed_text):
        issues.append("contact_change_blocked")
    cited_resolved = [_resolve_block(reference, blocks) for reference in suggestion.evidence_references]
    cited = [b for b in cited_resolved if b is not None]
    if len(cited) != len(suggestion.evidence_references) or not cited:
        issues.append("unsupported_evidence_reference")
    evidence_text = " ".join(item.text for item in cited)

    # Cross-employer isolation: an experience block rewrite cannot pull entities or numbers from other employers
    scope_text = block.text if suggestion.section_key == "experience" else evidence_text
    scope_numbers = set(NUMBER_PATTERN.findall(scope_text))
    proposed_numbers = set(NUMBER_PATTERN.findall(suggestion.proposed_text))
    if proposed_numbers - scope_numbers:
        if suggestion.section_key == "experience" and (proposed_numbers - set(NUMBER_PATTERN.findall(block.text))) & set(NUMBER_PATTERN.findall(evidence_text)):
            issues.append("cross_employer_attribution")
        else:
            issues.append("unsupported_number_or_date")

    scope_entities = set(PROPER_TOKEN_PATTERN.findall(scope_text))
    proposed_entities = set(PROPER_TOKEN_PATTERN.findall(suggestion.proposed_text)) - COMMON_CAPITALIZED
    if proposed_entities - scope_entities:
        if suggestion.section_key == "experience" and (proposed_entities - set(PROPER_TOKEN_PATTERN.findall(block.text))) & set(PROPER_TOKEN_PATTERN.findall(evidence_text)):
            issues.append("cross_employer_attribution")
        else:
            issues.append("unsupported_entity_or_skill")

    # Statement-level negation & planned-skill check:
    # A skill appearing ONLY in negated or planned clauses cannot be presented affirmatively.
    negated_toks = _clause_tokens(_NEGATION_CLAUSE_RE, evidence_text)
    planned_toks = _clause_tokens(_PLANNED_CLAUSE_RE, evidence_text)
    affirm_toks = _affirmative_tokens(evidence_text)
    proposed_toks = _tokens(suggestion.proposed_text)
    if (negated_toks - affirm_toks) & proposed_toks and not _NEGATION_CLAUSE_RE.search(suggestion.proposed_text):
        issues.append("negated_skill_overstatement")
    if (planned_toks - affirm_toks) & proposed_toks and not _PLANNED_CLAUSE_RE.search(suggestion.proposed_text):
        issues.append("planned_skill_overstatement")

    # Advisory / consulting overstatement check:
    if _ADVISORY_RE.search(block.text) and not _HANDS_ON_RE.search(block.text):
        if _HANDS_ON_RE.search(suggestion.proposed_text) and not _ADVISORY_RE.search(suggestion.proposed_text):
            issues.append("advisory_overstatement")

    # Multi-block summary blending: if summary cites a short/advisory block alongside a multi-year claim, require confirmation
    if suggestion.section_key == "summary" and any(_ADVISORY_RE.search(b.text) for b in cited):
        if NUMBER_PATTERN.search(suggestion.proposed_text) and not _ADVISORY_RE.search(suggestion.proposed_text):
            issues.append("advisory_duration_blending")

    source_tokens = _tokens(block.text)
    overlap = len(source_tokens & proposed_toks) / max(1, len(source_tokens))
    if overlap < 0.2:
        issues.append("meaning_change_risk")
    if len(suggestion.proposed_text) > max(400, len(block.text) * 3):
        issues.append("excessive_rewrite")
    blocking = {
        "source_text_mismatch",
        "unsupported_section",
        "contact_change_blocked",
        "unsupported_evidence_reference",
        "unsupported_number_or_date",
        "unsupported_entity_or_skill",
        "cross_employer_attribution",
        "negated_skill_overstatement",
        "planned_skill_overstatement",
        "advisory_overstatement",
        "advisory_duration_blending",
        "meaning_change_risk",
        "excessive_rewrite",
    }
    status = "blocked" if any(issue in blocking for issue in issues) else ("warning" if issues else "passed")
    return ValidationResult(status, issues, current_hash)
def is_source_stale(expected_hash: str, current_text: str) -> bool:
    return expected_hash != source_hash(current_text)
