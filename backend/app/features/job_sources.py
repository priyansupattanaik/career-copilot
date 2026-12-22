"""Shared job-source orchestration: per-user locks, caching, freshness, deduplication."""
from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import UTC, datetime, timedelta
from typing import Any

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


def deduplicate_jobs(jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate by normalized (company, title, location), preferring direct employer links."""
    chosen: dict[tuple[str, str, str], dict[str, Any]] = {}
    for job in jobs:
        key = (
            _norm_key(job.get("company")),
            _norm_key(job.get("title")),
            _norm_key(job.get("location")),
        )
        if not key[0] or not key[1]:
            continue
        existing = chosen.get(key)
        if existing is None:
            chosen[key] = job
            continue
        if _is_direct_employer_url(job) and not _is_direct_employer_url(existing):
            chosen[key] = job
    return list(chosen.values())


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
