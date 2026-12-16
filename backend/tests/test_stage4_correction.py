"""Regression tests for Stage 4 targeted corrections."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from app.agents.providers.rate_limit import CanaryBudgetGuard
from app.core.config import get_settings
from app.features.auth.account_deletion import delete_user_owned_records, purge_user_storage
from app.features.auth.service import CurrentUser
from app.features.job_agent import rank_jobs_with_agent
from app.features.job_listing import eligibility


@pytest.mark.anyio
async def test_job_matching_parses_groq_score_without_keyerror_and_extracts_min_years() -> None:
    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_stage4_corr_test",
            "ai_job_matching_enabled": True,
        }
    )
    job = {
        "id": "job-5y",
        "title": "Application Developer",
        "company": "Accenture",
        "location": "Bangalore, Karnataka",
        "work_mode": None,
        "requirements": ["Python"],
        "description": "Must have skills: Python. Minimum 5 year(s) of experience is required.",
    }
    elig = eligibility(job)
    assert elig["mandatory_min_years"] == 5.0
    assert elig["status"] == "insufficient_information"

    mock_batch = {
        "evaluations": [
            {
                "job_id": "job-5y",
                "score": 78,
                "verdict": "possible_fit",
                "strengths": ["Python skill present"],
                "gaps": ["5 years experience unverified"],
                "rationale": "Python matches; experience duration requires confirmation.",
            }
        ]
    }
    with patch(
        "app.features.job_agent.generate_structured_with_failover",
        new=AsyncMock(return_value=(mock_batch, "groq")),
    ):
        out, provider = await rank_jobs_with_agent(
            settings,
            candidate={"profile": {}, "preferences": {}, "skills": ["Python"], "confirmed_evidence": "Python"},
            jobs=[job],
        )
    assert provider == "groq"
    ev = out["evaluations"][0]
    assert ev["score"] == 78
    assert ev["deterministic_match_score"] == 80
    assert ev["eligibility_status"] == "unknown"


def test_canary_budget_guard_accumulates_llm_tts_stt_and_youtube_costs(tmp_path: Path) -> None:
    guard = CanaryBudgetGuard("s4-combined", state_path=tmp_path / "combined.json")
    reserved = guard.reserve_before_request(max_requests=5, max_tokens=20_000, estimated_tokens=2000, max_usd=0.02)
    state = guard.reconcile_usage(reserved_tokens=reserved, actual_tokens=1971)
    assert state["estimated_usd"] == pytest.approx(0.000986, abs=1e-6)

    guard.reserve_stage4_metric(
        metric="tts_characters",
        amount=71,
        max_amount=600,
        estimated_usd_delta=(71 / 1_000_000.0) * 22.0,
        max_usd=0.02,
    )
    guard.reserve_stage4_metric(
        metric="stt_seconds",
        amount=10,
        max_amount=30,
        estimated_usd_delta=(10 / 3600.0) * 0.04,
        max_usd=0.02,
    )
    guard.reserve_stage4_metric(metric="youtube_quota_units", amount=100, max_amount=200)
    snap = guard.snapshot()
    assert snap["requests"] == 1
    assert snap["tokens"] == 1971
    assert snap["tts_characters"] == 71
    assert snap["stt_seconds"] == 10
    assert snap["youtube_quota_units"] == 100
    assert snap["estimated_usd"] > 0.0025


def test_comprehensive_account_deletion_order_and_absent_storage_tolerance() -> None:
    deleted_order: list[str] = []

    class _Resp:
        def __init__(self, data: list[dict[str, Any]]):
            self.data = data

    class _Tbl:
        def __init__(self, name: str):
            self.name = name
            self._op = "select"

        def select(self, *_a: Any, **_k: Any) -> "_Tbl":
            self._op = "select"
            return self

        def delete(self) -> "_Tbl":
            self._op = "delete"
            return self

        def eq(self, *_a: Any, **_k: Any) -> "_Tbl":
            return self

        def limit(self, *_a: Any, **_k: Any) -> "_Tbl":
            return self

        def execute(self) -> _Resp:
            if self._op == "delete":
                deleted_order.append(self.name)
            return _Resp([])

    class _Bucket:
        def list(self, *_a: Any, **_k: Any) -> list[dict[str, Any]]:
            return []

        def remove(self, _paths: list[str]) -> None:
            raise RuntimeError("Object not found")

    class _Storage:
        def from_(self, _b: str) -> _Bucket:
            return _Bucket()

    class _Client:
        storage = _Storage()

        def table(self, name: str) -> _Tbl:
            return _Tbl(name)

    user = CurrentUser(id=str(uuid.uuid4()), email="full@example.invalid", access_token="tok")
    settings = get_settings()
    # Absent storage path does not fail account deletion when bucket is already clean
    purge_user_storage(_Client(), settings, user, {"candidate-documents": ["missing/a.docx"], "candidate-avatars": []})
    delete_user_owned_records(_Client(), user)
    assert deleted_order.index("learning_paths") < deleted_order.index("ats_analyses")
    assert deleted_order.index("job_recommendations") < deleted_order.index("resume_versions") < deleted_order.index("resumes")


def test_offline_synthetic_stt_wav_fixture_exists() -> None:
    wav = Path(__file__).resolve().parent / "fixtures/audio/synthetic_stt_sample.wav"
    data = wav.read_bytes()
    assert len(data) > 50_000
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
