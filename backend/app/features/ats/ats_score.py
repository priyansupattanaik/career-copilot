
from __future__ import annotations

import hashlib
import json
import re
from functools import lru_cache
from dataclasses import dataclass
from typing import Any

ALGORITHM_VERSION = "evidence-keyword-coverage-v6-nemotron"
CONFIRMED_ALGORITHM_VERSION = "evidence-keyword-coverage-v8-contextual"
CONFIRMED_ALGORITHM_VERSIONS = (
    "evidence-keyword-coverage-v7-confirmed",
    CONFIRMED_ALGORITHM_VERSION,
)
EVIDENCE_MATCH_STATUS = {
    "strong": "strong_match",
    "partial": "partial_match",
    "missing": "not_found",
}
# Leading ".X" captures .NET-style tokens; mid-token . / + # - stay allowed.
TOKEN_PATTERN = re.compile(r"(?:[a-zA-Z]|\.[a-zA-Z])[a-zA-Z0-9+#./-]*")
# Slash-compound segments (CI, CD, TCP, IP, PL, SQL, …) stay joined when every
# piece is this short; longer words (Python/Java) are treated as list items.
_SLASH_COMPOUND_MAX_SEGMENT_LEN = 4
SHORT_TECH_TERMS = {"ai", "bi", "go", "ml", "r", "ui", "ux", "js", "ts", "c", "c++", "c#"}
STOP_WORDS = {
    "about", "also", "and", "are", "been", "being", "candidate", "company",
    "description", "excellent", "experience", "familiarity", "for", "from",
    "have", "ideal", "including", "job", "knowledge", "must", "need", "our",
    "preferred", "required", "requirements", "responsibilities", "role", "should",
    "skills", "strong", "team", "that", "the", "their", "this", "using", "with",
    "work", "years", "you", "your", "will", "within", "ability", "looking", "join",
    "etc", "such", "well", "good", "plus", "we", "a", "an", "be", "can", "could",
    "would", "person", "people", "value", "collaborative", "motivated", "passionate",
    "proficiency", "nice-to-have", "nice to have",
}
# Section-label patterns only — bare substring markers (e.g. "bonus" in "bonus culture")
# must not flip weight for following requirement lines.
PREFERRED_SECTION_RE = re.compile(
    r"(?i)^\s*(?:preferred|nice\s*to\s*have|nice-to-have|desired)\b"
    r"|^\s*(?:bonus|plus)\s*:"
)
REQUIRED_SECTION_RE = re.compile(
    r"(?i)^\s*(?:required|must\s*have|must-have|minimum|qualifications|requirements)\b"
)
# Exit multi-line requirement blocks when these non-skill sections begin.
JD_SECTION_EXIT_RE = re.compile(
    r"(?i)^\s*(?:about\s+(?:us|the\s+company)|benefits|what\s+we\s+offer|culture|"
    r"equal\s+opportunity|how\s+to\s+apply|location|compensation|salary|"
    r"objectives?\s+of\s+the\s+role|key\s+responsibilities|responsibilities)\b"
)
JD_SIGNAL_SECTION_RE = re.compile(
    r"(?i)^\s*(?:objectives?\s+of\s+the\s+role|key\s+responsibilities|responsibilities)\b"
)
PREFERRED_MARKERS = ("preferred", "nice to have", "nice-to-have", "desired")
REQUIRED_MARKERS = ("required", "must have", "must-have", "minimum", "qualifications")
ALIAS_GROUPS: dict[str, tuple[str, ...]] = {
    "javascript": ("javascript", "js", "ecmascript", "es6"),
    "typescript": ("typescript", "ts"),
    "react": ("react", "react.js", "reactjs"),
    "next.js": ("next.js", "nextjs", "next js"),
    "vue": ("vue", "vue.js", "vuejs"),
    "angular": ("angular", "angularjs", "angular.js"),
    "node.js": ("node.js", "nodejs", "node js"),
    "express.js": ("express.js", "expressjs", "express"),
    "tailwind css": ("tailwind css", "tailwindcss", "tailwind"),
    "postgresql": ("postgresql", "postgres", "postgre sql", "psql"),
    "mongodb": ("mongodb", "mongo", "mongo db"),
    "kubernetes": ("kubernetes", "k8s"),
    "docker": ("docker", "docker compose", "docker-compose"),
    "aws": ("aws", "amazon web services"),
    "gcp": ("gcp", "google cloud", "google cloud platform"),
    "azure": ("azure", "microsoft azure"),
    "spark": ("apache spark", "spark", "pyspark"),
    "scikit-learn": ("scikit-learn", "sklearn", "scikit learn"),
    "hugging face": ("hugging face", "huggingface"),
    "github actions": ("github actions", "gh actions"),
    "machine learning": ("machine learning", "ml"),
    "deep learning": ("deep learning", "neural networks"),
    "natural language processing": ("nlp", "natural language processing"),
    "artificial intelligence": ("artificial intelligence", "ai"),
    "ci/cd": (
        "ci/cd",
        "ci cd",
        "continuous integration",
        "continuous delivery",
        "ci/cd pipelines",
        "ci/cd pipeline",
        "jenkins",
        "github actions",
        "gitlab ci",
        "circleci",
        "jenkins pipeline",
    ),
    ".net": (".net", "dotnet", "dot net", "asp.net"),
    "c++": ("c++", "cpp"),
    "c#": ("c#", "csharp", "c sharp"),
    "go": ("go", "golang"),
    "graphql": ("graphql", "graph ql"),
    "rest api": ("rest api", "rest apis", "restful api", "restful apis"),
    "api": ("api", "apis"),
    "microservices": ("microservices", "micro-services", "micro services"),
    "distributed systems": ("distributed systems", "distributed computing"),
    "system design": ("system design", "systems design"),
    "bash": ("bash", "bash scripting", "shell scripting"),
    "llm": ("llm", "llms", "large language model", "large language models"),
    "rag": ("rag", "retrieval augmented generation", "retrieval-augmented generation"),
}
ALIAS_TO_CANONICAL = {
    alias: canonical
    for canonical, aliases in ALIAS_GROUPS.items()
    for alias in aliases
}
KNOWN_TECH_TERMS = {
    "aws", "azure", "gcp", "fastapi", "flask", "django", "java", "kotlin", "swift", "rust",
    "python", "php", "ruby", "scala", "c++", "c#", "go", "sql", "nosql", "mysql", "mongodb", "dynamodb",
    "redis", "graphql", "html", "css", "tailwind css", "next.js", "react", "react native",
    "angular", "vue", "express.js", "spring", "git", "github", "github actions", "gitlab", "linux", "bash",
    "terraform", "jenkins", "figma", "pandas", "numpy", "pytorch", "tensorflow", "spark", "hadoop", "airflow",
    "snowflake", "databricks", "tableau", "power bi", "excel", "selenium", "playwright", "docker", "pytest",
    "vitest", "jest", "cypress", "storybook", "supabase", "prisma",
    "kafka", "prometheus", "grpc", "ansible", "nginx", "rabbitmq", "elasticsearch", "dbt",
    "looker", "sqs", "ec2", "s3", "lambda", "cuda", "latex", "mlflow", "hugging face",
    "ml", "deep learning", "natural language processing", "bert", "gpt", "computer vision", "opencv", "yolo", "mlops",
    "scikit-learn", "keras", "data science", "data structures", "data modeling", "model monitoring",
    "microservices", "distributed systems", "system design",
    "llm fine-tuning", "langchain", "langgraph", "vector database", "chroma", "faiss", "pinecone",
    "streamlit", "sqlalchemy", "openai", "aws sagemaker", "azure openai", "bedrock",
}
RELEVANT_LINE_MARKERS = (
    "required", "must have", "qualifications", "requirements", "skills", "technologies",
    "technical", "responsibilities", "experience with", "proficient", "preferred", "nice to have",
)
@dataclass(frozen=True)
class AtsEvidenceItem:
    requirement: str
    matched: bool
    resume_evidence: str | None
    resume_section: str | None
    score_contribution: float
    explanation: str
    requirement_type: str = "required"
    priority: str = "critical"
    match_strength: str = "missing"
    suggested_section: str = "skills"
    matched_alias: str | None = None
@dataclass(frozen=True)
class AtsScore:
    overall_score: float
    matched_terms: list[str]
    missing_terms: list[str]
    evidence: list[AtsEvidenceItem]
    partial_terms: list[str] | None = None
    required_score: float = 0.0
    preferred_score: float = 0.0
    section_summary: dict[str, list[str]] | None = None
    algorithm_version: str = ALGORITHM_VERSION
    @property
    def breakdown(self) -> dict[str, object]:
        partial = self.partial_terms or []
        return {
            "method": "keyword_coverage",
            "algorithm_version": self.algorithm_version,
            "matched_count": len(self.matched_terms),
            "partial_count": len(partial),
            "missing_count": len(self.missing_terms),
            "total_terms": len(self.evidence),
            "matched_terms": self.matched_terms,
            "partial_terms": partial,
            "missing_terms": self.missing_terms,
            "required_score": self.required_score,
            "preferred_score": self.preferred_score,
            "section_summary": self.section_summary or {},
            "keyword_coverage_score": self.overall_score,
            "truthfulness": (
                "Evidence quotes the confirmed input, which can contain candidate edits."
                if self.algorithm_version in CONFIRMED_ALGORITHM_VERSIONS
                else "Evidence comes from the legacy combined resume corpus."
            ),
        }
def evidence_match_status(match_strength: str) -> str:
    return EVIDENCE_MATCH_STATUS.get(match_strength, "unverified")


def ats_source_fingerprint(
    resume_plain_text: str | None,
    structured_content: Any,
    job_raw_text: str | None,
    *,
    resume_confirmed_at: str | None = None,
    job_confirmed_at: str | None = None,
) -> str:
    """Stable hash of the inputs that determine an ATS score.

    Used to skip returning a cached analysis after in-place resume/JD edits
    that keep the same version / job document ids.
    """
    payload = {
        "resume_plain": resume_plain_text or "",
        "resume_structured": structured_content if isinstance(structured_content, dict) else {},
        "resume_confirmed_at": resume_confirmed_at or "",
        "job_raw": job_raw_text or "",
        "job_confirmed_at": job_confirmed_at or "",
        "algorithm": ALGORITHM_VERSION,
    }
    raw = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _normalize(text: str) -> str:
    value = (text or "").casefold().replace("&", " and ")
    value = value.replace("–", "-").replace("—", "-")
    value = re.sub(r"[\u2018\u2019]", "'", value)
    value = re.sub(r"[^a-z0-9+#./\s-]", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def _clean_token(raw: str) -> str:
    """Normalize a matched tech token without dropping a leading '.' (.net)."""
    token = (raw or "").casefold().strip()
    token = token.rstrip(".-/")
    if token.startswith("."):
        # Keep the leading dot; only strip other edge junk after it if any.
        return token
    return token.lstrip(".-/")


def _tokens(text: str) -> list[str]:
    return [
        cleaned
        for match in TOKEN_PATTERN.finditer(text or "")
        if (cleaned := _clean_token(match.group(0)))
    ]


def _canonical(value: str) -> str:
    normalized = _normalize(value)
    # Preserve leading '.' for .net-style tokens after normalize/strip.
    if normalized.startswith("."):
        return ALIAS_TO_CANONICAL.get(normalized, normalized)
    stripped = normalized.strip(".-/")
    return ALIAS_TO_CANONICAL.get(stripped, stripped) if stripped else normalized


def _is_slash_compound_segment(segment: str) -> bool:
    """True when a slash piece looks like part of a compound tech token (CI, SQL).

    Shape-based only — no hard-coded term list. Long words (Python) fail so
    slash-delimited skill lists still split.
    """
    cleaned = (segment or "").strip()
    if not cleaned or len(cleaned) > _SLASH_COMPOUND_MAX_SEGMENT_LEN:
        return False
    return bool(re.fullmatch(r"[A-Za-z0-9+#.\-]+", cleaned))


def _split_slash_separated(text: str) -> list[str]:
    """Split on '/' only when segments look like a list, not a compound token."""
    value = (text or "").strip()
    if not value or "/" not in value or " " in value:
        return [value] if value else []
    segments = [part.strip() for part in value.split("/")]
    if not all(segments):
        return [value]
    if all(_is_slash_compound_segment(part) for part in segments):
        return [value]
    return [part for part in segments if part]


def _split_requirement_chunks(payload: str) -> list[str]:
    """Split list-style skill payloads without breaking CI/CD-style compounds.

    Clear list separators first; '/' is handled shape-first so short/short
    compounds stay one chunk while Python/Java still splits.
    """
    chunks: list[str] = []
    # Do not split on '.' so Node.js / Next.js stay intact.
    for part in re.split(r"[,;|\u2022]|\s+(?:and|or)\s+", payload or "", flags=re.IGNORECASE):
        cleaned = part.strip()
        if not cleaned:
            continue
        chunks.extend(_split_slash_separated(cleaned))
    return chunks


def _requirement_kind_rank(kind: str) -> int:
    """Higher rank wins when the same term appears under multiple labels."""
    return 1 if kind == "required" else 0
def _section_from_heading(line: str) -> str | None:
    header = _normalize(line).strip("-:| ")
    if not header or len(header) > 60:
        return None
    if len(header.split()) > 8:
        return None
    slug = re.sub(r"[^a-z0-9]+", "_", header).strip("_")
    return slug[:40] or None
_BULLET_START_RE = re.compile(r"^(?:[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25CF\u25CB*\-–—]|\d+[.)])\s+")
_KNOWN_RESUME_HEADINGS = {
    "summary", "objective", "profile", "about", "experience", "work experience",
    "professional experience", "employment", "education", "skills", "technical skills",
    "core skills", "projects", "selected projects", "publications", "certifications",
    "awards", "honors", "leadership", "activities", "volunteering", "languages",
    "coursework", "relevant coursework", "open source", "patents",
}


def _is_resume_section_heading(line: str, pending_blank: bool) -> str | None:
    heading = _section_from_heading(line)
    if not heading or line.endswith(".") or len(line.split()) > 6:
        return None
    norm = _normalize(line).strip("-:| ")
    if norm in _KNOWN_RESUME_HEADINGS:
        return heading
    if pending_blank:
        words = re.findall(r"[A-Za-z]+", line)
        titled = sum(1 for w in words if w[:1].isupper())
        if line.isupper() or line.endswith(":") or (words and titled / len(words) >= 0.8):
            return heading
    return None


def _is_wrapped_continuation(prev_line: str, cur_line: str) -> bool:
    """True when cur_line is a PDF-wrapped continuation of prev_line's bullet/sentence."""
    if not prev_line or not cur_line:
        return False
    if _BULLET_START_RE.match(cur_line):
        return False
    if re.match(r"^[^:]{2,40}:\s+.+$", cur_line):
        return False
    # If previous line ended cleanly with sentence punctuation, don't merge.
    if prev_line[-1] in ".!?":
        return False
    # Merge if previous line started with a bullet or is a long narrative line (> 40 chars)
    # and current line starts with a lowercase letter, digit, or tech continuation.
    prev_is_narrative = bool(_BULLET_START_RE.match(prev_line)) or len(prev_line) >= 48
    if not prev_is_narrative:
        return False
    if len(prev_line) + len(cur_line) > 520:
        return False
    if cur_line[0].islower() or cur_line[0].isdigit() or prev_line.endswith((",", "-", "–", "/", "(")):
        return True
    # Also merge wrapped PDF bullet continuations when prev line is a bullet without terminal punctuation
    if _BULLET_START_RE.match(prev_line) and not re.search(r"\b(?:19|20)\d{2}\b", cur_line):
        return True
    return False


def _plain_resume_lines(resume_text: str) -> list[tuple[str, str]]:
    """Parse plain resume text into (line, section_slug) pairs, joining PDF-wrapped bullets."""
    section = "body"
    result: list[tuple[str, str]] = []
    pending_blank = True
    for raw in (resume_text or "").splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if not line:
            pending_blank = True
            continue
        inline = re.match(r"^([^:]{2,40}):\s*(.+)$", line)
        if inline:
            heading = _section_from_heading(inline.group(1))
            if heading and len(inline.group(1).split()) <= 6:
                section = heading
                body = inline.group(2).strip()
                if body:
                    result.append((body, section))
                pending_blank = False
                continue
        heading = _is_resume_section_heading(line, pending_blank)
        if heading:
            section = heading
            pending_blank = False
            continue
        if (
            not pending_blank
            and result
            and result[-1][1] == section
            and _is_wrapped_continuation(result[-1][0], line)
        ):
            prev_text, prev_sec = result[-1]
            if prev_text.endswith("-") and len(prev_text) >= 2 and prev_text[-2].isalpha() and line[0].islower():
                result[-1] = (prev_text[:-1] + line, prev_sec)
            else:
                result[-1] = (f"{prev_text} {line}", prev_sec)
        else:
            result.append((line, section))
        pending_blank = False
    return result


def _structured_resume_lines(
    structured_sections: dict[str, list[str]] | None,
) -> list[tuple[str, str]]:
    if not structured_sections:
        return []
    result: list[tuple[str, str]] = []
    for section, items in structured_sections.items():
        for item in items or []:
            for raw in str(item or "").splitlines():
                line = re.sub(r"\s+", " ", raw).strip()
                if line:
                    result.append((line, str(section)))
    return result


def _resume_lines(
    resume_text: str,
    structured_sections: dict[str, list[str]] | None = None,
) -> list[tuple[str, str]]:
    """Build the evidence corpus from structured sections and plain text.

    Structured lines keep section labels when present. Plain-text lines that
    structured extraction missed are unioned in so incomplete structure cannot
    hide confirmed source text from scoring.
    """
    structured = _structured_resume_lines(structured_sections)
    plain = _plain_resume_lines(resume_text)
    if not structured:
        return plain
    if not plain:
        return structured
    seen = {_normalize(line) for line, _ in structured if _normalize(line)}
    merged = list(structured)
    for line, section in plain:
        key = _normalize(line)
        if key and key not in seen:
            merged.append((line, section))
            seen.add(key)
    return merged


def _classify_requirement(line: str, previous_type: str) -> str:
    """Classify a JD line as required/preferred using section-label patterns only."""
    if PREFERRED_SECTION_RE.search(line or ""):
        return "preferred"
    if REQUIRED_SECTION_RE.search(line or ""):
        return "required"
    # Mid-line preferred labels (e.g. "… Preferred: Docker")
    if re.search(r"(?i)\b(?:preferred|nice\s*to\s*have|nice-to-have|desired)\s*:", line or ""):
        return "preferred"
    if re.search(r"(?i)\b(?:required|must\s*have|must-have)\s*:", line or ""):
        return "required"
    return previous_type
def _candidate_terms_legacy(text: str, limit: int = 80) -> list[tuple[str, str]]:
    candidates: list[tuple[str, str]] = []
    # Canonical term -> requirement kind (upgrade preferred → required on re-hit).
    seen: dict[str, str] = {}
    current_type = "required"
    known = set(ALIAS_GROUPS)
    for raw in (text or "").splitlines() or [text]:
        line = raw.strip()
        if not line:
            continue
        preferred_start = re.search(
            r"(?i)\b(?:preferred|nice to have|nice-to-have|bonus|desired)\s*:", line
        )
        classification_text = line[: preferred_start.start()] if preferred_start else line
        current_type = _classify_requirement(classification_text, current_type)
        segments = re.split(
            r"(?i)(?=\b(?:preferred|nice to have|nice-to-have|bonus|desired)\s*:)",
            line,
        )
        for segment in segments:
            segment_type = (
                "preferred"
                if re.match(r"(?i)\s*(?:preferred|nice to have|nice-to-have|bonus|desired)\s*:", segment)
                else current_type
            )
            segment = re.sub(r"^[^:]{0,50}:\s*", "", segment)
            for chunk in _split_requirement_chunks(segment):
                tokens = [token for token in _tokens(chunk) if token not in STOP_WORDS]
                if not tokens:
                    continue
                for size in (3, 2, 1):
                    if size > len(tokens):
                        continue
                    for index in range(len(tokens) - size + 1):
                        phrase = " ".join(tokens[index : index + size])
                        if size == 1 and len(phrase) < 3 and phrase not in SHORT_TECH_TERMS:
                            continue
                        if size == 1 and phrase in STOP_WORDS:
                            continue
                        canonical = _canonical(phrase)
                        if size == 1 and any(
                            canonical in multi.split() and multi_kind == segment_type
                            for multi, multi_kind in seen.items()
                            if " " in multi
                        ):
                            continue
                        if size >= 2 or canonical in known or len(phrase) >= 3:
                            if canonical in seen:
                                if _requirement_kind_rank(segment_type) > _requirement_kind_rank(
                                    seen[canonical]
                                ):
                                    seen[canonical] = segment_type
                                    for idx, (term, _kind) in enumerate(candidates):
                                        if term == canonical:
                                            candidates[idx] = (canonical, segment_type)
                                            break
                                continue
                            if len(candidates) >= limit:
                                continue
                            seen[canonical] = segment_type
                            candidates.append((canonical, segment_type))
    indexed = list(enumerate(candidates))
    indexed.sort(key=lambda pair: (0 if pair[1][0] in known else 1, pair[0]))
    return [item for _, item in indexed[:limit]]


def _term_boundary_pattern(alias: str) -> str:
    """Word-boundary pattern for aliases.

    Short tech tokens (go, r, ai, …) also treat hyphen as a boundary so
    ``go`` does not match inside ``go-to-market``.
    Leading-dot aliases (.net) must not match email TLDs (creative.net).
    """
    escaped = re.escape(alias)
    if alias.startswith("."):
        # Require a non-alnum boundary before the dot (start, space, punctuation).
        return rf"(?<![a-z0-9+#]){escaped}(?![a-z0-9+#])"
    if alias in SHORT_TECH_TERMS or len(alias) <= 2:
        return rf"(?<![a-z0-9+#.-]){escaped}(?![a-z0-9+#.-])"
    return rf"(?<![a-z0-9+#]){escaped}(?![a-z0-9+#])"


def _strip_requirement_value(value: str) -> str:
    """Strip list junk from a term without erasing a leading '.' (.net)."""
    text = _normalize(value).strip()
    text = re.sub(r"^[\s,:;|]+|[\s,:;|]+$", "", text)
    text = text.rstrip(".-/")
    if text.startswith("."):
        return text
    return text.lstrip(".-/")


def _candidate_terms(text: str, limit: int = 80) -> list[tuple[str, str]]:
    candidates: list[tuple[str, str]] = []
    # Canonical term only — same skill under required+preferred must not double-count.
    # Value is the stronger requirement kind seen so far (required wins over preferred).
    seen: dict[str, str] = {}
    current_type = "required"
    # When True, following plain (non-bullet) lines still yield known tech terms
    # until a non-skill section header ends the block.
    in_req_block = False
    allow_freeform = False
    known = set(ALIAS_GROUPS) | KNOWN_TECH_TERMS

    def add(value: str, kind: str) -> None:
        normalized = _strip_requirement_value(value)
        if not normalized:
            return
        canonical = _canonical(normalized)
        if canonical in STOP_WORDS or (len(canonical) < 2 and canonical not in SHORT_TECH_TERMS):
            return
        if canonical in seen:
            prior = seen[canonical]
            if _requirement_kind_rank(kind) > _requirement_kind_rank(prior):
                seen[canonical] = kind
                for idx, (term, _existing_kind) in enumerate(candidates):
                    if term == canonical:
                        candidates[idx] = (canonical, kind)
                        break
            return
        if len(candidates) >= limit:
            return
        seen[canonical] = kind
        candidates.append((canonical, kind))

    def add_known_terms(line: str, kind: str) -> None:
        normalized_line = _normalize(line)
        for term in sorted(known, key=len, reverse=True):
            surfaces = (_normalize(term),) + tuple(
                _normalize(alias) for alias in ALIAS_GROUPS.get(term, ())
            )
            if any(
                re.search(_term_boundary_pattern(surface), normalized_line)
                for surface in surfaces
                if surface
            ):
                add(term, kind)

    for raw in (text or "").splitlines() or [text]:
        line = raw.strip()
        if not line:
            continue
        if JD_SECTION_EXIT_RE.match(line):
            if JD_SIGNAL_SECTION_RE.match(line):
                # Responsibilities/objectives can contain real technical signals,
                # but their prose must not become one requirement per verb phrase.
                in_req_block = True
                allow_freeform = False
                current_type = "required"
            else:
                in_req_block = False
                allow_freeform = False
                continue
        if re.match(
            r"(?i)^\s*(?:required|preferred|qualifications|requirements|skills|"
            r"must\s*have|nice\s*to\s*have)\b",
            line,
        ):
            in_req_block = True
            allow_freeform = True
        segments = re.split(
            r"(?i)(?=\b(?:preferred|nice to have|nice-to-have|desired)\s*:)",
            line,
        )
        for segment in segments:
            if not segment.strip():
                continue
            preferred_segment = bool(
                re.match(
                    r"(?i)\s*(?:preferred|nice to have|nice-to-have|desired)\s*:",
                    segment,
                )
            )
            classified = _classify_requirement(segment, current_type)
            segment_type = "preferred" if preferred_segment else classified
            # Only sticky-update type from real section labels, not prose.
            if preferred_segment or PREFERRED_SECTION_RE.search(segment) or REQUIRED_SECTION_RE.search(segment):
                current_type = segment_type
            relevant_line = bool(
                re.search(
                    r"(?i)\b(?:" + "|".join(map(re.escape, RELEVANT_LINE_MARKERS)) + r")\b",
                    segment,
                )
            )
            bullet_line = bool(re.match(r"^[\u2022\u2023\u25E6*\-]\s+", segment))
            heading_only = bool(
                re.match(
                    r"(?i)^(?:required|preferred|qualifications|requirements|skills|"
                    r"must\s*have|nice\s*to\s*have)[^:]{0,40}:\s*$",
                    segment,
                )
            )
            if relevant_line or heading_only:
                in_req_block = True
            if not (relevant_line or bullet_line or in_req_block):
                continue
            add_known_terms(segment, segment_type)
            payload = re.sub(r"^[^:]{0,60}:\s*", "", segment).strip()
            for chunk in _split_requirement_chunks(payload):
                cleaned = re.sub(r"^[\-*\s]+|[.!?]+$", "", chunk).strip()
                # "Experience with Kafka" names the requirement explicitly, so
                # an unfamiliar term is still scorable.
                stripped_prefix = re.sub(
                    r"(?i)^(?:experience|proficiency|knowledge|expertise|familiarity|"
                    r"strong|solid|hands[- ]on|working)\s+(?:with|in|of|using)\s+",
                    "", cleaned,
                ).strip()
                prefix_removed = stripped_prefix != cleaned
                cleaned = stripped_prefix
                words = _tokens(cleaned)
                if not words or len(words) > 5:
                    continue
                if any(word in STOP_WORDS for word in words if word not in SHORT_TECH_TERMS):
                    continue
                normalized = _normalize(cleaned)
                if any(
                    f"/{normalized}" in known_term or f"{normalized}/" in known_term
                    for known_term in known
                ):
                    continue
                if normalized in known:
                    add(cleaned, segment_type)
                    continue
                original_words = [match.group(0) for match in TOKEN_PATTERN.finditer(cleaned)]
                technical_shape = any(
                    any(char in word for char in "+#./-")
                    or word[:1].isupper()
                    or (word.startswith(".") and len(word) > 1 and word[1:2].isalpha())
                    for word in original_words
                )
                if allow_freeform and len(words) <= 2 and (technical_shape or prefix_removed):
                    add(cleaned, segment_type)
    # Remove redundant generic sub-terms when a more specific canonical term was extracted
    # (e.g. 'rest api' subsumes 'api'; 'tailwind css' subsumes 'css'; 'github actions' subsumes 'github'
    # only if 'github' didn't appear separately; 'aws' already covers 'aws ec2').
    cand_set = {term for term, _ in candidates}
    subsumed: set[str] = set()
    if "rest api" in cand_set and "api" in cand_set:
        subsumed.add("api")
    if "tailwind css" in cand_set and "css" in cand_set:
        # Keep css only if 'html' or standalone 'css' (not preceded by tailwind) appears
        if not re.search(r"(?i)(?<!tailwind\s)\bcss\b", text or ""):
            subsumed.add("css")
    if "github actions" in cand_set and "github" in cand_set:
        if not re.search(r"(?i)\bgithub\b(?!\s+actions\b)", text or ""):
            subsumed.add("github")
    if "llm" in cand_set:
        for t in list(cand_set):
            if t != "llm" and "llm" in t and t not in KNOWN_TECH_TERMS:
                subsumed.add(t)
    if "aws" in cand_set:
        for t in list(cand_set):
            if t.startswith("aws ") and t not in KNOWN_TECH_TERMS:
                subsumed.add(t)
    if subsumed:
        candidates = [(t, k) for t, k in candidates if t not in subsumed]
    return candidates[:limit]


def _aliases(term: str) -> tuple[str, ...]:
    canonical = _canonical(term)
    return ALIAS_GROUPS.get(canonical, (canonical,))


# Context guards. A mention only counts as evidence when the same clause does
# not negate it or defer it to future study. These are classification guards, not
# a change to the coverage formula.
NEGATION_RE = re.compile(r"(?i)\b(?:no|not|never|without|lack(?:s|ed|ing)?|unfamiliar|cannot|can't|n't)\b")
PLANNED_RE = re.compile(
    r"(?i)\b(?:plan(?:ning|s)?\s+to|want(?:ing)?\s+to|hope\s+to|intend(?:ing)?\s+to|"
    r"currently\s+learning|beginner\s+in|interested\s+in\s+(?:learning|working)|"
    r"studying|aspiring|(?:am|is|are|currently|also)\s+learning)\b"
)
AMBIGUOUS_RE = re.compile(
    r"(?i)\b(?:familiar(?:ity)?\s+with|exposure\s+to|basic\s+(?:understanding|knowledge)|"
    r"some\s+(?:exposure|knowledge)|aware\s+of|conversant|limited\s+experience)\b"
)
_STUFFED_ITEM_LIMIT = 10
# Normalisation removes commas, so clauses follow sentence and list boundaries.
_CLAUSE_BOUNDARIES = (". ", "! ", "? ", "; ", " \u2022 ")
_STRENGTH_RANK = {"strong": 2, "partial": 1, "missing": 0}

# v8 evidence-context contract.
# A bare skills-list entry is self-reported evidence (partial). An affirmative
# claim is strong in any section. When strengths tie, prefer the section that
# is harder to fake: experience > projects > summary > skills > education.
# An affirmative experience mention is strong even without a leading action verb.
_COORDINATOR_RE = re.compile(
    r"(?i)\s*(?:[,;]\s*|\s+(?:but|however|although|though|whereas|yet|instead)\s+)"
)
_COORDINATOR_AND_RE = re.compile(
    r"(?i)\s*(?:[,;]\s*|\s+(?:but|however|although|though|whereas|yet|instead|and)\s+)"
)
NEGATION_BEFORE_RE = re.compile(
    r"(?i)\b(?:no|not|never|without|lack(?:s|ed|ing)?|unfamiliar\s+with|"
    r"no\s+experience|no\s+(?:working\s+)?knowledge|zero|"
    r"did\s+not\s+use|have\s+not\s+used|has\s+not\s+used|"
    r"haven'?t\s+used|hasn'?t\s+used|never\s+used|no\s+exposure)\b"
)
NEGATION_AFTER_RE = re.compile(r"(?i)\b(?:not|never|none|no)\b")
PLANNED_BEFORE_RE = re.compile(
    r"(?i)\b(?:plan(?:ning|s|ned)?\s+to|want(?:ing)?\s+to|hope\s+to|intend(?:ing)?\s+to|"
    r"would\s+like\s+to|looking\s+to|currently\s+learning|studying|aspiring|"
    r"interested\s+in\s+(?:learning|working\s+with)|eager\s+to\s+learn)\b"
)
PLANNED_AFTER_RE = re.compile(
    r"(?i)\b(?:(?:is|was|are|were)\s+(?:planned|scheduled|intended)|planned\s+for|"
    r"scheduled\s+for|next\s+year|next\s+quarter|in\s+the\s+future|"
    r"to\s+be\s+learned|will\s+learn|starting\s+(?:next|in)|future\s+learning|"
    r"currently\s+learning|in\s+progress|not\s+yet\s+learned)\b"
)
# A dash qualifier at the end of a list applies to the whole list:
#   "AWS and JavaScript - not used", "Docker, Redis - planning to learn".
_TRAILING_QUALIFIER_RE = re.compile(
    r"(?i)[–—,;-]\s*(?:no\s+experience|no\s+exposure|not\s+used|never\s+used|"
    r"not\s+familiar|plan(?:ning|s|ned)?\s+to|currently\s+learning|to\s+be\s+learned|"
    r"in\s+progress|not\s+yet\s+learned)\b"
)
WITHOUT_AFTER_RE = re.compile(
    r"(?i)\bwithout\s+(?:\w+\s+){0,2}(?:experience|exposure|background|knowledge)\b"
)
COURSEWORK_RE = re.compile(
    r"(?i)\b(?:coursework|course|courses|class|classes|seminar|workshop|mooc|"
    r"tutorial|bootcamp|certification|training|self[-\s]?taught)\b"
)
CLAIM_CUE_RE = re.compile(
    r"(?i)\b(?:built|building|delivered|delivering|designed|implemented|shipped|"
    r"developed|wrote|written|automated|migrated|maintained|operated|deployed|scaled|"
    r"optimized|refactored|integrated|led|created|launched|used|using|ran|"
    r"trained|published|supervised|mentored|diagnosed|rebuilt|rewrote|cut|"
    r"added|maintain(?:s|ed)?|manag(?:e|es|ed)|run|own(?:s|ed)?|converted|hardened|"
    r"support(?:ed|ing)?|tested|debugged|owned|architected|engineered|programmed|"
    r"analysed|analyzed|served|serving|handled|processed|reduced|improved|"
    r"authored|co-authored|collaborated|configured|containerized|contributed|"
    r"established|evaluated|fine-tuned|finetuned|forecasted|indexed|instrumented|"
    r"investigated|leveraged|modeled|monitored|orchestrated|presented|prototyped|"
    r"provisioned|queried|researched|resolved|spearheaded|streamlined|utilized|"
    r"visualized|applied|accelerated|administered|benchmarked|boosted|conducted|"
    r"coordinated|directed|drove|enhanced|executed|facilitated|formulated|generated|"
    r"increased|initiated|introduced|modernized|oversaw|pioneered|produced|secured|"
    r"simplified|solved|structured|tuned|upgraded|validated|verified|"
    r"worked\s+(?:on|with)|"
    r"in\s+production|for\s+production|professional\s+experience|"
    r"years?\s+of\s+(?:\w+\s+)?experience|\d[\d,.]*\s*(?:k|m|users|requests|"
    r"records|customers|percent|%))\b"
)
EXCLUDED_EVIDENCE_SECTIONS = {
    "job_description", "job description", "requirements", "responsibilities",
    "qualifications", "about_the_role", "about_the_job", "about_the_company",
    "what_we_offer", "job_posting", "job-posting",
}
_TECH_SURFACES = tuple(KNOWN_TECH_TERMS | set(ALIAS_GROUPS))
_ALIAS_SURFACES = {
    term: tuple(_normalize(alias) for alias in ALIAS_GROUPS.get(term, ()))
    for term in _TECH_SURFACES
}


def _match_text(text: str) -> str:
    """Normalize a resume line for matching and keep list punctuation.

    Commas carry meaning for context scoping, so they survive here. The shared
    normaliser drops them for token work.
    """
    value = (text or "").casefold().replace("&", " and ")
    value = value.replace("–", "-").replace("—", "-")
    value = re.sub(r"[‘’]", "'", value)
    value = re.sub(r"[^a-z0-9+#./,\s-]", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def _clause_span(line: str, index: int) -> tuple[int, int]:
    """Return the sentence or list item that contains a match."""
    start = 0
    end = len(line)
    for separator in _CLAUSE_BOUNDARIES:
        before = line.rfind(separator, 0, index)
        if before != -1:
            start = max(start, before + len(separator))
        after = line.find(separator, index)
        if after != -1:
            end = min(end, after)
    return start, end


def _clause_around(line: str, index: int) -> str:
    start, end = _clause_span(line, index)
    return line[start:end]


def _segments_with_spans(clause: str, include_and: bool = False) -> list[tuple[int, int]]:
    """Split a clause into coordinate segments.

    A context cue in a different coordinate segment belongs to a different
    subject, so it must not change the strength of this occurrence. The word
    "and" separates context cues but not claim scopes: "built a Python and
    FastAPI service" is one claim about both names.
    """
    spans: list[tuple[int, int]] = []
    start = 0
    pattern = _COORDINATOR_AND_RE if include_and else _COORDINATOR_RE
    for match in pattern.finditer(clause):
        if match.start() > start:
            spans.append((start, match.start()))
        start = match.end()
    if start < len(clause):
        spans.append((start, len(clause)))
    return spans or [(0, len(clause))]


@lru_cache(maxsize=8192)
def _tech_term_count(text: str) -> int:
    normalized = _normalize(text)
    if not normalized:
        return 0
    count = 0
    for term in _TECH_SURFACES:
        for surface in (_normalize(term),) + _ALIAS_SURFACES.get(term, ()):
            if surface and re.search(_term_boundary_pattern(surface), normalized):
                count += 1
                break
    return count


def _has_tech_term(text: str) -> bool:
    return _tech_term_count(text) > 0


def _segment_span_for(clause: str, rel: int, include_and: bool = False) -> tuple[int, int]:
    return next(
        (span for span in _segments_with_spans(clause, include_and) if span[0] <= rel < span[1]),
        (0, len(clause)),
    )


def _occurrence_is_negative(clause: str, rel: int, end: int) -> bool:
    """Decide whether this one occurrence is negated or deferred.

    The decision is scoped to the coordinate segment that holds the
    occurrence. A cue that sits in another segment, or that is separated from
    the occurrence by a different technology name, belongs to that other
    subject and does not affect this one.
    """
    segment = _segment_span_for(clause, rel, include_and=True)
    before = clause[segment[0]:rel]
    after = clause[end:segment[1]]
    if _TRAILING_QUALIFIER_RE.search(clause):
        return True
    # "not only X but also Y" is affirmative for both items.
    if re.search(r"(?i)\bnot\s+only\b", before) and re.search(r"(?i)\bbut\s+also\b", clause):
        return False
    for match in PLANNED_BEFORE_RE.finditer(before):
        gap = before[match.end():]
        if len(gap.split()) <= 5 and not _has_tech_term(gap):
            return True
    for match in NEGATION_BEFORE_RE.finditer(before):
        gap = before[match.end():]
        if len(gap.split()) <= 6 and not _has_tech_term(gap):
            return True
    for match in PLANNED_AFTER_RE.finditer(after):
        gap = after[: match.start()]
        if len(gap.split()) <= 3 and not _has_tech_term(gap):
            return True
    for match in WITHOUT_AFTER_RE.finditer(after):
        if len(after[: match.start()].split()) <= 4:
            return True
    for match in NEGATION_AFTER_RE.finditer(after):
        gap = after[: match.start()]
        tail = after[match.end():]
        if len(gap.split()) <= 2 and not _has_tech_term(gap) and not _has_tech_term(tail[:24]):
            return True
    return False


ATTRIBUTED_RE = re.compile(
    r"(?i)\b(?:by|with)\s+(?:the\s+)?(?:client|platform|other|another|separate|"
    r"infrastructure|security|data)\s+team\b"
)


def _is_strong_claim(clause: str) -> bool:
    """A strong claim names implementation, application or professional use."""
    if AMBIGUOUS_RE.search(clause):
        return False
    # Work attributed to another team is not the candidate's own claim.
    if ATTRIBUTED_RE.search(clause):
        return False
    # Coursework and training are self-reported study, not applied use.
    if COURSEWORK_RE.search(clause):
        return False
    return bool(CLAIM_CUE_RE.search(clause))


def _stuffed_line_keys(lines: list[tuple[str, str]]) -> set[str]:
    """Find keyword-dump lines across formatting variants.

    Comma counting alone misses pipes, slashes, bullets on separate lines and
    long tool blocks, so this also measures distinct technology words and the
    total item count of a section.
    """
    keys: set[str] = set()
    per_section: dict[str, int] = {}
    for line, section in lines:
        normalized = _match_text(line)
        if not normalized:
            continue
        per_section[section] = per_section.get(section, 0) + 1
        tech = _tech_term_count(normalized)
        separators = normalized.count(",") + normalized.count("|") + normalized.count("/")
        if tech >= 6 and (separators >= 3 or tech >= 9):
            keys.add(normalized)
            continue
        if separators >= 8 and tech >= 4:
            keys.add(normalized)
    for section, total in per_section.items():
        if total >= 25:
            sec_lines = [_match_text(line) for line, owner in lines if owner == section and _match_text(line)]
            if not sec_lines:
                continue
            avg_words = sum(len(s.split()) for s in sec_lines) / len(sec_lines)
            claim_ratio = sum(1 for s in sec_lines if CLAIM_CUE_RE.search(s)) / len(sec_lines)
            # Only flag a 25+ line section as a keyword dump when it looks like a bare
            # list of skill tokens rather than real narrative work-experience bullets.
            if avg_words <= 5.5 or (section in ("skills", "technical_skills", "core_skills") and claim_ratio < 0.25):
                keys.update(sec_lines)
    return keys


def _occurrences(normalized_line: str, aliases: tuple[str, ...]) -> list[tuple[int, int, str]]:
    found: list[tuple[int, int, str]] = []
    for alias in aliases:
        for match in re.finditer(_term_boundary_pattern(alias), normalized_line):
            found.append((match.start(), match.end(), alias))
    found.sort(key=lambda item: (item[0], -(item[1] - item[0])))
    chosen: list[tuple[int, int, str]] = []
    for start, end, alias in found:
        if any(start < other_end and end > other_start for other_start, other_end, _ in chosen):
            continue
        chosen.append((start, end, alias))
    return chosen


def _section_credibility(section: str) -> int:
    """Higher is better evidence. Unknown sections stay below education."""
    slug = re.sub(r"[^a-z0-9]+", " ", (section or "").casefold()).strip()
    if not slug:
        return 0
    if re.search(r"\b(?:experience|employment|internships?)\b", slug) or slug in {
        "work",
        "work history",
        "history",
    }:
        return 5
    if re.search(r"\bprojects?\b", slug):
        return 4
    if re.search(r"\b(?:summary|profile|objective)\b", slug):
        return 3
    if re.search(r"\b(?:skills?|technologies|tools)\b", slug):
        return 2
    if re.search(r"\b(?:education|academic)\b", slug):
        return 1
    return 0


def _find_match(
    term: str,
    lines: list[tuple[str, str]],
    stuffed: set[str] | None = None,
) -> tuple[str | None, str | None, str, str | None]:
    """Return the strongest supported match across every occurrence.

    Every occurrence of the requirement is evaluated, because an early negated
    or deferred mention must not hide a later affirmative claim. Equal strengths
    keep the highest-credibility section, and an affirmative experience mention
    counts as a strong match.
    """
    normalized_aliases = tuple(_normalize(alias) for alias in _aliases(term) if _normalize(alias))
    if not normalized_aliases:
        return None, None, "missing", None
    stuffed = stuffed or set()
    best: tuple[str | None, str | None, str, str | None] = (None, None, "missing", None)
    best_rank = (-1, -1)
    for line, section in lines:
        normalized_line = _match_text(line)
        if not normalized_line:
            continue
        section_l = (section or "").casefold()
        if section_l in EXCLUDED_EVIDENCE_SECTIONS:
            continue
        for start, end, matched_alias in _occurrences(normalized_line, normalized_aliases):
            clause_start, clause_end = _clause_span(normalized_line, start)
            clause = normalized_line[clause_start:clause_end]
            if _occurrence_is_negative(clause, start - clause_start, end - clause_start):
                continue
            strength = "partial"
            rel_idx = start - clause_start
            seg_start, seg_end = _segment_span_for(clause, rel_idx)
            seg_text = clause[seg_start:seg_end]
            if normalized_line not in stuffed:
                if _is_strong_claim(seg_text):
                    strength = "strong"
                elif not (AMBIGUOUS_RE.search(seg_text) or ATTRIBUTED_RE.search(seg_text) or COURSEWORK_RE.search(seg_text)):
                    # Parallel comma-separated lists ("Built APIs with Python, Docker, and PostgreSQL")
                    # share the leading action verb across list items unless a contrast/semicolon boundary intervenes.
                    contrast_re = re.compile(r"(?i)\s*(?:;\s*|\s+(?:but|however|although|though|whereas|yet|instead)\s+)")
                    c_start = 0
                    c_end = len(clause)
                    for m in contrast_re.finditer(clause):
                        if m.end() <= rel_idx:
                            c_start = m.end()
                        elif m.start() > rel_idx:
                            c_end = m.start()
                            break
                    if _is_strong_claim(clause[c_start:c_end]):
                        strength = "strong"
            if (
                strength == "partial"
                and _section_credibility(section) >= 5
                and not (
                    AMBIGUOUS_RE.search(seg_text)
                    or ATTRIBUTED_RE.search(seg_text)
                    or COURSEWORK_RE.search(seg_text)
                )
            ):
                strength = "strong"
            rank = (_STRENGTH_RANK[strength], _section_credibility(section))
            if rank > best_rank:
                best = (line, section, strength, matched_alias)
                best_rank = rank
    return best


def _suggested_section(term: str) -> str:
    normalized = _normalize(term)
    if any(word in normalized for word in ("degree", "education", "bachelor", "master")):
        return "education"
    if any(word in normalized for word in ("certification", "certificate")):
        return "certifications"
    return "skills"
def _explanation(term: str, line: str | None, section: str | None, strength: str, alias: str | None) -> str:
    if strength == "missing":
        return "Not found as an exact phrase in the confirmed resume source text."
    alias_note = f" (matched via '{alias}')" if alias and _normalize(alias) != _normalize(term) else ""
    where = f" in section '{section}'" if section else ""
    return f"Found in resume source{where}{alias_note}. Evidence quotes the resume line exactly."
def score_resume(
    resume_text: str,
    job_description: str,
    *,
    structured_sections: dict[str, list[str]] | None = None,
    confirmed_lines: list[tuple[str, str]] | None = None,
) -> AtsScore:
    requirements = _candidate_terms(job_description)
    if not requirements:
        raise ValueError("The job description does not contain enough scorable terms.")
    lines = confirmed_lines if confirmed_lines is not None else _resume_lines(resume_text, structured_sections)
    if not lines:
        raise ValueError("The resume does not contain enough text to score.")
    weighted_total = sum(2.0 if kind == "required" else 1.0 for _, kind in requirements)
    earned_required = 0.0
    earned_preferred = 0.0
    matched: list[str] = []
    partial: list[str] = []
    missing: list[str] = []
    evidence: list[AtsEvidenceItem] = []
    section_summary: dict[str, list[str]] = {}
    stuffed = _stuffed_line_keys(lines)
    for term, requirement_type in requirements:
        line, section, strength, alias = _find_match(term, lines, stuffed)
        weight = 2.0 if requirement_type == "required" else 1.0
        credit = 1.0 if strength == "strong" else 0.5 if strength == "partial" else 0.0
        contribution = round(weight * credit / weighted_total * 100, 4)
        if requirement_type == "required":
            earned_required += weight * credit
        else:
            earned_preferred += weight * credit
        if strength == "strong":
            matched.append(term)
        elif strength == "partial":
            partial.append(term)
        else:
            missing.append(term)
        if section and strength != "missing":
            section_summary.setdefault(section, [])
            if term not in section_summary[section]:
                section_summary[section].append(term)
        evidence.append(
            AtsEvidenceItem(
                requirement=term,
                matched=strength != "missing",
                resume_evidence=line if strength != "missing" else None,
                resume_section=section if strength != "missing" else None,
                score_contribution=contribution if strength != "missing" else 0.0,
                explanation=_explanation(term, line, section, strength, alias),
                requirement_type=requirement_type,
                priority="critical" if requirement_type == "required" else "preferred",
                match_strength=strength,
                suggested_section=_suggested_section(term),
                matched_alias=alias if strength != "missing" else None,
            )
        )
    score = round(sum(item.score_contribution for item in evidence), 2)
    required_total = sum(2.0 for _, kind in requirements if kind == "required")
    preferred_total = sum(1.0 for _, kind in requirements if kind == "preferred")
    return AtsScore(
        overall_score=score,
        matched_terms=matched,
        missing_terms=missing,
        evidence=evidence,
        partial_terms=partial,
        required_score=round(earned_required / required_total * 100, 2) if required_total else 0.0,
        preferred_score=round(earned_preferred / preferred_total * 100, 2) if preferred_total else 0.0,
        section_summary=section_summary,
        algorithm_version=CONFIRMED_ALGORITHM_VERSION if confirmed_lines is not None else ALGORITHM_VERSION,
    )


def verify_confirmed_score(score: AtsScore) -> None:
    """Check the persisted evidence reconciles before any report is published."""
    credits = {"strong": 1.0, "partial": 0.5, "missing": 0.0}
    weights = {"required": 2.0, "preferred": 1.0}
    terms: set[str] = set()
    totals = dict.fromkeys(weights, 0.0)
    earned = dict.fromkeys(weights, 0.0)
    for item in score.evidence:
        if (
            not item.requirement or item.requirement in terms or item.requirement_type not in weights
            or item.match_strength not in credits or item.matched != bool(item.resume_evidence)
            or item.matched != (item.match_strength != "missing")
        ):
            raise ValueError("The confirmed evidence is inconsistent.")
        terms.add(item.requirement)
        weight = weights[item.requirement_type]
        totals[item.requirement_type] += weight
        earned[item.requirement_type] += weight * credits[item.match_strength]
    possible = sum(totals.values())
    if not possible or any(
        item.score_contribution != round(
            weights[item.requirement_type] * credits[item.match_strength] / possible * 100, 4
        )
        for item in score.evidence
    ):
        raise ValueError("The confirmed evidence contributions do not reconcile.")
    fractions = {kind: round(earned[kind] / total * 100, 2) if total else 0.0 for kind, total in totals.items()}
    if (
        score.overall_score != round(sum(item.score_contribution for item in score.evidence), 2)
        or score.required_score != fractions["required"] or score.preferred_score != fractions["preferred"]
    ):
        raise ValueError("The confirmed coverage values do not reconcile.")
