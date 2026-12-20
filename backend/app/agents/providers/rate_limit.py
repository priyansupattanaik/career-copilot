from __future__ import annotations

import asyncio
import json
import logging
import re
import tempfile
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.core.errors import ApiError

logger = logging.getLogger(__name__)

DEFAULT_LLM_RPM = 40.0


class AsyncRpmLimiter:
    def __init__(self, *, rpm: float = DEFAULT_LLM_RPM, name: str = "llm"):
        self.name = name
        self._rpm = max(1.0, float(rpm))
        self._min_interval = 60.0 / self._rpm
        self._lock = asyncio.Lock()
        self._last_mono = 0.0
        self._total_waits = 0
        self._total_acquired = 0

    @property
    def rpm(self) -> float:
        return self._rpm

    @property
    def min_interval(self) -> float:
        return self._min_interval

    def configure(self, rpm: float) -> None:
        self._rpm = max(1.0, float(rpm))
        self._min_interval = 60.0 / self._rpm

    def snapshot(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "rpm": self._rpm,
            "min_interval_seconds": round(self._min_interval, 3),
            "acquired": self._total_acquired,
            "waits": self._total_waits,
        }

    async def acquire(self) -> float:
        async with self._lock:
            now = time.monotonic()
            wait = self._min_interval - (now - self._last_mono)
            waited = 0.0
            if wait > 0:
                self._total_waits += 1
                await asyncio.sleep(wait)
                waited = wait
                now = time.monotonic()
            self._last_mono = now
            self._total_acquired += 1
            return waited


def parse_retry_after_seconds(value: str | None, *, default: float = 1.0) -> float:
    if value is None:
        return default
    try:
        seconds = float(str(value).strip())
    except (TypeError, ValueError):
        return default
    if seconds < 0:
        return default
    return min(seconds, 60.0)


_provider_limiters: dict[str, AsyncRpmLimiter] = {}
_provider_limiters_lock = threading.Lock()


async def provider_rpm_limiter(name: str, rpm: float) -> AsyncRpmLimiter:
    """Return a shared per-provider RPM limiter, reconfigured when the budget changes."""
    with _provider_limiters_lock:
        limiter = _provider_limiters.get(name)
        if limiter is None:
            limiter = AsyncRpmLimiter(rpm=rpm, name=name)
            _provider_limiters[name] = limiter
        elif abs(limiter.rpm - float(rpm)) > 1e-6:
            limiter.configure(rpm)
        return limiter


class DailyUsageGuard:
    """Daily AI request & token ceiling durable across worker restarts and container replacements.

    Persists locally in a temp file and, when Supabase Storage credentials are configured,
    synchronizes daily counts to a private system object in ``SUPABASE_STORAGE_BUCKET``.
    """

    def __init__(
        self,
        state_path: Path | None = None,
        *,
        supabase_url: str = "",
        supabase_key: str = "",
        storage_bucket: str = "",
    ) -> None:
        self._state_path = state_path or (Path(tempfile.gettempdir()) / "career_copilot_ai_daily_usage.json")
        self._lock = threading.Lock()
        self._supabase_url = (supabase_url or "").strip().rstrip("/")
        self._supabase_key = (supabase_key or "").strip()
        self._storage_bucket = (storage_bucket or "").strip()
        self._remote_loaded_date: str | None = None
        self._fail_open: bool = False

    def configure_remote(
        self, *, supabase_url: str, supabase_key: str, storage_bucket: str, fail_open: bool = False
    ) -> None:
        with self._lock:
            self._supabase_url = (supabase_url or "").strip().rstrip("/")
            self._supabase_key = (supabase_key or "").strip()
            self._storage_bucket = (storage_bucket or "").strip()
            self._fail_open = bool(fail_open)

    def _remote_object_url(self, today: str) -> str | None:
        if not (self._supabase_url and self._supabase_key and self._storage_bucket):
            return None
        return f"{self._supabase_url}/storage/v1/object/{self._storage_bucket}/_system/ai_daily_usage_{today}.json"

    def _load_remote(self, today: str) -> dict[str, Any] | None:
        url = self._remote_object_url(today)
        if not url:
            return None
        try:
            import httpx

            r = httpx.get(
                url,
                headers={"apikey": self._supabase_key, "Authorization": f"Bearer {self._supabase_key}"},
                timeout=3.0,
            )
            if r.status_code in (400, 404):
                return None
            if r.status_code != 200:
                raise ApiError(503, "ai_usage_accounting_unavailable", "Durable AI usage accounting is unavailable.")
            data = r.json()
            if isinstance(data, dict) and data.get("date") == today:
                return {
                    "date": today,
                    "requests": int(data.get("requests") or 0),
                    "tokens": int(data.get("tokens") or 0),
                    "tts_characters": int(data.get("tts_characters") or 0),
                    "stt_seconds": int(data.get("stt_seconds") or 0),
                    "youtube_quota_units": int(data.get("youtube_quota_units") or 0),
                    "non_llm_usd": float(data.get("non_llm_usd") or 0.0),
                    "estimated_usd": float(data.get("estimated_usd") or 0.0),
                    "users": dict(data.get("users") or {}),
                }
            return None
        except ApiError:
            raise
        except Exception as exc:
            raise ApiError(
                503, "ai_usage_accounting_unavailable", "Durable AI usage accounting read failed."
            ) from exc

    def _save_remote(self, state: dict[str, Any]) -> None:
        url = self._remote_object_url(str(state.get("date") or ""))
        if not url:
            return
        try:
            import httpx

            r = httpx.post(
                url,
                headers={
                    "apikey": self._supabase_key,
                    "Authorization": f"Bearer {self._supabase_key}",
                    "Content-Type": "application/json",
                    "x-upsert": "true",
                },
                content=json.dumps(state),
                timeout=3.0,
            )
            if r.status_code not in (200, 201):
                raise ApiError(503, "ai_usage_accounting_unavailable", "Durable AI usage accounting write failed.")
        except ApiError:
            raise
        except Exception as exc:
            raise ApiError(
                503, "ai_usage_accounting_unavailable", "Durable AI usage accounting write failed."
            ) from exc

    def _today_key(self) -> str:
        return datetime.now(UTC).strftime("%Y-%m-%d")

    def _load(self) -> dict[str, Any]:
        today = self._today_key()
        local_state: dict[str, Any] = {
            "date": today,
            "requests": 0,
            "tokens": 0,
            "tts_characters": 0,
            "stt_seconds": 0,
            "youtube_quota_units": 0,
            "non_llm_usd": 0.0,
            "estimated_usd": 0.0,
            "users": {},
        }
        try:
            if self._state_path.is_file():
                data = json.loads(self._state_path.read_text(encoding="utf-8"))
                if isinstance(data, dict) and data.get("date") == today:
                    local_state = {
                        "date": today,
                        "requests": int(data.get("requests") or 0),
                        "tokens": int(data.get("tokens") or 0),
                        "tts_characters": int(data.get("tts_characters") or 0),
                        "stt_seconds": int(data.get("stt_seconds") or 0),
                        "youtube_quota_units": int(data.get("youtube_quota_units") or 0),
                        "non_llm_usd": float(data.get("non_llm_usd") or 0.0),
                        "estimated_usd": float(data.get("estimated_usd") or 0.0),
                        "users": dict(data.get("users") or {}),
                    }
        except Exception:
            pass
        try:
            remote = self._load_remote(today)
        except ApiError:
            if not self._fail_open:
                raise
            logger.warning("ai_usage_remote_read_fallback_local")
            remote = None
        if remote is not None:
            for k in ("requests", "tokens", "tts_characters", "stt_seconds", "youtube_quota_units"):
                local_state[k] = max(int(local_state.get(k) or 0), int(remote.get(k) or 0))
            local_state["non_llm_usd"] = max(float(local_state.get("non_llm_usd") or 0.0), float(remote.get("non_llm_usd") or 0.0))
            local_state["estimated_usd"] = max(float(local_state.get("estimated_usd") or 0.0), float(remote.get("estimated_usd") or 0.0))
            remote_users = remote.get("users") if isinstance(remote.get("users"), dict) else {}
            merged_users = dict(local_state.get("users") or {})
            for uid_key, u_vals in remote_users.items():
                if not isinstance(u_vals, dict):
                    continue
                cur = dict(merged_users.get(uid_key) or {})
                for mk in ("requests", "tts_characters", "stt_seconds"):
                    cur[mk] = max(int(cur.get(mk) or 0), int(u_vals.get(mk) or 0))
                merged_users[uid_key] = cur
            local_state["users"] = merged_users
        return local_state

    def _save(self, state: dict[str, Any], *, sync_remote: bool = True) -> None:
        self._state_path.write_text(json.dumps(state), encoding="utf-8")
        if sync_remote:
            try:
                self._save_remote(state)
            except ApiError:
                if not self._fail_open:
                    raise
                logger.warning("ai_usage_remote_write_fallback_local")

    def _recompute_usd(self, state: dict[str, Any], usd_per_million_tokens: float = 0.60) -> float:
        llm_usd = (int(state.get("tokens") or 0) * usd_per_million_tokens) / 1_000_000.0
        non_llm_usd = float(state.get("non_llm_usd") or 0.0)
        total = round(llm_usd + non_llm_usd, 6)
        state["estimated_usd"] = total
        return total

    def reserve_before_request(
        self,
        *,
        max_requests: int,
        max_tokens: int,
        estimated_tokens: int = 0,
        max_usd: float | None = None,
        usd_per_million_tokens: float = 0.60,
        user_id: str | None = None,
        per_user_max_requests: int | None = None,
    ) -> int:
        est = max(0, int(estimated_tokens))
        with self._lock:
            state = self._load()
            if state["requests"] + 1 > max_requests:
                raise ApiError(429, "ai_daily_request_limit", "Daily AI request budget reached. Try again tomorrow.")
            if state["tokens"] + est > max_tokens:
                raise ApiError(429, "ai_daily_token_limit", "Daily AI token budget reached. Try again tomorrow.")
            projected_usd = ((state["tokens"] + est) * usd_per_million_tokens) / 1_000_000.0 + float(state.get("non_llm_usd") or 0.0)
            if max_usd is not None and projected_usd > max_usd:
                raise ApiError(429, "ai_daily_usd_limit", "Daily AI financial exposure ceiling reached. Try again tomorrow.")
            if user_id and per_user_max_requests is not None:
                users = state.setdefault("users", {})
                u_rec = users.setdefault(str(user_id), {})
                u_reqs = int(u_rec.get("requests") or 0)
                if u_reqs + 1 > per_user_max_requests:
                    raise ApiError(429, "ai_user_daily_request_limit", "Per-user daily AI request limit reached. Try again tomorrow.")
                u_rec["requests"] = u_reqs + 1
            state["requests"] += 1
            state["tokens"] += est
            self._recompute_usd(state, usd_per_million_tokens)
            self._save(state, sync_remote=True)
            return est

    def reconcile_usage(self, *, reserved_tokens: int, actual_tokens: int) -> dict[str, Any]:
        delta = int(actual_tokens) - int(reserved_tokens)
        with self._lock:
            state = self._load()
            state["tokens"] = max(0, state["tokens"] + delta)
            self._recompute_usd(state)
            self._save(state, sync_remote=True)
            return dict(state)

    def reserve_stage4_metric(
        self,
        *,
        metric: str,
        amount: int,
        max_amount: int,
        estimated_usd_delta: float = 0.0,
        max_usd: float | None = None,
        user_id: str | None = None,
        per_user_max_amount: int | None = None,
    ) -> int:
        """Reserve non-LLM usage (tts_characters, stt_seconds, youtube_quota_units) before dispatch."""
        amt = max(0, int(amount))
        with self._lock:
            state = self._load()
            current = int(state.get(metric) or 0)
            if current + amt > max_amount:
                raise ApiError(429, f"ai_daily_{metric}_limit", f"Daily {metric} ceiling reached. Try again tomorrow.")
            cur_total = self._recompute_usd(state)
            if max_usd is not None and (cur_total + estimated_usd_delta) > max_usd:
                raise ApiError(429, "ai_daily_usd_limit", "Daily AI financial exposure ceiling reached. Try again tomorrow.")
            if user_id and per_user_max_amount is not None:
                users = state.setdefault("users", {})
                u_rec = users.setdefault(str(user_id), {})
                u_val = int(u_rec.get(metric) or 0)
                if u_val + amt > per_user_max_amount:
                    raise ApiError(429, f"ai_user_daily_{metric}_limit", f"Per-user daily {metric} limit reached. Try again tomorrow.")
                u_rec[metric] = u_val + amt
            state[metric] = current + amt
            state["non_llm_usd"] = round(float(state.get("non_llm_usd") or 0.0) + estimated_usd_delta, 6)
            self._recompute_usd(state)
            self._save(state, sync_remote=True)
            return amt

    def check_before_request(self, *, max_requests: int, max_tokens: int, estimated_tokens: int = 0) -> None:
        with self._lock:
            state = self._load()
            if state["requests"] + 1 > max_requests:
                raise ApiError(429, "ai_daily_request_limit", "Daily AI request budget reached. Try again tomorrow.")
            if state["tokens"] + max(0, int(estimated_tokens)) > max_tokens:
                raise ApiError(429, "ai_daily_token_limit", "Daily AI token budget reached. Try again tomorrow.")

    def record_usage(self, *, requests: int = 1, tokens: int = 0) -> dict[str, Any]:
        with self._lock:
            state = self._load()
            state["requests"] += max(0, int(requests))
            state["tokens"] += max(0, int(tokens))
            self._save(state)
            return dict(state)

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._load()


_daily_guard: DailyUsageGuard | None = None
_daily_guard_lock = threading.Lock()
_concurrency_semaphores: dict[int, asyncio.Semaphore] = {}


def get_daily_usage_guard() -> DailyUsageGuard:
    global _daily_guard
    with _daily_guard_lock:
        if _daily_guard is None:
            _daily_guard = DailyUsageGuard()
        return _daily_guard


class CanaryBudgetGuard(DailyUsageGuard):
    """Server-side persistent canary budget guard scoped to an authorization epoch."""

    def __init__(self, epoch: str, state_path: Path | None = None) -> None:
        safe_epoch = re.sub(r"[^a-zA-Z0-9_-]", "-", (epoch or "default").strip()) or "default"
        super().__init__(
            state_path=state_path or (Path(tempfile.gettempdir()) / f"career_copilot_canary_{safe_epoch}.json")
        )
        self._epoch = safe_epoch

    def _remote_object_url(self, _today: str) -> str | None:
        if not (self._supabase_url and self._supabase_key and self._storage_bucket):
            return None
        return f"{self._supabase_url}/storage/v1/object/{self._storage_bucket}/_system/ai_canary_budget_{self._epoch}.json"

    def _recompute_usd(self, state: dict[str, Any], usd_per_million_tokens: float = 0.50) -> float:
        llm_usd = (int(state.get("tokens") or 0) * usd_per_million_tokens) / 1_000_000.0
        non_llm_usd = float(state.get("non_llm_usd") or 0.0)
        total = round(llm_usd + non_llm_usd, 6)
        state["estimated_usd"] = total
        return total

    def reserve_before_request(
        self,
        *,
        max_requests: int,
        max_tokens: int,
        estimated_tokens: int = 0,
        max_usd: float | None = None,
        usd_per_million_tokens: float = 0.50,
    ) -> int:
        est = max(0, int(estimated_tokens))
        with self._lock:
            state = self._load()
            if state["requests"] + 1 > max_requests:
                raise ApiError(429, "ai_canary_request_limit", "Canary request budget reached.")
            if state["tokens"] + est > max_tokens:
                raise ApiError(429, "ai_canary_token_limit", "Canary token budget reached.")
            projected_usd = ((state["tokens"] + est) * usd_per_million_tokens) / 1_000_000.0 + float(state.get("non_llm_usd") or 0.0)
            if max_usd is not None and projected_usd > max_usd:
                raise ApiError(429, "ai_canary_usd_limit", "Canary financial exposure ceiling reached.")
            state["requests"] += 1
            state["tokens"] += est
            self._recompute_usd(state, usd_per_million_tokens)
            self._save(state, sync_remote=True)
            return est

    def reconcile_usage(self, *, reserved_tokens: int, actual_tokens: int) -> dict[str, Any]:
        delta = int(actual_tokens) - int(reserved_tokens)
        with self._lock:
            state = self._load()
            state["tokens"] = max(0, state["tokens"] + delta)
            self._recompute_usd(state)
            self._save(state, sync_remote=True)
            return dict(state)

    def reserve_stage4_metric(
        self,
        *,
        metric: str,
        amount: int,
        max_amount: int,
        estimated_usd_delta: float = 0.0,
        max_usd: float | None = None,
    ) -> int:
        """Reserve Stage 4 non-LLM usage (tts_characters, stt_seconds, youtube_quota_units) before dispatch."""
        amt = max(0, int(amount))
        with self._lock:
            state = self._load()
            current = int(state.get(metric) or 0)
            if current + amt > max_amount:
                raise ApiError(429, f"ai_canary_{metric}_limit", f"Canary {metric} ceiling reached.")
            cur_total = self._recompute_usd(state)
            if max_usd is not None and (cur_total + estimated_usd_delta) > max_usd:
                raise ApiError(429, "ai_canary_usd_limit", "Canary financial exposure ceiling reached.")
            state[metric] = current + amt
            state["non_llm_usd"] = round(float(state.get("non_llm_usd") or 0.0) + estimated_usd_delta, 6)
            self._recompute_usd(state)
            self._save(state, sync_remote=True)
            return amt


_canary_guards: dict[str, CanaryBudgetGuard] = {}


def get_canary_budget_guard(epoch: str) -> CanaryBudgetGuard:
    key = (epoch or "default").strip() or "default"
    with _daily_guard_lock:
        guard = _canary_guards.get(key)
        if guard is None:
            guard = CanaryBudgetGuard(key)
            _canary_guards[key] = guard
        return guard


def provider_concurrency_semaphore(max_concurrent: int) -> asyncio.Semaphore:
    limit = max(1, int(max_concurrent or 5))
    sem = _concurrency_semaphores.get(limit)
    if sem is None:
        sem = asyncio.Semaphore(limit)
        _concurrency_semaphores[limit] = sem
    return sem


def reserve_llm_request(settings: Any, payload: dict[str, Any]) -> list[tuple[DailyUsageGuard, int]]:
    """Charge every outbound attempt, including repairs and secondary providers."""
    daily_guard = get_daily_usage_guard()
    if getattr(settings, "supabase_storage_configured", False):
        daily_guard.configure_remote(
            supabase_url=settings.resolved_supabase_url,
            supabase_key=settings.supabase_server_key,
            storage_bucket=settings.supabase_storage_bucket,
            fail_open=not getattr(settings, "is_production", False),
        )
    max_daily_reqs = int(getattr(settings, "ai_daily_request_limit", 500) or 500)
    max_daily_toks = int(getattr(settings, "ai_daily_token_limit", 1_500_000) or 1_500_000)
    max_daily_usd = float(getattr(settings, "ai_daily_usd_limit", 1.00) or 1.00)
    canary_guard = None
    if getattr(settings, "ai_canary_budget_enabled", False):
        canary_guard = get_canary_budget_guard(str(getattr(settings, "ai_canary_epoch", "") or "default"))
        if getattr(settings, "supabase_storage_configured", False):
            canary_guard.configure_remote(
                supabase_url=settings.resolved_supabase_url,
                supabase_key=settings.supabase_server_key,
                storage_bucket=settings.supabase_storage_bucket,
            )
    canary_max_reqs = int(getattr(settings, "ai_canary_max_requests", 5) or 5)
    canary_max_toks = int(getattr(settings, "ai_canary_max_tokens", 20_000) or 20_000)
    canary_max_usd = float(getattr(settings, "ai_canary_max_usd", 0.015) or 0.015)
    est_tokens = max(512, int(payload.get("max_tokens") or 2048) + len(json.dumps(payload)) // 4)
    canary_reserved = 0
    if canary_guard is not None:
        canary_reserved = canary_guard.reserve_before_request(
            max_requests=canary_max_reqs,
            max_tokens=canary_max_toks,
            estimated_tokens=est_tokens,
            max_usd=canary_max_usd,
        )
    reserved = daily_guard.reserve_before_request(
        max_requests=max_daily_reqs,
        max_tokens=max_daily_toks,
        estimated_tokens=est_tokens,
        max_usd=max_daily_usd,
    )
    reservations = [(daily_guard, reserved)]
    if canary_guard is not None:
        reservations.append((canary_guard, canary_reserved))
    return reservations


def reconcile_llm_request(reservations: list[tuple[DailyUsageGuard, int]], body: Any) -> None:
    usage = body.get("usage") if isinstance(body, dict) else None
    if isinstance(usage, dict) and usage.get("total_tokens"):
        used = int(usage["total_tokens"])
        if used > 0:
            for guard, reserved in reservations:
                guard.reconcile_usage(reserved_tokens=reserved, actual_tokens=used)
