"""Deterministic job search profile builder from active confirmed resume + preferences.

Golden rule: Never invent skills, never send raw resume text or contact details to external sources.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

_SENIORITY_RE = re.compile(
    r"\b(?:senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect)\b",
    re.IGNORECASE,
)

_KNOWN_SKILLS = (
    "python", "javascript", "typescript", "java", "kotlin", "swift", "rust", "go",
    "react", "next.js", "angular", "vue", "node.js", "fastapi", "django", "flask",
    "spring boot", "sql", "postgresql", "mysql", "mongodb", "redis", "graphql",
    "aws", "azure", "gcp", "docker", "kubernetes", "terraform", "linux", "git",
    "ci/cd", "machine learning", "deep learning", "pytorch", "tensorflow", "nlp",
    "pandas", "numpy", "spark", "tailwind", "html", "css", "c++", "c#",
)

_COMMON_TITLES = (
    "software engineer",
    "frontend developer",
    "backend developer",
    "full stack developer",
    "fullstack developer",
    "web developer",
    "python developer",
    "react developer",
    "data analyst",
    "data scientist",
    "machine learning engineer",
    "ml engineer",
    "devops engineer",
    "qa engineer",
    "mobile developer",
    "android developer",
    "ios developer",
)

_COUNTRY_ALIASES = {
    "india": "India",
    "usa": "United States",
    "us": "United States",
    "united states": "United States",
    "uk": "United Kingdom",
    "united kingdom": "United Kingdom",
    "canada": "Canada",
    "germany": "Germany",
    "singapore": "Singapore",
    "australia": "Australia",
    "remote": "Remote",
}


@dataclass(frozen=True)
class JobSearchProfile:
    titles: list[str] = field(default_factory=list)
    skills: list[str] = field(default_factory=list)
    experience_level: str = "entry"  # entry | mid | senior
    country: str = ""
    city: str = ""
    remote_only: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "titles": self.titles[:3],
            "skills": self.skills[:12],
            "experience_level": self.experience_level,
            "country": self.country,
            "city": self.city,
            "remote_only": self.remote_only,
        }

    def with_overrides(self, overrides: dict[str, Any] | None) -> JobSearchProfile:
        """Apply user-edited profile values. Empty fields keep the built value."""
        if not isinstance(overrides, dict):
            return self
        fields = overrides

        def clean_list(values: Any, limit: int, max_len: int) -> list[str]:
            if not isinstance(values, list):
                return []
            output: list[str] = []
            seen: set[str] = set()
            for raw in values:
                if not isinstance(raw, str):
                    continue
                item = " ".join(raw.split())[:max_len]
                if item and item.casefold() not in seen:
                    seen.add(item.casefold())
                    output.append(item)
                if len(output) >= limit:
                    break
            return output

        level = fields.get("experience_level")
        return JobSearchProfile(
            titles=clean_list(fields.get("titles"), 3, 100) or self.titles[:3],
            skills=clean_list(fields.get("skills"), 12, 60) or self.skills[:12],
            experience_level=level if level in {"entry", "mid", "senior"} else self.experience_level,
            country=" ".join(str(fields.get("country") or self.country).split())[:80],
            city=" ".join(str(fields.get("city") or self.city).split())[:80],
            remote_only=bool(fields.get("remote_only", self.remote_only)),
        )


def split_location(raw: str | None) -> tuple[str, str, bool]:
    """Split a location string into (city, country, is_remote)."""
    text = " ".join(str(raw or "").split())
    if not text:
        return "", "", False
    lower = text.casefold()
    is_remote = "remote" in lower
    cleaned = re.sub(r"\bremote\b", "", text, flags=re.I).strip(" ,-/")
    if not cleaned:
        return "", "", is_remote
    parts = [p.strip() for p in cleaned.split(",") if p.strip()]
    if len(parts) == 1:
        matched = _COUNTRY_ALIASES.get(parts[0].casefold())
        if matched:
            return "", matched, is_remote
        return parts[0], "", is_remote
    last = parts[-1].casefold()
    country = _COUNTRY_ALIASES.get(last, parts[-1])
    city = parts[0]
    return city, country, is_remote


def is_seniority_mismatch(title: str, experience_level: str) -> bool:
    """Exclude clear senior/leadership roles for fresher/entry-level candidates."""
    if experience_level != "entry":
        return False
    return bool(_SENIORITY_RE.search(title or ""))


def build_search_profile(
    *,
    resume_text: str = "",
    structured_skills: list[str] | None = None,
    preferred_role: str = "",
    preferred_roles: list[str] | None = None,
    preferred_location: str = "",
    relevant_years: float | None = None,
) -> JobSearchProfile:
    """Build a privacy-safe search profile (titles, skills, level, location)."""
    text_l = (resume_text or "").casefold()

    # 1. Titles (max 3): preferred role(s) first, then deterministic matches in resume text
    titles: list[str] = []
    for raw in [preferred_role, *(preferred_roles or [])]:
        pref = " ".join(str(raw or "").split())[:100]
        if pref and pref.casefold() not in {t.casefold() for t in titles}:
            titles.append(pref)
        if len(titles) >= 3:
            break
    for candidate in _COMMON_TITLES:
        if len(titles) >= 3:
            break
        if candidate in text_l and candidate.casefold() not in {t.casefold() for t in titles}:
            titles.append(candidate.title())
    if not titles:
        titles = ["Software Engineer"]

    # 2. Skills (max 12, never invented — only present in structured_skills or resume_text)
    skills: list[str] = []
    seen: set[str] = set()
    for raw in (structured_skills or []):
        item = " ".join(str(raw).split())
        key = item.casefold()
        if item and key not in seen:
            seen.add(key)
            skills.append(item)
    for skill in _KNOWN_SKILLS:
        if len(skills) >= 12:
            break
        if skill not in seen and re.search(rf"(?<![a-z0-9+#]){re.escape(skill)}(?![a-z0-9+#])", text_l):
            seen.add(skill)
            skills.append(skill)

    # 3. Experience level (preferences first, then resume wording; default entry)
    years = relevant_years
    if years is None:
        match = re.search(r"(\d+(?:\.\d+)?)\+?\s+years?(?:\s+of)?\s+(?:relevant\s+)?experience", text_l)
        if match:
            try:
                years = float(match.group(1))
            except ValueError:
                years = None
    if years is not None:
        level = "entry" if years < 2 else "mid" if years < 5 else "senior"
    elif re.search(r"\b(?:fresher|intern|graduate|entry[\s-]level|new grad|student)\b", text_l):
        level = "entry"
    else:
        level = "entry"

    # 4. Location
    city, country, is_remote = split_location(preferred_location)

    return JobSearchProfile(
        titles=titles[:3],
        skills=skills[:12],
        experience_level=level,
        country=country,
        city=city,
        remote_only=is_remote and not city and not country,
    )
