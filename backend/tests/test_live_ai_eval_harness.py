from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from scripts.release.live_ai_eval_harness import (
    MAX_TOTAL_TOKENS,
    BudgetedAccountingTransport,
    BudgetExceededError,
    EvaluationBudgetTracker,
    _autofill_input,
    compute_worst_case_plan,
    run_live_evaluation,
    run_self_test,
    sanitize_log_text,
    validate_synthetic_dataset,
)

from app.core.config import Settings


def test_harness_self_test_and_worst_case_plan() -> None:
    res = run_self_test()
    assert res["self_test_passed"] is True
    assert res["live_requests_executed"] == 0
    plan = compute_worst_case_plan()
    assert plan["max_total_tokens_cap"] <= MAX_TOTAL_TOKENS
    assert plan["worst_case_cost_groq_gpt_oss_120b_usd"] < plan["worst_case_cost_hard_cap_usd"]


def test_pre_request_reservation_and_missing_usage_fail_closed() -> None:
    tracker = EvaluationBudgetTracker(max_total_tokens=2000, max_usd_spend=0.05)
    with pytest.raises(BudgetExceededError):
        tracker.reserve_before_request(
            feature="ats_evidence_and_brief",
            model="openai/gpt-oss-120b",
            est_input_tokens=1500,
            max_output_tokens=1000,
        )

    tracker_usage = EvaluationBudgetTracker()
    res = tracker_usage.reserve_before_request(
        feature="ats_evidence_and_brief",
        model="openai/gpt-oss-120b",
        est_input_tokens=500,
        max_output_tokens=500,
    )
    with pytest.raises(BudgetExceededError):
        tracker_usage.reconcile_after_response(
            res,
            provider="groq",
            status_code=200,
            latency_ms=100.0,
            actual_input_tokens=None,
            actual_output_tokens=None,
            usage_reported=False,
        )


@pytest.mark.anyio
async def test_disposable_provider_simulation_and_faults(tmp_path: Path) -> None:
    dataset = {
        "version": "sim-v1",
        "synthetic_only": True,
        "candidate_data_included": False,
        "suites": {
            "ats_evidence_and_brief": [
                {
                    "case_id": "SIM-ATS-01",
                    "calibration": True,
                    "resume_text": "Senior Backend Engineer with Python, FastAPI, PostgreSQL, and Docker.",
                    "jd_text": "Senior Backend Engineer\nRequired: Python, FastAPI, PostgreSQL, Docker, REST API.\nPreferred: Redis, Kubernetes, Terraform.",
                    "missing_keywords": ["Redis"],
                    "forbidden_claims": ["Redis"],
                }
            ]
        },
    }
    ds_path = tmp_path / "sim_cases.json"
    ds_path.write_text(json.dumps(dataset), encoding="utf-8")

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "overall_inference": "Consider adding Redis experience if you have it.",
                                    "priority_gaps": ["Redis"],
                                    "action_items": ["Highlight existing Python APIs."],
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 310, "completion_tokens": 55},
            },
        )

    settings = Settings(
        app_env="development",
        groq_api_key="gsk_simulated_key_12345678",
        groq_base_url="https://api.groq.com/openai/v1",
        groq_model="openai/gpt-oss-120b",
        nvidia_api_key="",
    )
    summary = await run_live_evaluation(
        dataset_path=ds_path,
        out_dir=tmp_path / "out",
        settings=settings,
        transport_inner=httpx.MockTransport(handler),
    )
    assert summary["results_by_suite"]["ats_evidence_and_brief"][0].get("error") is None
    assert summary["totals"]["requests_made"] == 1
    assert summary["totals"]["input_tokens"] == 310
    assert summary["totals"]["output_tokens"] == 55
    assert summary["provider_comparison"]["groq"]["structured_output_success_rate"] == 1.0


@pytest.mark.anyio
async def test_fault_simulation_429_and_malformed_json() -> None:
    tracker = EvaluationBudgetTracker(max_429_responses=0)

    async def handler_429(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "rate limit"}})

    transport = BudgetedAccountingTransport(
        tracker=tracker,
        suite="ats_evidence_and_brief",
        provider="groq",
        inner=httpx.MockTransport(handler_429),
    )
    async with httpx.AsyncClient(transport=transport) as client:
        with pytest.raises(BudgetExceededError):
            await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                json={"model": "openai/gpt-oss-120b", "max_tokens": 200, "messages": []},
            )


def test_log_sanitization_and_synthetic_dataset_guard() -> None:
    redacted = sanitize_log_text("nvapi-1234567890abcdef gsk_abcdef123456 AIzaSy1234567890")
    assert "nvapi-" not in redacted
    assert "gsk_" not in redacted
    assert "AIza" not in redacted
    with pytest.raises(ValueError):
        validate_synthetic_dataset({"synthetic_only": False, "splits": {}})


def test_autofill_input_uses_unique_matching_resume_boundaries() -> None:
    prompt, payload = _autofill_input("Example")
    opening, content, closing = payload["resume_text"].splitlines()
    assert "is_current must be false" in prompt
    assert content == "Example"
    assert opening.startswith("<resume_") and opening in prompt
    assert closing == opening.replace("<", "</")
    assert _autofill_input("Example")[0] != prompt
