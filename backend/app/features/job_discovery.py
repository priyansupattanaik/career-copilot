"""Catalog query validation and deterministic, versioned job evidence."""
from datetime import UTC, datetime
import re
import unicodedata
from typing import Literal

from pydantic import BaseModel, Field

from app.features.job_listing import eligibility, requirements, stored_listing, timestamp

ALGORITHM = "evidence-aware-relevance-v2"
METHOD = "confirmed-resume-context"
SHORTLIST = 400
ALIASES = {"nodejs": "node.js", "node js": "node.js", "dotnet": ".net", "dot net": ".net"}
NEGATION = re.compile(r"\b(?:no|not|never|without|lack(?:s|ed|ing)?|unfamiliar)\b")
PLAN = re.compile(r"\b(?:plan(?:ning|s)? to|want to|hope to|intend to|learning|studying|beginner in|interested in)\b")
PRACTICE = re.compile(r"\b(?:built|implemented|developed|designed|used|maintained|deployed|worked|wrote|created|optimized|led|pipelines?|services?|experience|skills?|stack|engineer(?:ing)?|analyst|developer)\b")
UNCERTAIN = re.compile(r"\b(?:possibly|may|might|could|exposure|familiar|some|basic|limited|observed)\b")
STOP = {"senior", "junior", "lead", "principal", "staff", "mid", "level", "associate", "the", "and", "for", "engineer", "engineering", "developer", "specialist"}


class CatalogFilters(BaseModel):
    q: str = Field(default="", max_length=160)
    location: str = Field(default="", max_length=100)
    work_mode: Literal["", "remote", "hybrid", "onsite"] = ""
    employment: Literal["", "full-time", "part-time", "contract", "internship", "temporary"] = ""
    experience: Literal["", "stated", "unknown"] = ""
    sponsorship: Literal["", "available", "unavailable", "not_stated", "ambiguous"] = ""
    posted_days: int | None = Field(default=None, ge=1, le=365)
    availability: Literal["", "active", "unavailable", "unknown"] = ""
    sort: Literal["relevance", "published", "retrieved"] = "relevance"
    limit: int = Field(default=20, ge=1, le=50)
    offset: int = Field(default=0, ge=0, le=100_000)


class DiscoveryPreferences(BaseModel):
    target_role: str = Field(default="", max_length=100)
    relevant_years: float | None = Field(default=None, ge=0, le=80, allow_inf_nan=False)
    mandatory_location: str = Field(default="", max_length=100)
    sponsorship_country: str = Field(default="", max_length=80)
    requires_sponsorship: bool = False
    hide_conflicts: bool = False


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def catalog_params(filters, *, limit=None, offset=None, role="", salary_min=None, salary_currency=None, salary_period=None):
    return {
        "p_query": " ".join(unicodedata.normalize("NFKC", filters.q).split()[:12]),
        "p_location": " ".join(filters.location.split()),
        "p_mode": filters.work_mode, "p_employment": filters.employment,
        "p_experience": filters.experience, "p_sponsorship": filters.sponsorship,
        "p_posted_days": filters.posted_days, "p_availability": filters.availability,
        "p_sort": filters.sort, "p_limit": limit or filters.limit,
        "p_offset": filters.offset if offset is None else offset,
        "p_target_role": role,
        "p_salary_min": salary_min, "p_salary_currency": salary_currency, "p_salary_period": salary_period,
    }


def listing(row):
    item = stored_listing(row)
    item.pop("discovery_document", None)
    if expiry := timestamp(item.get("expires_at")):
        if datetime.fromisoformat(expiry) <= datetime.now(UTC):
            item["availability"] = "source_reports_unavailable"
    return item


def key(term):
    canonical = normalized(term)
    return ALIASES.get(canonical, canonical)


def mention(term, text):
    aliases = [term, *(alias for alias, canonical in ALIASES.items() if canonical == term)]
    return any(re.search(r"(?<![\w+#.])" + re.escape(alias) + r"(?![\w+#]|\.[\w])", text) for alias in aliases)


def _segments(text):
    return [normalized(line) for line in re.split(r"[\n;!?]+|(?<!\w)\.(?=\s)|(?<=\w)\.(?=\s|$)", text[:40_000]) if line.strip()]


def classify(term, lines, explicit=()):
    signals = set()
    if term in explicit:
        signals.add("supported")
    for line in lines:
        if not mention(term, line):
            continue
        if NEGATION.search(line):
            signals.add("negated")
        elif PLAN.search(line):
            signals.add("planned")
        elif PRACTICE.search(line) and not UNCERTAIN.search(line):
            signals.add("supported")
        else:
            signals.add("ambiguous")
    if not signals:
        return "not_found"
    return next(iter(signals)) if len(signals) == 1 else "ambiguous"


def role_terms(title):
    return {word for word in re.findall(r"[\w+#.]+", normalized(title)) if word not in STOP}


def evaluate_eligibility(job, preferences):
    evidence = job.get("eligibility_evidence")
    evidence = evidence if isinstance(evidence, dict) else {}
    role = role_terms(preferences.target_role)
    same_role = bool(role and role <= role_terms(job.get("title") or ""))
    country = evidence.get("destination_country")
    applicable_sponsorship = isinstance(country, str) and bool(preferences.sponsorship_country.strip()) and (
        normalized(country) == normalized(preferences.sponsorship_country)
    )
    result = eligibility(
        job, relevant_years=preferences.relevant_years if same_role else None,
        sponsorship_required=True if applicable_sponsorship and preferences.requires_sponsorship else None,
        required_location=preferences.mandatory_location or None,
    )
    if evidence.get("sponsorship") == "ambiguous":
        result["sponsorship"] = "ambiguous"
        if result["status"] != "explicit_conflict":
            result["status"] = "insufficient_information"
    if evidence.get("not_applicable") is True and not any(result[k] for k in ("mandatory_location", "work_authorization", "conflicts")) and result["mandatory_min_years"] is None and result["sponsorship"] == "not_stated":
        result["status"] = "not_applicable"
    result["destination_country"] = country if isinstance(country, str) else None
    return result


def rank(job, resume_text, confirmed_skills, preferences):
    """Weights frozen before evaluation: 55 role, 45 supported listed terms."""
    terms = {}
    for term in requirements(job.get("requirements")):
        terms.setdefault(key(term), term)
    lines = _segments(resume_text)
    explicit = {key(skill) for skill in confirmed_skills if isinstance(skill, str)}
    evidence = [
        {"term": original, "outcome": classify(canonical, lines, explicit),
         "source": "confirmed_resume", "method": METHOD}
        for canonical, original in terms.items()
    ]
    supported = [row["term"] for row in evidence if row["outcome"] == "supported"]
    target = role_terms(preferences.target_role)
    if target:
        role = len(target & role_terms(job.get("title") or "")) / len(target)
    else:
        title = role_terms(job.get("title") or "")
        role = max((len(title & role_terms(line)) / len(title) for line in lines
                    if title and not NEGATION.search(line) and not PLAN.search(line)), default=0)
    score = round(55 * role + 45 * len(supported) / max(1, len(evidence)))
    # A title match with no supported requirement is only a title match. The
    # weights stay frozen; the label makes the meaning of the score explicit.
    title_only = bool(role) and not supported
    requirement_coverage = len(supported) / max(1, len(evidence))
    if supported:
        strength = "supported_skills" if requirement_coverage >= 0.34 else "partial_skill_evidence"
    else:
        strength = "title_only" if role else "no_evidence"
    return {
        "job": job, "match_score": score, "eligibility": evaluate_eligibility(job, preferences),
        "match_breakdown": {"matched_requirements": supported,
            "title_only": title_only,
            "recommendation_strength": strength,
            "requirement_coverage": round(requirement_coverage, 4),
            "missing_requirements": [row["term"] for row in evidence if row["outcome"] != "supported"],
            "role_evidence_hits": round(role * 100), "requirement_evidence": evidence},
        "evidence": {"method": METHOD, "source": "confirmed_resume", "kind": "unclassified_listing_terms"},
    }


def preference_values(client, owner):
    rows = client.table("job_discovery_preferences").select("preferences").eq("user_id", str(owner)).limit(1).execute().data or []
    if rows:
        return DiscoveryPreferences.model_validate(rows[0]["preferences"])
    profile = client.table("candidate_preferences").select("target_roles").eq("user_id", str(owner)).limit(1).execute().data or []
    roles = profile[0].get("target_roles") or [] if profile else []
    return DiscoveryPreferences(target_role=str(roles[0])[:100] if roles else "")

