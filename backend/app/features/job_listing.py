"""Validation and presentation of source-reported job data."""
import re
from datetime import datetime
from math import isfinite
from typing import Any
from urllib.parse import urlsplit

PLATFORM_LABELS = {
    "linkedin": "LinkedIn",
    "indeed": "Indeed",
    "naukri": "Naukri",
    "greenhouse": "Greenhouse",
    "lever": "Lever",
    "ashby": "Ashby",
    "remotive": "Remotive",
    "remoteok": "RemoteOK",
    "jobicy": "Jobicy",
    "himalayas": "Himalayas",
    "freehire": "FreeHire",
    "freelancermap": "Freelancermap",
    "glassdoor": "Glassdoor",
    "ziprecruiter": "ZipRecruiter",
    "wellfound": "Wellfound",
    "foundit": "Foundit",
    "bayt": "Bayt",
}


def platform_label(name: Any) -> str:
    text = " ".join(str(name or "").split())
    if not text:
        return ""
    key = text.casefold().replace(" ", "").replace("-", "").replace("_", "")
    return PLATFORM_LABELS.get(key, text.title())


def source_label_for(source: Any, original_source: Any = None) -> str | None:
    """Human platform label. Aggregated FreeHire listings show '<Platform> via FreeHire'."""
    source_text = str(source or "").strip()
    if not source_text:
        return platform_label(original_source) or None
    if source_text.casefold() == "freehire":
        original = platform_label(original_source) if original_source else ""
        if original and original.casefold() != "freehire":
            return f"{original} via FreeHire"
        return "via FreeHire"
    return platform_label(source_text)


def application_url(value):
    if not isinstance(value, str) or not value or re.search(r"[\s\\\x00-\x1f\x7f]", value):
        return None
    try:
        url = urlsplit(value)
        if url.scheme in {"http", "https"} and url.hostname and url.username is None and url.password is None:
            _ = url.port
            return value if re.fullmatch(r"[^%]+", url.hostname) else None
    except ValueError:
        pass
    return None


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.isoformat() if parsed.tzinfo is not None else None


def nonnegative(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = float(value)
    except (ValueError, OverflowError):
        return None
    return number if isfinite(number) and 0 <= number <= 1_000_000_000 else None


def requirements(value):
    if isinstance(value, str):
        value = re.split(r"[,;\n]", value)
    if not isinstance(value, list):
        return []
    unique = {}
    for item in value:
        if isinstance(item, str):
            item = " ".join(item.split())
            if item and len(item) <= 160:
                unique.setdefault(item.casefold(), item)
    return list(unique.values())[:100]


def salary(enrichment):
    lower = nonnegative(enrichment.get("salary_min"))
    upper = nonnegative(enrichment.get("salary_max"))
    if lower is not None and upper is not None and lower > upper:
        lower = upper = None
    currency = str(enrichment.get("salary_currency") or "").strip().upper()
    period = str(enrichment.get("salary_period") or "").strip().lower()
    return {
        "salary_min": lower,
        "salary_max": upper,
        "salary_currency": currency if re.fullmatch(r"[A-Z]{3}", currency) else None,
        "salary_period": period if period in {"hour", "day", "week", "month", "year"} else None,
    }


def stored_listing(row):
    job = {**row, **salary(row)}
    job["application_url"] = application_url(row.get("application_url") or row.get("url"))
    job["url"] = job["application_url"]
    job["availability"] = row.get("availability") if row.get("availability") in {"source_reports_active", "source_reports_unavailable"} else "unknown"
    job["source_label"] = row.get("source_label") or source_label_for(row.get("source"), row.get("original_source"))
    if job.get("published_at_precision") not in {"datetime", "date"}:
        job["published_at_precision"] = "datetime" if job.get("published_at") else None
    return job


_MIN_YEARS_RE = re.compile(
    r"(?:(?:minimum|at\s+least|min\.?)\s+(\d+(?:\.\d+)?)\+?\s+year(?:\(s\)|s)?\s+(?:of\s+)?experience(?:\s+is\s+required)?|(\d+(?:\.\d+)?)\+\s+years?\s+(?:of\s+)?experience)",
    re.IGNORECASE,
)


def _extract_min_years_from_description(description: Any) -> tuple[float | None, str | None]:
    if not isinstance(description, str) or not description.strip():
        return None, None
    match = _MIN_YEARS_RE.search(description)
    if not match:
        return None, None
    raw_num = match.group(1) or match.group(2)
    return nonnegative(raw_num), match.group(0).strip()


def eligibility(job, *, relevant_years=None, sponsorship_required=None, required_location=None):
    """Compare explicit evidence only. Production has no verified candidate constraints yet."""
    evidence = job.get("eligibility_evidence")
    evidence = evidence if isinstance(evidence, dict) else {}
    mandatory_years = nonnegative(evidence.get("mandatory_min_years"))
    sponsorship = evidence.get("sponsorship")
    location = evidence.get("mandatory_location")
    authorization = evidence.get("work_authorization")
    source_text = evidence.get("source_text")
    if mandatory_years is None:
        extracted_years, extracted_src = _extract_min_years_from_description(job.get("description"))
        if extracted_years is not None:
            mandatory_years = extracted_years
            source_text = source_text or extracted_src
    if sponsorship not in ("available", "unavailable"):
        sponsorship = "not_stated"
    location = location if isinstance(location, str) and location.strip() else None
    authorization = authorization if isinstance(authorization, str) and authorization.strip() else None
    conflicts = []
    if mandatory_years is not None and relevant_years is not None and relevant_years < mandatory_years:
        conflicts.append("mandatory_experience")
    if sponsorship_required is True and sponsorship == "unavailable":
        conflicts.append("sponsorship")
    if location and required_location and location.casefold() != required_location.casefold():
        conflicts.append("mandatory_location")
    unknown = (
        (mandatory_years is not None and relevant_years is None)
        or (sponsorship != "not_stated" and sponsorship_required is None)
        or (location and not required_location)
        or authorization
    )
    if conflicts:
        status = "explicit_conflict"
    elif unknown or not evidence:
        status = "insufficient_information"
    elif mandatory_years is not None or sponsorship != "not_stated" or location:
        status = "no_stated_conflict"
    else:
        status = "insufficient_information"
    return {
        "status": status,
        "conflicts": conflicts,
        "mandatory_min_years": mandatory_years,
        "sponsorship": sponsorship,
        "mandatory_location": location,
        "work_authorization": authorization,
        "source_text": source_text if isinstance(source_text, str) else None,
    }

