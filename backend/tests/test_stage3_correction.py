"""Regression tests for Stage 3 targeted corrections."""

from __future__ import annotations

import sys
import uuid
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.core.config import get_settings
from app.core.errors import ApiError
from app.features.auth.account_deletion import _owned_tables, delete_user_owned_records
from app.features.auth.service import CurrentUser
from app.features.interview.agent.evaluator import generate_interview_session_report
from app.features.interview.agent.safeguards import gate_numerical_scores
from app.features.learning.agents.crew.tools import (
    tool_extract_ats_gaps,
    tool_validate_and_materialize,
)
from app.features.learning.prerequisite_graph import validate_and_order_topic_graph

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT / "scripts/release") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts/release"))

from canary_budget import CanaryBudgetController, CanaryBudgetExceeded  # noqa: E402


@pytest.mark.anyio
async def test_nested_interview_scores_stripped_on_multi_question_report() -> None:
    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_stage3_corr_test",
            "ai_interview_enabled": True,
            "interview_assessment_enabled": False,
        }
    )
    turns = [
        {
            "question_id": "q1",
            "position": 1,
            "question": "Explain REST idempotency.",
            "answer": "I used Redis idempotency keys for payment POST requests.",
            "evaluation": {
                "verdict": "solid",
                "score": None,
                "interviewer_feedback": "Clear explanation.",
                "strengths": ["Clear example"],
                "improvements": ["Mention TTL"],
                "filler_analysis": {"total_count": 1, "word_count": 9},
                "speaking_delivery": {"words_per_minute": 110.0, "duration_seconds": 5},
            },
        },
        {
            "question_id": "q2",
            "position": 2,
            "question": "How do you handle DB connection pooling?",
            "answer": "We configured PgBouncer transaction pooling.",
            "evaluation": {
                "verdict": "solid",
                "score": None,
                "interviewer_feedback": "Good pooling strategy.",
                "strengths": ["Accurate"],
                "improvements": ["Add sizing formula"],
                "filler_analysis": {"total_count": 0, "word_count": 5},
                "speaking_delivery": {"words_per_minute": 95.0, "duration_seconds": 3},
            },
        },
    ]
    mock_report = {
        "overall_summary": "Solid backend fundamentals across both answers.",
        "overall_score": 82,
        "communication_score": 85,
        "structure_score": 80,
        "content_score": 84,
        "strengths": ["Clear examples"],
        "improvements": ["Add sizing details"],
        "practice_plan": ["Review PgBouncer sizing"],
        "filler_summary": "Minimal fillers (1 total).",
    }
    with patch(
        "app.features.interview.agent.evaluator.generate_structured_with_failover",
        new=AsyncMock(return_value=(mock_report, "groq")),
    ):
        rep = await generate_interview_session_report(
            settings,
            turns=turns,
            target_role="Backend Engineer",
            mode="technical",
        )
    assert rep["numerical_scores_enabled"] is False
    assert rep["overall_score"] is None
    assert rep["communication_score"] is None
    assert rep["structure_score"] is None
    assert rep["content_score"] is None
    assert len(rep["score_series"]) == 2
    assert all(entry["score"] is None for entry in rep["score_series"])
    assert rep["practice_readiness"]["composite_score"] is None
    assert all(v is None for v in rep["practice_readiness"]["dimension_scores"].values())
    assert rep["question_reviews"][0]["answer"] == "I used Redis idempotency keys for payment POST requests."
    assert rep["question_reviews"][1]["answer"] == "We configured PgBouncer transaction pooling."
    assert rep["speaking_summary"]["total_words"] == 14
    assert rep["speaking_summary"]["total_fillers"] == 1


def test_gate_numerical_scores_strips_historical_nested_scores() -> None:
    legacy = {
        "overall_score": 70,
        "score_series": [{"position": 1, "score": 0, "label": "Q1"}],
        "practice_readiness": {
            "composite_score": 19,
            "dimension_scores": {"content": 25, "structure": 30, "communication": 42},
        },
        "question_reviews": [{"question_id": "q1", "score": 55, "answer": "My answer"}],
    }
    gated = gate_numerical_scores(legacy, False)
    assert gated["overall_score"] is None
    assert gated["score_series"][0]["score"] is None
    assert gated["practice_readiness"]["composite_score"] is None
    assert gated["practice_readiness"]["dimension_scores"] == {
        "content": None,
        "structure": None,
        "communication": None,
    }
    assert gated["question_reviews"][0]["score"] is None
    assert gated["question_reviews"][0]["answer"] == "My answer"


@pytest.mark.anyio
async def test_learning_prerequisite_dag_orders_docker_before_kubernetes_and_omits_demonstrated() -> None:
    settings = get_settings().model_copy(update={"youtube_api_key": ""})
    evidence = [
        {"requirement_text": "REST APIs", "match_status": "strong_match", "requirement_type": "required"},
        {"requirement_text": "Kubernetes", "match_status": "not_found", "requirement_type": "required"},
        {"requirement_text": "Docker", "match_status": "not_found", "requirement_type": "required"},
    ]
    gaps = tool_extract_ats_gaps({"evidence_rows": evidence, "source_analysis_id": "a1", "role_title": "Platform"})
    assert "REST APIs" in gaps["demonstrated_skills"]
    assert set(gaps["allowed_gaps"]) == {"Kubernetes", "Docker"}

    # Even if LLM labels Kubernetes foundational and Docker advanced, DAG places Docker first
    context = {
        **gaps,
        "planner_provider": "groq",
        "plan": {
            "recommendations": [
                {
                    "skill_gap": "Kubernetes",
                    "title": "Kubernetes Basics",
                    "objective": "Learn Kubernetes deployments and pods.",
                    "youtube_search_query": "Kubernetes tutorial",
                    "article_search_query": "Kubernetes docs",
                    "estimated_minutes": 45,
                    "difficulty": "foundational",
                },
                {
                    "skill_gap": "Docker",
                    "title": "Docker Containers",
                    "objective": "Learn Docker images and containers.",
                    "youtube_search_query": "Docker tutorial",
                    "article_search_query": "Docker docs",
                    "estimated_minutes": 60,
                    "difficulty": "advanced",
                },
            ]
        },
    }
    res = await tool_validate_and_materialize(settings, context)
    items = res["items"]
    assert [it["metadata"]["requirement"] for it in items] == ["Docker", "Kubernetes"]
    assert items[1]["metadata"]["prerequisites"] == ["Docker"]
    # Demonstrated REST APIs is omitted from Docker's unlearned prerequisites
    assert items[0]["metadata"]["prerequisites"] == []
    assert all(it["metadata"]["resource_verification"] == "search_link_only" for it in items)

    # Cycle detection still enforced
    with pytest.raises(ApiError) as error:
        validate_and_order_topic_graph({"docker": ["kubernetes"], "kubernetes": ["docker"]})
    assert error.value.code == "curriculum_cycle_detected"


def test_account_deletion_deletes_learning_children_before_parents() -> None:
    ordered = [tbl for tbl, _ in _owned_tables()]
    assert ordered.index("learning_resources") < ordered.index("learning_items") < ordered.index("learning_paths")
    assert ordered.index("resume_suggestions") < ordered.index("resume_improvement_runs")
    assert ordered.index("interview_reports") < ordered.index("interview_sessions")

    deleted_order: list[str] = []

    class _Resp:
        def __init__(self, data: list[dict[str, Any]]):
            self.data = data

    class _Tbl:
        def __init__(self, name: str):
            self.name = name
            self._op = "select"

        def select(self, *_a: Any, **_k: Any) -> _Tbl:
            self._op = "select"
            return self

        def delete(self) -> _Tbl:
            self._op = "delete"
            return self

        def eq(self, *_a: Any, **_k: Any) -> _Tbl:
            return self

        def limit(self, *_a: Any, **_k: Any) -> _Tbl:
            return self

        def execute(self) -> _Resp:
            if self._op == "delete":
                deleted_order.append(self.name)
            return _Resp([])

    class _Client:
        def table(self, name: str) -> _Tbl:
            return _Tbl(name)

    user = CurrentUser(id=str(uuid.uuid4()), email="erase@example.invalid", access_token="tok")
    delete_user_owned_records(_Client(), user)
    assert deleted_order.index("learning_resources") < deleted_order.index("learning_items") < deleted_order.index("learning_paths")
    assert deleted_order.index("learning_paths") < deleted_order.index("ats_analyses") < deleted_order.index("ats_evidence")


def test_canary_budget_controller_enforces_ceilings_across_relaunches(tmp_path: Path) -> None:
    ledger = tmp_path / "budget.json"
    c1 = CanaryBudgetController(ledger_path=ledger, epoch="s3-corr", max_requests=2, max_tokens=5000, max_usd=0.003)
    c1.reserve("indirect_ats", estimated_requests=1, estimated_tokens=1200)
    c1.reconcile("indirect_ats", actual_requests=1, actual_tokens=1100)

    # Relaunched controller with same epoch does NOT reset used budget
    c2 = CanaryBudgetController(ledger_path=ledger, epoch="s3-corr", max_requests=2, max_tokens=5000, max_usd=0.003)
    c2.reserve("learning_generate", estimated_requests=1, estimated_tokens=2000)
    c2.reconcile("learning_generate", actual_requests=1, actual_tokens=1900)

    with pytest.raises(CanaryBudgetExceeded):
        c2.reserve("extra_call", estimated_requests=1, estimated_tokens=500)


@pytest.mark.anyio
async def test_server_side_groq_transport_enforces_canary_budget_and_terraform_independent(tmp_path: Path) -> None:
    from app.agents.providers.groq_client import GroqClient
    from app.agents.providers.rate_limit import CanaryBudgetGuard, DailyUsageGuard
    from app.features.learning.taxonomy import SKILLS

    assert SKILLS["terraform"].foundations == ()
    assert SKILLS["kubernetes"].foundations == ("docker",)

    settings = get_settings().model_copy(
        update={
            "llm_provider": "groq",
            "groq_api_key": "gsk_canary_transport_test",
            "groq_base_url": "https://api.groq.com/openai/v1",
            "groq_model": "openai/gpt-oss-120b",
            "ai_canary_budget_enabled": True,
            "ai_canary_epoch": "test-epoch-1",
            "ai_canary_max_requests": 1,
            "ai_canary_max_tokens": 5000,
            "ai_canary_max_usd": 0.015,
            "supabase_url": "",
            "supabase_secret_key": "",
            "supabase_service_role_key": "",
        }
    )

    async def ok_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}], "usage": {"total_tokens": 120}})

    daily_guard = DailyUsageGuard(state_path=tmp_path / "daily.json")
    canary_guard = CanaryBudgetGuard("test-epoch-1", state_path=tmp_path / "canary.json")
    canary_guard.configure_remote(
        supabase_url="https://example.supabase.co",
        supabase_key="key",
        storage_bucket="career-copilot-files",
    )
    assert canary_guard._remote_object_url("2026-12-16") == (
        "https://example.supabase.co/storage/v1/object/career-copilot-files/_system/ai_canary_budget_test-epoch-1.json"
    )
    canary_guard.configure_remote(supabase_url="", supabase_key="", storage_bucket="")
    with (
        patch("app.agents.providers.rate_limit.get_daily_usage_guard", return_value=daily_guard),
        patch("app.agents.providers.rate_limit.get_canary_budget_guard", return_value=canary_guard),
    ):
        client = GroqClient(settings, transport=httpx.MockTransport(ok_handler))
        await client._request({"messages": [{"role": "user", "content": "hi"}], "max_tokens": 64})

        with pytest.raises(ApiError) as exc:
            await client._request({"messages": [{"role": "user", "content": "hi2"}], "max_tokens": 64})
        assert exc.value.code == "ai_canary_request_limit"
