"""Free job-source adapters: company career boards and public remote feeds.

Every adapter returns normalized jobs that match the stored ``jobs`` schema.
Public endpoints only: no API keys, no proxies, no login-based scraping.
"""
from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from app.features.job_listing import (
    application_url,
    company_mark_inputs,
    requirements,
    resolve_company_mark,
    source_label_for,
)

logger = logging.getLogger(__name__)

USER_AGENT = "career-copilot-job-search/1.0"
BOARDS_FILE = Path(__file__).with_name("job_boards.json")

GREENHOUSE_BASE = "https://boards-api.greenhouse.io/v1/boards"
LEVER_BASE = "https://api.lever.co/v0/postings"
ASHBY_BASE = "https://api.ashbyhq.com/posting-api/job-board"
REMOTIVE_URL = "https://remotive.com/api/remote-jobs"
REMOTEOK_URL = "https://remoteok.com/api"
JOBICY_URL = "https://jobicy.com/api/jobs"
HIMALAYAS_URL = "https://himalayas.app/jobs/api"

_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_HTML_TAGS = re.compile(r"<[^>]+>")
_EMPLOYMENT = {
    "fulltime": "full-time",
    "full-time": "full-time",
    "full_time": "full-time",
    "parttime": "part-time",
    "part-time": "part-time",
    "part_time": "part-time",
    "contract": "contract",
    "contractor": "contract",
    "intern": "internship",
    "internship": "internship",
    "temporary": "temporary",
}
_SALARY_INTERVAL = {
    "yearly": "year",
    "per-year-salary": "year",
    "per-year": "year",
    "year": "year",
    "monthly": "month",
    "per-month-salary": "month",
    "per-month": "month",
    "month": "month",
    "weekly": "week",
    "per-week": "week",
    "week": "week",
    "daily": "day",
    "per-day": "day",
    "day": "day",
    "hourly": "hour",
    "per-hour": "hour",
    "hour": "hour",
}


def _clean_html(value: Any, limit: int = 8_000) -> str:
    text = _HTML_TAGS.sub(" ", str(value or ""))
    return re.sub(r"\s+", " ", text).strip()[:limit]


def _text(value: Any) -> str:
    return " ".join(str(value or "").split())


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None


def _posted(value: Any) -> tuple[str | None, str | None]:
    """Return (ISO UTC timestamp, precision) for an ISO string, date string or epoch value."""
    if value is None or isinstance(value, bool):
        return None, None
    if isinstance(value, datetime):
        parsed = value if value.tzinfo else value.replace(tzinfo=UTC)
        return parsed.astimezone(UTC).isoformat(), "datetime"
    if hasattr(value, "year") and hasattr(value, "month") and not hasattr(value, "hour"):
        return f"{value.isoformat()}T00:00:00+00:00", "date"
    if isinstance(value, (int, float)):
        seconds = float(value) / 1000 if float(value) > 1e11 else float(value)
        try:
            return datetime.fromtimestamp(seconds, tz=UTC).isoformat(), "datetime"
        except (OverflowError, OSError, ValueError):
            return None, None
    text = str(value).strip()
    if not text:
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


def _work_mode(value: Any, *extra: Any) -> str | None:
    blob = " ".join(str(v or "") for v in (value, *extra)).casefold()
    if re.search(r"\bhybrid\b", blob):
        return "hybrid"
    if re.search(r"\bremote\b|\bwork from home\b|\bwfh\b", blob):
        return "remote"
    if re.search(r"\bonsite\b|\bon-site\b|\bin office\b|\bin-office\b", blob):
        return "onsite"
    return None


def _employment(value: Any) -> str | None:
    key = re.sub(r"[\s_]+", "-", str(value or "").strip().casefold())
    if key in _EMPLOYMENT:
        return _EMPLOYMENT[key]
    compact = key.replace("-", "")
    return _EMPLOYMENT.get(compact)


def _salary_fields(
    minimum: Any = None,
    maximum: Any = None,
    currency: Any = None,
    interval: Any = None,
) -> dict[str, Any]:
    lower = _number(minimum)
    upper = _number(maximum)
    if lower is not None and upper is not None and lower > upper:
        lower = upper = None
    code = _text(currency).upper()
    period = _SALARY_INTERVAL.get(_text(interval).casefold())
    return {
        "salary_min": lower,
        "salary_max": upper,
        "salary_currency": code if re.fullmatch(r"[A-Z]{3}", code) else None,
        "salary_period": period,
    }


def _build_job(
    *,
    source: str,
    external_id: Any,
    title: Any,
    company: Any,
    location: Any = None,
    description: Any = "",
    url: Any = None,
    destination_kind: str | None = None,
    posted: Any = None,
    tags: Any = None,
    work_mode: str | None = None,
    employment_type: str | None = None,
    salary: dict[str, Any] | None = None,
    logo: Any = None,
    domain: Any = None,
    website: Any = None,
) -> dict[str, Any] | None:
    slug = _text(external_id)[:200]
    clean_title = _text(title)[:300]
    clean_company = _text(company)[:200]
    if not slug or not clean_title or not clean_company:
        return None
    published_at, precision = _posted(posted)
    if not published_at:
        return None
    link = application_url(_text(url)) if isinstance(url, str) else None
    if not link:
        return None
    logo_url, domain_name = resolve_company_mark(logo=logo, domain=domain, website=website, application=link)
    return {
        "source": source,
        "original_source": source,
        "source_label": source_label_for(source, source),
        "external_id": slug,
        "title": clean_title,
        "company": clean_company,
        "location": _text(location)[:200] or None,
        "description": _clean_html(description),
        "application_url": link,
        "destination_kind": destination_kind,
        "published_at": published_at,
        "published_at_precision": precision,
        "requirements": requirements(tags),
        "work_mode": work_mode,
        "employment_type": employment_type,
        **(salary or _salary_fields()),
        "company_logo_url": logo_url,
        "company_domain": domain_name,
    }


def _company_kwargs(item: dict[str, Any]) -> dict[str, Any]:
    logos, domains, websites = company_mark_inputs(item)
    return {"logo": logos, "domain": domains, "website": websites}


def _profile_terms(profile: Any) -> list[str]:
    values = list(getattr(profile, "titles", []) or []) + list(getattr(profile, "skills", []) or [])
    return [" ".join(str(value).split()).casefold() for value in values if str(value).strip()]


def _profile_location(profile: Any) -> str:
    return f"{getattr(profile, 'city', '') or ''} {getattr(profile, 'country', '') or ''}".strip().casefold()


def _relevant(profile: Any, title: str, description: str, tags: list[str], location: str) -> bool:
    terms = _profile_terms(profile)
    if not terms:
        return True
    haystack = " ".join([title, " ".join(tags), description[:3_000]]).casefold()
    for term in terms:
        if re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", haystack):
            return True
    place = _profile_location(profile)
    return bool(place and location and place.split()[0] in location.casefold())


def _fetch_json(url: str, params: dict[str, Any] | None, timeout: float) -> Any:
    with httpx.Client(
        timeout=httpx.Timeout(timeout),
        headers={"Accept": "application/json", "User-Agent": USER_AGENT},
    ) as client:
        response = client.get(url, params=params)
        response.raise_for_status()
        return response.json()


def _parse_greenhouse(payload: Any, company: str, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in (payload or {}).get("jobs") or []:
        if not isinstance(item, dict):
            continue
        location = _text((item.get("location") or {}).get("name"))
        departments = [d.get("name") for d in item.get("departments") or [] if isinstance(d, dict)]
        description = _clean_html(item.get("content"))
        title = _text(item.get("title"))
        if not _relevant(profile, title, description, [str(d) for d in departments], location):
            continue
        job = _build_job(
            source="greenhouse",
            external_id=item.get("id"),
            title=title,
            company=_text(item.get("company_name")) or company,
            location=location,
            description=description,
            url=item.get("absolute_url"),
            destination_kind="source_reported",
            posted=item.get("first_published") or item.get("updated_at"),
            tags=departments,
            work_mode=_work_mode(location),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_lever(payload: Any, company: str, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in payload or []:
        if not isinstance(item, dict):
            continue
        categories = item.get("categories") if isinstance(item.get("categories"), dict) else {}
        location = _text(categories.get("location"))
        title = _text(item.get("text"))
        description = _clean_html(item.get("descriptionPlain") or item.get("description"))
        if not _relevant(profile, title, description, [], location):
            continue
        salary_range = item.get("salaryRange") if isinstance(item.get("salaryRange"), dict) else {}
        job = _build_job(
            source="lever",
            external_id=item.get("id"),
            title=title,
            company=company,
            location=location,
            description=description,
            url=item.get("applyUrl") or item.get("hostedUrl"),
            destination_kind="source_reported" if item.get("applyUrl") else "provider_listing",
            posted=item.get("createdAt"),
            tags=[categories.get("team"), categories.get("department")],
            work_mode=_work_mode(item.get("workplaceType"), location),
            employment_type=_employment(categories.get("commitment")),
            salary=_salary_fields(
                salary_range.get("min"),
                salary_range.get("max"),
                salary_range.get("currency"),
                salary_range.get("interval"),
            ),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_ashby(payload: Any, company: str, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in (payload or {}).get("jobs") or []:
        if not isinstance(item, dict) or item.get("isListed") is False:
            continue
        title = _text(item.get("title"))
        location = _text(item.get("location"))
        description = _clean_html(item.get("descriptionPlain") or item.get("descriptionHtml"))
        if not _relevant(profile, title, description, [], location):
            continue
        apply_url = application_url(item.get("applyUrl"))
        job_url = application_url(item.get("jobUrl"))
        job = _build_job(
            source="ashby",
            external_id=item.get("id"),
            title=title,
            company=company,
            location=location,
            description=description,
            url=apply_url or job_url,
            destination_kind="source_reported" if apply_url else "provider_listing",
            posted=item.get("publishedAt"),
            tags=[item.get("department"), item.get("team")],
            work_mode=_work_mode(item.get("workplaceType"), "remote" if item.get("isRemote") else "", location),
            employment_type=_employment(item.get("employmentType")),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_remotive(payload: Any, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in (payload or {}).get("jobs") or []:
        if not isinstance(item, dict):
            continue
        title = _text(item.get("title"))
        location = _text(item.get("candidate_required_location"))
        tags = [str(tag) for tag in item.get("tags") or [] if isinstance(tag, str)]
        description = _clean_html(item.get("description"))
        if not _relevant(profile, title, description, tags, location):
            continue
        job = _build_job(
            source="remotive",
            external_id=item.get("id"),
            title=title,
            company=item.get("company_name"),
            location=location,
            description=description,
            url=item.get("url"),
            destination_kind="provider_listing",
            posted=item.get("publication_date"),
            tags=tags,
            work_mode="remote",
            employment_type=_employment(item.get("job_type")),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_remoteok(payload: Any, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in payload or []:
        if not isinstance(item, dict) or not item.get("position"):
            continue
        title = _text(item.get("position"))
        location = _text(item.get("location")) or "Remote"
        tags = [str(tag) for tag in item.get("tags") or [] if isinstance(tag, str)]
        description = _clean_html(item.get("description"))
        if not _relevant(profile, title, description, tags, location):
            continue
        apply_url = application_url(item.get("apply_url"))
        job = _build_job(
            source="remoteok",
            external_id=item.get("id") or item.get("slug"),
            title=title,
            company=item.get("company"),
            location=location,
            description=description,
            url=apply_url or item.get("url"),
            destination_kind="source_reported" if apply_url else "provider_listing",
            posted=item.get("date") or item.get("epoch"),
            tags=tags,
            work_mode="remote",
            salary=_salary_fields(item.get("salary_min"), item.get("salary_max")),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_jobicy(payload: Any, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in (payload or {}).get("jobs") or []:
        if not isinstance(item, dict):
            continue
        title = _text(item.get("jobTitle"))
        location = _text(item.get("jobGeo"))
        description = _clean_html(item.get("jobDescription") or item.get("jobExcerpt"))
        tags = [str(item.get("jobIndustry"))] if item.get("jobIndustry") else []
        if not _relevant(profile, title, description, tags, location):
            continue
        job = _build_job(
            source="jobicy",
            external_id=item.get("id"),
            title=title,
            company=item.get("companyName"),
            location=location,
            description=description,
            url=item.get("url"),
            destination_kind="provider_listing",
            posted=item.get("pubDate"),
            tags=tags,
            work_mode="remote",
            employment_type=_employment(item.get("jobType")),
            salary=_salary_fields(
                item.get("salaryMin"),
                item.get("salaryMax"),
                item.get("salaryCurrency"),
                item.get("salaryPeriod"),
            ),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _parse_himalayas(payload: Any, profile: Any) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for item in (payload or {}).get("jobs") or []:
        if not isinstance(item, dict):
            continue
        title = _text(item.get("title"))
        restrictions = item.get("locationRestrictions")
        location = ", ".join(str(v) for v in restrictions) if isinstance(restrictions, list) else _text(restrictions)
        tags = [str(v) for v in item.get("categories") or [] if isinstance(v, str)]
        description = _clean_html(item.get("description"))
        if not _relevant(profile, title, description, tags, location):
            continue
        job = _build_job(
            source="himalayas",
            external_id=item.get("guid"),
            title=title,
            company=item.get("companyName"),
            location=location,
            description=description,
            url=item.get("applicationLink"),
            destination_kind="source_reported",
            posted=item.get("pubDate"),
            tags=tags,
            work_mode="remote",
            employment_type=_employment(item.get("employmentType")),
            salary=_salary_fields(
                item.get("minSalary"),
                item.get("maxSalary"),
                item.get("currency"),
                item.get("salaryPeriod"),
            ),
            **_company_kwargs(item),
        )
        if job:
            jobs.append(job)
    return jobs


def _run_boards(
    source: str,
    tokens: list[str],
    fetch_one: Callable[[str, float], list[dict[str, Any]]],
    timeout: float,
) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    failures = 0
    with ThreadPoolExecutor(max_workers=min(4, len(tokens))) as pool:
        futures = {token: pool.submit(fetch_one, token, timeout) for token in tokens}
        for token, future in futures.items():
            try:
                jobs.extend(future.result(timeout=timeout + 2))
            except Exception as exc:
                failures += 1
                logger.warning("job_board_failed source=%s board=%s error=%s", source, token, type(exc).__name__)
    if failures == len(tokens) and not jobs:
        raise RuntimeError(f"{source}_boards_failed")
    return jobs


def fetch_greenhouse(tokens: list[str], profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    def fetch_one(token: str, seconds: float) -> list[dict[str, Any]]:
        payload = _fetch_json(f"{GREENHOUSE_BASE}/{token}/jobs", {"content": "true"}, seconds)
        return _parse_greenhouse(payload, token.replace("-", " ").title(), profile)

    return _run_boards("greenhouse", tokens, fetch_one, timeout)


def fetch_lever(tokens: list[str], profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    def fetch_one(token: str, seconds: float) -> list[dict[str, Any]]:
        payload = _fetch_json(f"{LEVER_BASE}/{token}", {"mode": "json"}, seconds)
        return _parse_lever(payload, token.replace("-", " ").title(), profile)

    return _run_boards("lever", tokens, fetch_one, timeout)


def fetch_ashby(tokens: list[str], profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    def fetch_one(token: str, seconds: float) -> list[dict[str, Any]]:
        payload = _fetch_json(f"{ASHBY_BASE}/{token}", None, seconds)
        return _parse_ashby(payload, token.replace("-", " ").title(), profile)

    return _run_boards("ashby", tokens, fetch_one, timeout)


def fetch_remotive(profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    return _parse_remotive(_fetch_json(REMOTIVE_URL, None, timeout), profile)


def fetch_remoteok(profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    return _parse_remoteok(_fetch_json(REMOTEOK_URL, None, timeout), profile)


def fetch_jobicy(profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    return _parse_jobicy(_fetch_json(JOBICY_URL, {"count": 50}, timeout), profile)


def fetch_himalayas(profile: Any, *, timeout: float) -> list[dict[str, Any]]:
    return _parse_himalayas(_fetch_json(HIMALAYAS_URL, {"limit": 50}, timeout), profile)


def load_boards(path: str | None = None) -> dict[str, list[str]]:
    target = Path(path) if path else BOARDS_FILE
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    boards: dict[str, list[str]] = {}
    for source in ("greenhouse", "lever", "ashby"):
        values = raw.get(source)
        if isinstance(values, list):
            boards[source] = [str(v).strip() for v in values if re.fullmatch(r"[A-Za-z0-9_-]{1,80}", str(v).strip())]
        else:
            boards[source] = []
    return boards


def _jobspy_adapter(settings: Any, profile: Any, max_days_old: int) -> list[dict[str, Any]]:
    from app.features.jobspy_source import search_jobspy

    return search_jobspy(settings, profile, max_days_old=max_days_old)


def build_source_adapters(
    settings: Any, profile: Any
) -> list[tuple[str, bool, Callable[[], list[dict[str, Any]]]]]:
    """Build (name, enabled, runner) adapters for boards, remote feeds and JobSpy."""
    timeout = float(getattr(settings, "job_source_timeout_seconds", 12.0))
    max_days = int(getattr(settings, "jobs_default_max_days_old", 7))
    boards = load_boards(getattr(settings, "job_boards_path", "") or None)
    adapters: list[tuple[str, bool, Callable[[], list[dict[str, Any]]]]] = []
    for source, fetch in (
        ("greenhouse", lambda: fetch_greenhouse(boards.get("greenhouse", []), profile, timeout=timeout)),
        ("lever", lambda: fetch_lever(boards.get("lever", []), profile, timeout=timeout)),
        ("ashby", lambda: fetch_ashby(boards.get("ashby", []), profile, timeout=timeout)),
    ):
        enabled = bool(getattr(settings, f"{source}_enabled", True)) and bool(boards.get(source))
        adapters.append((source, enabled, fetch))
    for source, fetch in (
        ("remotive", lambda: fetch_remotive(profile, timeout=timeout)),
        ("remoteok", lambda: fetch_remoteok(profile, timeout=timeout)),
        ("jobicy", lambda: fetch_jobicy(profile, timeout=timeout)),
        ("himalayas", lambda: fetch_himalayas(profile, timeout=timeout)),
    ):
        adapters.append((source, bool(getattr(settings, f"{source}_enabled", True)), fetch))
    adapters.append(
        ("jobspy", bool(getattr(settings, "jobspy_enabled", False)), lambda: _jobspy_adapter(settings, profile, max_days))
    )
    return adapters
