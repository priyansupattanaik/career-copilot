"""Optional JobSpy adapter for LinkedIn, Indeed and Naukri.

``python-jobspy`` is an optional dependency. It is imported lazily so the web
process does not pay its import memory cost unless JobSpy is enabled, and a
missing install or a blocked board degrades to the other sources.
"""
from __future__ import annotations

import logging
import re
from datetime import UTC, datetime
from typing import Any

from app.features.job_listing import (
    application_url,
    company_mark_inputs,
    requirements,
    resolve_company_mark,
    source_label_for,
)

logger = logging.getLogger(__name__)

SITE_LABELS = {"linkedin": "LinkedIn", "indeed": "Indeed", "naukri": "Naukri"}
_INTERVAL = {
    "yearly": "year",
    "monthly": "month",
    "weekly": "week",
    "daily": "day",
    "hourly": "hour",
}
_EMPLOYMENT = {
    "fulltime": "full-time",
    "parttime": "part-time",
    "contract": "contract",
    "contractor": "contract",
    "internship": "internship",
    "intern": "internship",
    "temporary": "temporary",
    "other": None,
}
_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _text(value: Any) -> str:
    if value is None:
        return ""
    try:
        if value != value:  # pandas NaN
            return ""
    except Exception:
        pass
    return " ".join(str(value).split())


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number < 0:
        return None
    return number


def _posted(value: Any) -> tuple[str | None, str | None]:
    if value is None:
        return None, None
    if isinstance(value, datetime):
        parsed = value if value.tzinfo else value.replace(tzinfo=UTC)
        return parsed.astimezone(UTC).isoformat(), "datetime"
    if hasattr(value, "year") and hasattr(value, "month") and not hasattr(value, "hour"):
        return f"{value.isoformat()}T00:00:00+00:00", "date"
    text = _text(value)
    if not text or text.casefold() in {"nan", "nat", "none"}:
        return None, None
    if _DATE_ONLY.match(text):
        return f"{text}T00:00:00+00:00", "date"
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None, None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).isoformat(), "datetime"


def _employment(value: Any) -> str | None:
    key = re.sub(r"[\s_-]+", "", _text(value).casefold())
    if key in _EMPLOYMENT:
        return _EMPLOYMENT[key]
    if "intern" in key:
        return "internship"
    if "contract" in key:
        return "contract"
    if "part" in key and "time" in key:
        return "part-time"
    if "full" in key and "time" in key:
        return "full-time"
    return None


def row_to_job(row: dict[str, Any]) -> dict[str, Any] | None:
    """Convert one JobSpy result row into the normalized job shape."""
    site = _text(row.get("site")).casefold()
    if site not in SITE_LABELS:
        return None
    title = _text(row.get("title"))[:300]
    company = _text(row.get("company"))[:200]
    published_at, precision = _posted(row.get("date_posted"))
    if not title or not company or not published_at:
        return None
    direct = application_url(_text(row.get("job_url_direct")))
    listing = application_url(_text(row.get("job_url")))
    link = direct or listing
    if not link:
        return None
    lower = _number(row.get("min_amount"))
    upper = _number(row.get("max_amount"))
    if lower is not None and upper is not None and lower > upper:
        lower = upper = None
    currency = _text(row.get("currency")).upper()
    skills = row.get("skills")
    if isinstance(skills, str):
        skills = [part for part in re.split(r"[,;|]", skills) if part.strip()]
    location = _text(row.get("location")) or None
    is_remote = row.get("is_remote")
    work_mode = "remote" if is_remote is True or "remote" in (location or "").casefold() else None
    logos, domains, websites = company_mark_inputs(row)
    logo_url, domain_name = resolve_company_mark(
        logo=logos,
        domain=domains,
        website=websites,
        application=link,
    )
    return {
        "source": site,
        "original_source": site,
        "source_label": source_label_for(site, site),
        "external_id": (_text(row.get("id")) or link)[:200],
        "title": title,
        "company": company,
        "location": location,
        "description": _text(row.get("description"))[:8_000],
        "application_url": link,
        "destination_kind": "source_reported" if direct else "provider_listing",
        "published_at": published_at,
        "published_at_precision": precision,
        "requirements": requirements(skills if isinstance(skills, list) else []),
        "work_mode": work_mode,
        "employment_type": _employment(row.get("job_type")),
        "salary_min": lower,
        "salary_max": upper,
        "salary_currency": currency if re.fullmatch(r"[A-Z]{3}", currency) else None,
        "salary_period": _INTERVAL.get(_text(row.get("interval")).casefold()),
        "company_logo_url": logo_url,
        "company_domain": domain_name,
    }


def search_jobspy(settings: Any, profile: Any, *, max_days_old: int = 7) -> list[dict[str, Any]]:
    """Run JobSpy for the enabled sites. Raises RuntimeError when unavailable or fully blocked."""
    try:
        from jobspy import scrape_jobs
    except ImportError as exc:
        raise RuntimeError("jobspy_not_installed") from exc

    sites = [
        part.strip().casefold()
        for part in str(getattr(settings, "jobspy_sites", "linkedin,indeed,naukri")).split(",")
        if part.strip().casefold() in SITE_LABELS
    ]
    titles = list(getattr(profile, "titles", []) or [])
    term = titles[0] if titles else "Software Engineer"
    location = getattr(profile, "city", "") or getattr(profile, "country", "") or ""
    wanted = int(getattr(settings, "jobspy_results_wanted", 10))
    country = getattr(profile, "country", "") or "USA"
    jobs: list[dict[str, Any]] = []
    failures: list[str] = []
    for site in sites:
        options: dict[str, Any] = {
            "site_name": site,
            "search_term": term,
            "results_wanted": wanted,
            "hours_old": max(1, int(max_days_old)) * 24,
            "linkedin_fetch_description": False,
        }
        if location:
            options["location"] = location
        if site == "indeed":
            options["country_indeed"] = country
        try:
            frame = scrape_jobs(**options)
        except Exception as exc:
            failures.append(site)
            logger.warning("jobspy_site_failed site=%s error=%s", site, type(exc).__name__)
            continue
        for record in frame.to_dict("records"):
            job = row_to_job(record)
            if job:
                jobs.append(job)
    if sites and len(failures) == len(sites) and not jobs:
        raise RuntimeError("jobspy_all_sites_failed")
    return jobs
