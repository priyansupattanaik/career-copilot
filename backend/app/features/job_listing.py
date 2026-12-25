"""Validation and presentation of source-reported job data."""
import html
import ipaddress
import re
from datetime import datetime
from math import isfinite
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlsplit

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


# Registrable hosts of job boards and listing APIs. Subdomains are the same source.
_AGGREGATOR_DOMAINS = frozenset({
    "freehire.me",
    "linkedin.com",
    "indeed.com",
    "greenhouse.io",
    "lever.co",
    "ashbyhq.com",
    "workday.com",
    "myworkdayjobs.com",
    "smartrecruiters.com",
    "breezy.hr",
    "icims.com",
    "jobvite.com",
    "ziprecruiter.com",
    "glassdoor.com",
    "glassdoor.co.in",
    "naukri.com",
    "foundit.in",
    "wellfound.com",
    "bayt.com",
    "freelancermap.com",
    "remotive.com",
    "remoteok.com",
    "remoteok.io",
    "jobicy.com",
    "himalayas.app",
    "adzuna.co.uk",
    "adzuna.com",
    "adzuna.in",
})
# Page hosts and third-party benefits microsites, not employers.
_NON_EMPLOYER_HOSTS = frozenset({
    "notion.site",
    "notion.so",
    "benefit-info.com",
})
_CAREER_SUBDOMAINS = (
    "careers.",
    "jobs.",
    "apply.",
    "talent.",
    "recruiting.",
    "hiring.",
    "join.",
    "boards.",
)
_SECOND_LEVEL_PUBLIC_LABELS = frozenset({"co", "com", "org", "net", "edu", "gov", "ac"})
_LOGO_KEYS = (
    "company_logo_url",
    "company_logo",
    "companyLogo",
    "employer_logo",
    "logo_url",
    "logo",
)
_DOMAIN_KEYS = ("company_domain", "companyDomain")
_WEBSITE_KEYS = (
    "company_website",
    "companyWebsite",
    "company_url",
    "website",
    "employer_website",
)
_MAX_LOGO_URL_LENGTH = 2000
_HOST_RE = re.compile(
    r"(?=.{1,253}\Z)"
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+"
    r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\Z"
)


def _unsafe_url_text(value: Any) -> bool:
    return not isinstance(value, str) or not value or bool(re.search(r"[\s\\\x00-\x1f\x7f]", value))


def _hostname_rejected(hostname: str | None) -> bool:
    if not hostname or "%" in hostname or any(label == "" for label in hostname.split(".")):
        return True
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        return True
    folded = hostname.casefold()
    return folded == "localhost" or folded.endswith((".local", ".localhost", ".internal"))


_REGIONAL_AGGREGATOR_RE = re.compile(
    r"(?:^|\.)(?:glassdoor|indeed|linkedin|adzuna)\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})\Z"
)
_HTML_BLOCK_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.I | re.S)
_HTML_BREAK_RE = re.compile(r"<\s*br\s*/?>|</(?:p|div|li|h[1-6]|tr|ul|ol|blockquote)>", re.I)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_HTTP_URL_RE = re.compile(r"https?://[^\s<>\"']+", re.I)


def _host_in(hostname: str, domains: frozenset[str]) -> bool:
    host = hostname.casefold().rstrip(".")
    return any(host == domain or host.endswith("." + domain) for domain in domains)


def _is_aggregator_host(hostname: str) -> bool:
    if _host_in(hostname, _AGGREGATOR_DOMAINS):
        return True
    return bool(_REGIONAL_AGGREGATOR_RE.search(hostname.casefold().rstrip(".")))


def _candidates(value: Any, *, max_depth: int = 8, max_items: int = 64) -> list[Any]:
    if value is None:
        return []
    found: list[Any] = []
    stack: list[tuple[Any, int]] = [(value, 0)]
    visited = 0
    while stack and visited < max_items and len(found) < max_items:
        current, depth = stack.pop()
        visited += 1
        if isinstance(current, (list, tuple)):
            if depth >= max_depth:
                continue
            remaining = max_items - visited
            if remaining <= 0:
                break
            for item in reversed(current[:remaining]):
                stack.append((item, depth + 1))
        elif isinstance(current, str):
            if current:
                found.append(current)
        elif current is not None:
            found.append(current)
    return found


def _record_values(record: Any, keys: tuple[str, ...]) -> list[Any]:
    if not isinstance(record, dict):
        return []
    values: list[Any] = []
    for key in keys:
        if key not in record:
            continue
        value = record[key]
        if isinstance(value, str) and not value:
            continue
        if value is None:
            continue
        values.append(value)
    return values


def company_mark_inputs(record: Any) -> tuple[list[Any], list[Any], list[Any]]:
    """Logo, domain, and website candidates from an upstream job dict."""
    enrichment = record.get("enrichment") if isinstance(record, dict) else None
    if not isinstance(enrichment, dict):
        enrichment = {}
    domains = _record_values(record, _DOMAIN_KEYS) + _record_values(enrichment, _DOMAIN_KEYS)
    websites = _record_values(record, _WEBSITE_KEYS) + _record_values(enrichment, _WEBSITE_KEYS)
    return _record_values(record, _LOGO_KEYS), domains, websites


def _favicon_proxy_target(url: str) -> str | None:
    """Host a favicon proxy would load, when the URL is not an employer logo itself."""
    parts = urlsplit(url)
    host = (parts.hostname or "").casefold()
    if host.endswith("duckduckgo.com") and "/ip3/" in parts.path:
        target = unquote(parts.path.split("/ip3/", 1)[1]).removesuffix(".ico").strip(".")
        return target or None
    if "google." in host and parts.path.rstrip("/").endswith("/s2/favicons"):
        domain = (parse_qs(parts.query).get("domain") or [None])[0]
        return str(domain).strip() if domain else None
    return None


def https_logo_url(value: Any) -> str | None:
    """Accept only an https logo URL. Aggregator hosts are allowed when they serve a real logo file."""
    if _unsafe_url_text(value) or len(value) > _MAX_LOGO_URL_LENGTH:
        return None
    try:
        url = urlsplit(value)
        host = url.hostname
        if url.scheme.casefold() != "https" or not host or url.username is not None or url.password is not None:
            return None
        _ = url.port
    except ValueError:
        return None
    if _hostname_rejected(host):
        return None
    target = _favicon_proxy_target(value)
    if target and _is_aggregator_host(target.casefold().rstrip(".")):
        return None
    return value


def plain_description(value: Any) -> str:
    """Drop inline HTML so descriptions render as text. Tags are never passed through."""
    text = str(value or "")
    text = _HTML_BLOCK_RE.sub(" ", text)
    text = _HTML_BREAK_RE.sub("\n", text)
    text = _HTML_TAG_RE.sub("", text)
    text = html.unescape(text)
    lines = [" ".join(line.split()) for line in text.splitlines()]
    return "\n".join(line for line in lines if line).strip()


def description_urls(value: Any) -> list[str]:
    """Http(s) URLs mentioned in a raw description, including href values."""
    if not isinstance(value, str) or not value:
        return []
    found: list[str] = []
    for match in _HTTP_URL_RE.findall(value):
        cleaned = match.rstrip(").,;]}>\"'")
        if cleaned and cleaned not in found:
            found.append(cleaned)
        if len(found) >= 8:
            break
    return found


def _strip_career_subdomains(host: str) -> str:
    changed = True
    while changed:
        changed = False
        if host.startswith("www."):
            host = host[4:]
            changed = True
            continue
        for prefix in _CAREER_SUBDOMAINS:
            if host.startswith(prefix):
                candidate = host[len(prefix):]
                parts = candidate.split(".")
                if len(parts) >= 2 and not (len(parts) == 2 and parts[0] in _SECOND_LEVEL_PUBLIC_LABELS and len(parts[1]) <= 3):
                    host = candidate
                    changed = True
                    break
    return host


def company_domain(value: Any) -> str | None:
    """Employer registrable host from a bare domain or an http(s) URL. Never an aggregator or page host."""
    if _unsafe_url_text(value):
        return None
    if "://" in value:
        try:
            url = urlsplit(value)
            host = url.hostname
            if url.scheme.casefold() not in {"http", "https"} or not host or url.username is not None or url.password is not None:
                return None
            _ = url.port
        except ValueError:
            return None
    else:
        if any(char in value for char in "/?#@:"):
            return None
        host = value
    host = _strip_career_subdomains(host.casefold().rstrip("."))
    if (
        _hostname_rejected(host)
        or "." not in host
        or host.startswith("benefits.")
        or ".benefits." in host
        or _is_aggregator_host(host)
        or _host_in(host, _NON_EMPLOYER_HOSTS)
        or not _HOST_RE.fullmatch(host)
    ):
        return None
    return host


def favicon_logo_url(domain: Any) -> str | None:
    """Public Google S2 URL for a verified employer domain. The browser loads it; do not fetch it."""
    host = company_domain(domain)
    if not host:
        return None
    return f"https://www.google.com/s2/favicons?domain={quote(host, safe='')}&sz=128"


def resolve_company_mark(
    *,
    logo: Any = None,
    domain: Any = None,
    website: Any = None,
    application: Any = None,
) -> tuple[str | None, str | None]:
    """Pick a logo URL and employer domain. Application URLs are the last domain candidate."""
    chosen_logo = None
    for candidate in _candidates(logo):
        chosen_logo = https_logo_url(candidate)
        if chosen_logo:
            break
    chosen_domain = None
    for candidate in (*_candidates(domain), *_candidates(website), *_candidates(application)):
        chosen_domain = company_domain(candidate)
        if chosen_domain:
            break
    if chosen_logo is None and chosen_domain:
        chosen_logo = favicon_logo_url(chosen_domain)
    return chosen_logo, chosen_domain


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
    job["description"] = plain_description(row.get("description"))[:20_000] or None
    if job.get("published_at_precision") not in {"datetime", "date"}:
        job["published_at_precision"] = "datetime" if job.get("published_at") else None
    logo_url, domain_name = resolve_company_mark(
        logo=row.get("company_logo_url"),
        domain=row.get("company_domain"),
        website=[row.get("company_website"), row.get("website"), *description_urls(row.get("description"))],
        application=job.get("application_url"),
    )
    job["company_logo_url"] = logo_url
    job["company_domain"] = domain_name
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

