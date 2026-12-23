"""Shared job-source orchestration: per-user locks, caching, freshness, deduplication."""
from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import UTC, datetime, timedelta
from typing import Any

from app.features.job_listing import company_domain
from app.features.job_search_profile import is_seniority_mismatch

logger = logging.getLogger(__name__)

DEFAULT_MAX_DAYS_OLD = 7
CACHE_TTL_SECONDS = 600.0  # 10 minutes per identical source query
# Respect each source's published request-frequency guidance.
SOURCE_CACHE_TTL_SECONDS = {
    "remotive": 6 * 60 * 60.0,  # Remotive asks for at most a few requests per day
    "jobicy": 60 * 60.0,  # Jobicy asks for automated sync at most once per hour
}

_user_locks_guard = threading.Lock()
_user_locks: dict[str, threading.Lock] = {}

_cache_guard = threading.Lock()
_query_cache: dict[tuple[Any, ...], tuple[float, list[dict[str, Any]]]] = {}


def get_user_sync_lock(user_id: str) -> threading.Lock:
    """Return a per-user lock so one user's sync never blocks other users."""
    key = str(user_id)
    with _user_locks_guard:
        lock = _user_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _user_locks[key] = lock
        return lock


def clear_query_cache() -> None:
    with _cache_guard:
        _query_cache.clear()


def _norm_key(value: str | None) -> str:
    return " ".join(str(value or "").casefold().split())


_COMPANY_NOISE = re.compile(
    r"\b(?:university|universities|inc|incorporated|ltd|limited|corp|corporation)\b\.?",
    re.IGNORECASE,
)


def _canonical_company(value: str | None) -> str:
    text = _COMPANY_NOISE.sub(" ", _norm_key(value))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


def _employer_domain(job: dict[str, Any]) -> str:
    for value in (job.get("company_domain"), job.get("application_url"), job.get("url")):
        host = company_domain(value)
        if host:
            return host
    return ""


def filter_fresh_jobs(
    jobs: list[dict[str, Any]],
    *,
    max_days_old: int = DEFAULT_MAX_DAYS_OLD,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Keep only jobs with a valid posting date within `max_days_old`. Never uses retrieval time."""
    cutoff = (now or datetime.now(UTC)) - timedelta(days=max(1, int(max_days_old)))
    fresh: list[dict[str, Any]] = []
    for job in jobs:
        raw = job.get("published_at")
        if not isinstance(raw, str) or not raw.strip():
            continue
        try:
            posted = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            continue
        if posted.tzinfo is None:
            posted = posted.replace(tzinfo=UTC)
        if posted >= cutoff:
            fresh.append(job)
    return fresh


def _is_direct_employer_url(job: dict[str, Any]) -> bool:
    source = str(job.get("source") or "").casefold()
    if source in {"greenhouse", "lever", "ashby"}:
        return True
    return job.get("destination_kind") == "source_reported"


def _calendar_published_date(value: Any) -> str:
    """Calendar day of a source timestamp. Empty when the listing has no parseable date."""
    if not isinstance(value, str) or not value.strip():
        return ""
    try:
        posted = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return ""
    return posted.date().isoformat()


def deduplicate_jobs(jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drop near-duplicates of the same role, preferring a direct employer link.

    A listing matches another when the title matches and any of these do:
    the location plus canonical company (legal suffixes removed), the location
    plus non-aggregator root domain, or the canonical company plus the calendar
    published date. Listings with no title are kept as their own rows.
    """
    chosen: dict[tuple[str, int], dict[str, Any]] = {}
    order: list[tuple[str, int]] = []
    index_by_key: dict[tuple[str, str, str, str], tuple[str, int]] = {}

    def identity_keys(job: dict[str, Any]) -> list[tuple[str, str, str, str]]:
        title = _norm_key(job.get("title"))
        location = _norm_key(job.get("location"))
        if not title:
            return []
        keys: list[tuple[str, str, str, str]] = []
        company = _canonical_company(job.get("company"))
        domain = _employer_domain(job)
        published = _calendar_published_date(job.get("published_at"))
        if company:
            keys.append(("company", company, title, location))
        if domain:
            keys.append(("domain", domain, title, location))
        if company and published:
            keys.append(("published", company, title, published))
        return keys

    for job in jobs:
        keys = identity_keys(job)
        match = next((index_by_key[key] for key in keys if key in index_by_key), None)
        if match is None:
            match = ("row", len(order))
            order.append(match)
            chosen[match] = job
        elif _is_direct_employer_url(job) and not _is_direct_employer_url(chosen[match]):
            chosen[match] = job
        for key in identity_keys(chosen[match]):
            index_by_key[key] = match
        for key in keys:
            index_by_key[key] = match
    return [chosen[key] for key in order]


def run_sources_concurrently(
    adapters: list[tuple[str, bool, Callable[[], list[dict[str, Any]]]]],
    *,
    cache_namespace: tuple[Any, ...],
    timeout_seconds: float = 15.0,
    max_days_old: int = DEFAULT_MAX_DAYS_OLD,
    experience_level: str = "entry",
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Run enabled job adapters concurrently with per-source timeouts and status reporting."""
    all_jobs: list[dict[str, Any]] = []
    statuses: dict[str, dict[str, Any]] = {}

    def _run_one(name: str, fn: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
        ckey = (name, *cache_namespace)
        now_ts = time.monotonic()
        ttl = SOURCE_CACHE_TTL_SECONDS.get(name, CACHE_TTL_SECONDS)
        with _cache_guard:
            cached = _query_cache.get(ckey)
            if cached and (now_ts - cached[0]) < ttl:
                return list(cached[1])
        result = fn()
        with _cache_guard:
            _query_cache[ckey] = (now_ts, list(result))
        return result

    enabled: list[tuple[str, Callable[[], list[dict[str, Any]]]]] = []
    for name, is_enabled, fn in adapters:
        if not is_enabled:
            statuses[name] = {"status": "skipped", "count": 0}
        else:
            enabled.append((name, fn))

    if enabled:
        pool = ThreadPoolExecutor(max_workers=len(enabled))
        futures = {name: pool.submit(_run_one, name, fn) for name, fn in enabled}
        try:
            _, pending = wait(list(futures.values()), timeout=timeout_seconds)
            for name, fut in futures.items():
                if fut in pending:
                    fut.cancel()
                    logger.warning("job_source_timeout source=%s", name)
                    statuses[name] = {"status": "failed", "count": 0, "reason": "timeout"}
                    continue
                try:
                    raw_items = fut.result()
                except Exception as exc:
                    logger.warning("job_source_failed source=%s error=%s", name, type(exc).__name__)
                    statuses[name] = {"status": "failed", "count": 0, "reason": type(exc).__name__}
                    continue
                fresh = filter_fresh_jobs(raw_items or [], max_days_old=max_days_old)
                if not fresh:
                    statuses[name] = {"status": "empty", "count": 0}
                else:
                    statuses[name] = {"status": "ok", "count": len(fresh)}
                    all_jobs.extend(fresh)
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

    filtered = [job for job in all_jobs if not is_seniority_mismatch(str(job.get("title") or ""), experience_level)]
    return deduplicate_jobs(filtered), statuses
