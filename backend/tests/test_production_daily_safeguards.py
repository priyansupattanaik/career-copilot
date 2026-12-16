"""Tests for global DailyUsageGuard coverage across LLM, TTS, STT, YouTube, and USD."""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from unittest.mock import patch

import pytest

from app.agents.providers.rate_limit import DailyUsageGuard
from app.core.config import get_settings
from app.core.errors import ApiError
from app.features.learning.youtube_api import search_youtube_videos


def test_daily_guard_enforces_all_stage4_ceilings_and_combined_usd(tmp_path: Path) -> None:
    guard = DailyUsageGuard(state_path=tmp_path / "daily.json")

    # Reserve 10,000 TTS chars ($0.22)
    guard.reserve_stage4_metric(
        metric="tts_characters",
        amount=10_000,
        max_amount=10_000,
        estimated_usd_delta=0.22,
        max_usd=1.00,
    )
    with pytest.raises(ApiError) as exc_tts:
        guard.reserve_stage4_metric(
            metric="tts_characters",
            amount=1,
            max_amount=10_000,
            estimated_usd_delta=0.000022,
            max_usd=1.00,
        )
    assert exc_tts.value.code == "ai_daily_tts_chars_limit" or exc_tts.value.code == "ai_daily_tts_characters_limit"

    # Reserve 1,800 STT seconds ($0.02)
    guard.reserve_stage4_metric(
        metric="stt_seconds",
        amount=1_800,
        max_amount=1_800,
        estimated_usd_delta=0.02,
        max_usd=1.00,
    )
    with pytest.raises(ApiError) as exc_stt:
        guard.reserve_stage4_metric(
            metric="stt_seconds",
            amount=10,
            max_amount=1_800,
            estimated_usd_delta=0.00011,
            max_usd=1.00,
        )
    assert exc_stt.value.code == "ai_daily_stt_seconds_limit"

    # Reserve 2,000 YouTube quota units ($0.00)
    guard.reserve_stage4_metric(
        metric="youtube_quota_units",
        amount=2_000,
        max_amount=2_000,
        estimated_usd_delta=0.0,
        max_usd=1.00,
    )
    with pytest.raises(ApiError) as exc_yt:
        guard.reserve_stage4_metric(
            metric="youtube_quota_units",
            amount=100,
            max_amount=2_000,
            estimated_usd_delta=0.0,
            max_usd=1.00,
        )
    assert exc_yt.value.code == "ai_daily_youtube_quota_units_limit"

    # Combined USD ceiling ($1.00): 0.24 already spent, reserving 1,300,000 tokens ($0.78) exceeds $1.00
    with pytest.raises(ApiError) as exc_usd:
        guard.reserve_before_request(
            max_requests=500,
            max_tokens=1_500_000,
            estimated_tokens=1_300_000,
            max_usd=1.00,
        )
    assert exc_usd.value.code == "ai_daily_usd_limit"


def test_daily_guard_per_user_limits_and_thread_safety(tmp_path: Path) -> None:
    guard = DailyUsageGuard(state_path=tmp_path / "daily_conc.json")
    errors: list[str] = []

    def worker() -> None:
        try:
            guard.reserve_before_request(
                max_requests=500,
                max_tokens=1_500_000,
                estimated_tokens=100,
                max_usd=1.00,
                user_id="user-1",
                per_user_max_requests=5,
            )
        except ApiError as exc:
            errors.append(exc.code)

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    snap = guard.snapshot()
    assert snap["requests"] == 5
    assert len(errors) == 3
    assert all(c == "ai_user_daily_request_limit" for c in errors)


def test_daily_guard_fails_closed_when_remote_unavailable(tmp_path: Path) -> None:
    guard = DailyUsageGuard(state_path=tmp_path / "daily_fail.json")
    guard.configure_remote(supabase_url="https://example.supabase.co", supabase_key="key", storage_bucket="bkt")
    with patch.object(guard, "_load_remote", side_effect=ApiError(503, "ai_usage_accounting_unavailable", "down")):
        with pytest.raises(ApiError) as exc:
            guard.reserve_stage4_metric(metric="tts_characters", amount=10, max_amount=10_000, max_usd=1.0)
        assert exc.value.status_code == 503


def test_youtube_graceful_fallback_when_daily_limit_hit(tmp_path: Path) -> None:
    guard = DailyUsageGuard(state_path=tmp_path / "daily_yt.json")
    guard.reserve_stage4_metric(metric="youtube_quota_units", amount=2_000, max_amount=2_000, max_usd=1.0)
    settings = get_settings().model_copy(update={"youtube_api_key": "fake-yt", "ai_daily_youtube_quota_limit": 2_000})
    with patch("app.agents.providers.rate_limit.get_daily_usage_guard", return_value=guard):
        res = asyncio.run(search_youtube_videos(settings, query="docker tutorial", gap="docker"))
    assert res == []
