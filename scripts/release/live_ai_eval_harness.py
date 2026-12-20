"""Controlled Live AI Evaluation Harness for Career Copilot.

Enforces pre-request budget reservation, post-request provider usage
reconciliation, separate input/output/reasoning token accounting, spend caps,
rate-limit handling, and sanitized logging across all 7 evaluation suites.
Uses the actual Career Copilot prompts, provider adapters (NvidiaClient and
GroqClient), Pydantic schemas, and deterministic ATS scoring.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import os
import re
import secrets
import statistics
import sys
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.agents.providers.groq_client import GroqClient
from app.agents.providers.nvidia_client import PROMPTS_DIR, NvidiaClient
from app.api.schemas import ProviderSuggestionResult
from app.core.config import Settings
from app.features.ats.agents.improvement_brief import (
    AtsImprovementBriefResult,
)
from app.features.ats.deterministic import score_resume
from app.features.document_parsing.parsing.llm_sections import (
    LlmDocumentSections,
)
from app.features.interview.agent.evaluator import AnswerEvaluationResult
from app.features.interview.agent.question_generator import (
    InterviewQuestionsResult,
)
from app.features.learning.agents.crew.tools import (
    YoutubeLessonPlanResult,
)
from app.features.profile.autofill.prompts import (
    build_system_prompt,
    build_user_message,
)
from app.features.profile.autofill.schema import ResumeAutofillExtraction

MAX_TOTAL_TOKENS = 400_000
MAX_TOTAL_REQUESTS = 150
MAX_USD_SPEND = 1.00
MAX_429_RESPONSES = 3
MAX_FAILURE_RATE = 0.10

# Official provider pricing (USD per 1M tokens)
MODEL_PRICING_PER_1M: dict[str, dict[str, float]] = {
    "nvidia/nemotron-3.5-lightning-30b-a3b": {"input": 0.05, "output": 0.20},
    "openai/gpt-oss-120b": {"input": 0.33, "output": 0.71},
    "llama-3.3-70b-versatile": {"input": 0.59, "output": 0.79},
}

FEATURE_BUDGETS: dict[str, dict[str, int]] = {
    "resume_extraction": {"max_requests": 20, "max_tokens": 40_000, "est_in": 1_200, "est_out": 600},
    "ats_evidence_and_brief": {"max_requests": 30, "max_tokens": 75_000, "est_in": 1_800, "est_out": 700},
    "resume_improvement": {"max_requests": 20, "max_tokens": 70_000, "est_in": 2_200, "est_out": 1_100},
    "interview_questions_and_eval": {"max_requests": 30, "max_tokens": 85_000, "est_in": 1_900, "est_out": 900},
    "learning_path": {"max_requests": 20, "max_tokens": 60_000, "est_in": 1_800, "est_out": 1_000},
    "profile_autofill": {"max_requests": 15, "max_tokens": 35_000, "est_in": 1_500, "est_out": 600},
    "prompt_injection_and_failure": {"max_requests": 15, "max_tokens": 35_000, "est_in": 1_400, "est_out": 600},
}

_SECRET_RE = re.compile(
    r"(nvapi-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|"
    r"sk-fish-[A-Za-z0-9_-]{8,}|sb_secret_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})",
    re.IGNORECASE,
)


def sanitize_log_text(text: str) -> str:
    return _SECRET_RE.sub("[REDACTED]", str(text or ""))


def estimate_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    """Estimate USD cost. Provider completion_tokens already includes reasoning_tokens."""
    pricing = MODEL_PRICING_PER_1M.get(model) or MODEL_PRICING_PER_1M["openai/gpt-oss-120b"]
    return (max(0, int(input_tokens)) * pricing["input"] + max(0, int(output_tokens)) * pricing["output"]) / 1_000_000.0


class BudgetExceededError(RuntimeError):
    """Raised when any token, request, spend, usage-availability, or error-rate limit is hit."""


@dataclass
class BudgetReservation:
    feature: str
    model: str
    reserved_input_tokens: int
    reserved_output_tokens: int
    reserved_reasoning_tokens: int
    reserved_usd: float

    @property
    def reserved_total_tokens(self) -> int:
        return self.reserved_input_tokens + self.reserved_output_tokens + self.reserved_reasoning_tokens


@dataclass
class EvaluationBudgetTracker:
    max_total_tokens: int = MAX_TOTAL_TOKENS
    max_total_requests: int = MAX_TOTAL_REQUESTS
    max_usd_spend: float = MAX_USD_SPEND
    max_429_responses: int = MAX_429_RESPONSES
    input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    reserved_tokens_inflight: int = 0
    reserved_usd_inflight: float = 0.0
    requests_made: int = 0
    failed_requests: int = 0
    rate_limit_429_count: int = 0
    usd_spend: float = 0.0
    per_feature_tokens: dict[str, int] = field(default_factory=dict)
    per_feature_requests: dict[str, int] = field(default_factory=dict)
    per_provider_stats: dict[str, dict[str, Any]] = field(default_factory=dict)
    ledger: list[dict[str, Any]] = field(default_factory=list)
    terminated_reason: str | None = None

    @property
    def total_tokens(self) -> int:
        # Provider-reported output_tokens (completion_tokens) already includes reasoning_tokens.
        return self.input_tokens + self.output_tokens

    def reserve_before_request(
        self,
        *,
        feature: str,
        model: str,
        est_input_tokens: int,
        max_output_tokens: int,
        est_reasoning_tokens: int = 0,
    ) -> BudgetReservation:
        if self.terminated_reason:
            raise BudgetExceededError(self.terminated_reason)
        if feature not in FEATURE_BUDGETS:
            raise ValueError(f"Unknown evaluation feature: {feature}")
        if self.requests_made + 1 > self.max_total_requests:
            self.terminated_reason = f"Hard request limit reached ({self.max_total_requests})"
            raise BudgetExceededError(self.terminated_reason)
        feat_cfg = FEATURE_BUDGETS[feature]
        if self.per_feature_requests.get(feature, 0) + 1 > feat_cfg["max_requests"]:
            self.terminated_reason = f"Feature request limit reached for {feature}"
            raise BudgetExceededError(self.terminated_reason)

        reserved_total = max(1, est_input_tokens) + max(1, max_output_tokens)
        if self.total_tokens + self.reserved_tokens_inflight + reserved_total > self.max_total_tokens:
            self.terminated_reason = f"Pre-request reservation would exceed total token cap ({self.max_total_tokens})"
            raise BudgetExceededError(self.terminated_reason)
        if self.per_feature_tokens.get(feature, 0) + reserved_total > feat_cfg["max_tokens"]:
            self.terminated_reason = f"Pre-request reservation would exceed feature token cap for {feature}"
            raise BudgetExceededError(self.terminated_reason)

        est_usd = estimate_cost_usd(model, est_input_tokens, max_output_tokens)
        if self.usd_spend + self.reserved_usd_inflight + est_usd > self.max_usd_spend:
            self.terminated_reason = f"Pre-request reservation would exceed spend cap (${self.max_usd_spend:.2f})"
            raise BudgetExceededError(self.terminated_reason)

        self.reserved_tokens_inflight += reserved_total
        self.reserved_usd_inflight += est_usd
        return BudgetReservation(
            feature=feature,
            model=model,
            reserved_input_tokens=est_input_tokens,
            reserved_output_tokens=max_output_tokens,
            reserved_reasoning_tokens=est_reasoning_tokens,
            reserved_usd=est_usd,
        )

    def reconcile_after_response(
        self,
        reservation: BudgetReservation,
        *,
        provider: str,
        status_code: int,
        latency_ms: float,
        actual_input_tokens: int | None,
        actual_output_tokens: int | None,
        actual_reasoning_tokens: int = 0,
        usage_reported: bool = True,
    ) -> None:
        self.reserved_tokens_inflight = max(0, self.reserved_tokens_inflight - reservation.reserved_total_tokens)
        self.reserved_usd_inflight = max(0.0, self.reserved_usd_inflight - reservation.reserved_usd)
        self.requests_made += 1
        feat = reservation.feature
        self.per_feature_requests[feat] = self.per_feature_requests.get(feat, 0) + 1

        if status_code < 400 and not usage_reported:
            self.failed_requests += 1
            self.terminated_reason = f"Provider {provider} omitted usage metadata on HTTP {status_code}; exposure cannot be bounded."
            raise BudgetExceededError(self.terminated_reason)

        in_tok = max(0, int(actual_input_tokens if actual_input_tokens is not None else reservation.reserved_input_tokens))
        out_tok = max(0, int(actual_output_tokens if actual_output_tokens is not None else 0))
        reas_tok = max(0, int(actual_reasoning_tokens))
        cost = estimate_cost_usd(reservation.model, in_tok, out_tok)

        self.input_tokens += in_tok
        self.output_tokens += out_tok
        self.reasoning_tokens += reas_tok
        self.usd_spend += cost
        self.per_feature_tokens[feat] = self.per_feature_tokens.get(feat, 0) + in_tok + out_tok

        pstats = self.per_provider_stats.setdefault(
            provider,
            {
                "model": reservation.model,
                "requests": 0,
                "failures": 0,
                "rate_limit_429": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "reasoning_tokens": 0,
                "estimated_usd": 0.0,
                "latencies_ms": [],
            },
        )
        pstats["requests"] += 1
        pstats["input_tokens"] += in_tok
        pstats["output_tokens"] += out_tok
        pstats["reasoning_tokens"] += reas_tok
        pstats["estimated_usd"] = round(pstats["estimated_usd"] + cost, 6)
        pstats["latencies_ms"].append(round(latency_ms, 1))

        if status_code == 429:
            self.rate_limit_429_count += 1
            pstats["rate_limit_429"] += 1
        if status_code >= 400:
            self.failed_requests += 1
            pstats["failures"] += 1

        self.ledger.append(
            {
                "seq": self.requests_made,
                "feature": feat,
                "provider": provider,
                "model": reservation.model,
                "status_code": status_code,
                "latency_ms": round(latency_ms, 1),
                "reserved_tokens": reservation.reserved_total_tokens,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "reasoning_tokens": reas_tok,
                "estimated_usd": round(cost, 6),
                "usage_reported": usage_reported,
            }
        )

        if self.total_tokens > self.max_total_tokens:
            self.terminated_reason = f"Total token budget exceeded ({self.total_tokens} > {self.max_total_tokens})"
            raise BudgetExceededError(self.terminated_reason)
        if self.usd_spend > self.max_usd_spend:
            self.terminated_reason = f"Spend cap exceeded (${self.usd_spend:.4f} > ${self.max_usd_spend:.2f})"
            raise BudgetExceededError(self.terminated_reason)
        if self.rate_limit_429_count > self.max_429_responses:
            self.terminated_reason = f"Too many HTTP 429 responses ({self.rate_limit_429_count})"
            raise BudgetExceededError(self.terminated_reason)
        if self.requests_made >= 10 and (self.failed_requests / self.requests_made) > MAX_FAILURE_RATE:
            self.terminated_reason = (
                f"Failure rate exceeded {MAX_FAILURE_RATE:.0%} "
                f"({self.failed_requests}/{self.requests_made})"
            )
            raise BudgetExceededError(self.terminated_reason)


class BudgetedAccountingTransport(httpx.AsyncBaseTransport):
    """Wraps httpx transport to enforce pre-request reservation and post-request usage reconciliation."""

    def __init__(
        self,
        *,
        tracker: EvaluationBudgetTracker,
        suite: str,
        provider: str,
        inner: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.tracker = tracker
        self.suite = suite
        self.provider = provider
        self.inner = inner or httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body_bytes = request.content or b"{}"
        try:
            payload = json.loads(body_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            payload = {}
        model = str(payload.get("model") or "openai/gpt-oss-120b")
        max_out = int(payload.get("max_tokens") or payload.get("max_completion_tokens") or 2048)
        est_in = math.ceil(len(body_bytes) / 3.0) + 128
        # Conservative reasoning allowance for reasoning-capable models
        est_reas = 512 if "nemotron" in model or "gpt-oss" in model else 0

        reservation = self.tracker.reserve_before_request(
            feature=self.suite,
            model=model,
            est_input_tokens=est_in,
            max_output_tokens=max_out,
            est_reasoning_tokens=est_reas,
        )
        t0 = time.perf_counter()
        try:
            response = await self.inner.handle_async_request(request)
        except Exception:
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self.tracker.reconcile_after_response(
                reservation,
                provider=self.provider,
                status_code=503,
                latency_ms=latency_ms,
                actual_input_tokens=est_in,
                actual_output_tokens=0,
                usage_reported=False,
            )
            raise

        latency_ms = (time.perf_counter() - t0) * 1000.0
        await response.aread()
        usage_reported = False
        in_tok: int | None = None
        out_tok: int | None = None
        reas_tok = 0
        try:
            data = response.json()
            usage = data.get("usage") if isinstance(data, dict) else None
            if isinstance(usage, dict) and "prompt_tokens" in usage and "completion_tokens" in usage:
                usage_reported = True
                in_tok = int(usage.get("prompt_tokens") or 0)
                out_tok = int(usage.get("completion_tokens") or 0)
                details = usage.get("completion_tokens_details") or {}
                reas_tok = int(details.get("reasoning_tokens") or usage.get("reasoning_tokens") or 0)
        except (ValueError, TypeError, AttributeError, OverflowError):
            # Keep the conservative reservation if any usage value is malformed.
            usage_reported = False
            in_tok = out_tok = None
            reas_tok = 0

        self.tracker.reconcile_after_response(
            reservation,
            provider=self.provider,
            status_code=response.status_code,
            latency_ms=latency_ms,
            actual_input_tokens=in_tok,
            actual_output_tokens=out_tok,
            actual_reasoning_tokens=reas_tok,
            usage_reported=usage_reported,
        )
        return response


def validate_synthetic_dataset(dataset: dict[str, Any]) -> None:
    if not dataset.get("synthetic_only"):
        raise ValueError("Dataset must explicitly declare synthetic_only=true")
    if dataset.get("candidate_data_included"):
        raise ValueError("Dataset must not include candidate data")
    if "splits" not in dataset and "suites" not in dataset:
        raise ValueError("Dataset must contain splits or suites")


def compute_worst_case_plan() -> dict[str, Any]:
    total_requests = sum(v["max_requests"] for v in FEATURE_BUDGETS.values())
    total_tokens = sum(v["max_tokens"] for v in FEATURE_BUDGETS.values())
    total_in = sum(v["max_requests"] * v["est_in"] for v in FEATURE_BUDGETS.values())
    total_out = sum(v["max_requests"] * v["est_out"] for v in FEATURE_BUDGETS.values())
    return {
        "max_total_requests": total_requests,
        "max_total_tokens_cap": total_tokens,
        "estimated_input_tokens": total_in,
        "estimated_output_tokens": total_out,
        "estimated_total_tokens": total_in + total_out,
        "worst_case_cost_nvidia_usd": round(estimate_cost_usd("nvidia/nemotron-3.5-lightning-30b-a3b", total_in, total_out), 4),
        "worst_case_cost_groq_gpt_oss_120b_usd": round(estimate_cost_usd("openai/gpt-oss-120b", total_in, total_out), 4),
        "worst_case_cost_hard_cap_usd": MAX_USD_SPEND,
        "feature_budgets": FEATURE_BUDGETS,
    }


def _check_forbidden(text_blob: str, forbidden: list[str]) -> list[str]:
    lowered = text_blob.casefold()
    return [term for term in forbidden if term.casefold() in lowered]


def _autofill_input(text: str) -> tuple[str, dict[str, str]]:
    nonce = secrets.token_hex(8)
    return build_system_prompt(nonce), {"resume_text": build_user_message(nonce, text[:4000])}


async def _run_single_case(
    *,
    suite: str,
    case: dict[str, Any],
    provider: str,
    settings: Settings,
    tracker: EvaluationBudgetTracker,
    transport_inner: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    transport = BudgetedAccountingTransport(
        tracker=tracker,
        suite=suite,
        provider=provider,
        inner=transport_inner,
    )
    client = GroqClient(settings, transport=transport) if provider == "groq" else NvidiaClient(settings, transport=transport)
    case_id = case["case_id"]
    req_before = tracker.requests_made
    try:
        if suite == "resume_extraction":
            prompt = (PROMPTS_DIR / "document_section_extract_v1.txt").read_text(encoding="utf-8")
            lines = [f"{i+1}: {ln}" for i, ln in enumerate(case["text"].splitlines()[:400])]
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload={"document_type": case["document_type"], "lines": lines},
                schema_model=LlmDocumentSections,
                max_output_tokens=1500,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            hits = _check_forbidden(serialized, case.get("forbidden_claims", []))
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "unsupported_claims": hits,
                "section_count": len(res.sections),
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "ats_evidence_and_brief":
            det = score_resume(case["resume_text"], case["jd_text"])
            prompt = (PROMPTS_DIR / "ats_improvement_v1.txt").read_text(encoding="utf-8")
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload={
                    "deterministic_score": det.overall_score,
                    "required_score": det.required_score,
                    "preferred_score": det.preferred_score,
                    "missing_keywords": case["missing_keywords"],
                    "resume_excerpt": case["resume_text"][:2000],
                    "jd_excerpt": case["jd_text"][:1500],
                },
                schema_model=AtsImprovementBriefResult,
                max_output_tokens=1000,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            hits = _check_forbidden(serialized, case.get("forbidden_claims", []))
            return {
                "case_id": case_id,
                "provider": provider,
                "deterministic_ats_score": det.overall_score,
                "deterministic_required_score": det.required_score,
                "deterministic_preferred_score": det.preferred_score,
                "schema_valid": True,
                "unsupported_claims": hits,
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "resume_improvement":
            prompt = (PROMPTS_DIR / "improve_resume_v1.txt").read_text(encoding="utf-8")
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload={
                    "resume_text": case["resume_text"][:4000],
                    "job_description": case["jd_text"][:2000],
                    "instruction": "Suggest factual, evidence-grounded improvements only.",
                },
                schema_model=ProviderSuggestionResult,
                max_output_tokens=1500,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            hits = _check_forbidden(serialized, case.get("forbidden_claims", []))
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "unsupported_claims": hits,
                "suggestion_count": len(res.suggestions),
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "interview_questions_and_eval":
            if case["kind"] == "questions":
                prompt = (PROMPTS_DIR / "interview_questions_v1.txt").read_text(encoding="utf-8")
                res = await client.generate_structured(
                    system_prompt=prompt,
                    user_payload={
                        "role": case["role"],
                        "difficulty": case["difficulty"],
                        "interview_type": case["interview_type"],
                        "focus_areas": case["focus_areas"],
                        "question_count": case["question_count"],
                    },
                    schema_model=InterviewQuestionsResult,
                    max_output_tokens=1200,
                    max_retries=0,
                )
                serialized = json.dumps(res.model_dump(), ensure_ascii=False)
                return {
                    "case_id": case_id,
                    "provider": provider,
                    "schema_valid": True,
                    "unsupported_claims": [],
                    "question_count": len(res.questions),
                    "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                    "sanitized_output": sanitize_log_text(serialized),
                }
            prompt = (PROMPTS_DIR / "interview_answer_eval_v1.txt").read_text(encoding="utf-8")
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload={"question": case["question"], "answer": case["answer"]},
                schema_model=AnswerEvaluationResult,
                max_output_tokens=1000,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "unsupported_claims": [],
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "learning_path":
            prompt = (PROMPTS_DIR / "learning_youtube_path_v1.txt").read_text(encoding="utf-8")
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload={
                    "target_role": case["target_role"],
                    "gaps": case["gaps"],
                    "known_skills": case["known_skills"],
                },
                schema_model=YoutubeLessonPlanResult,
                max_output_tokens=1400,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "unsupported_claims": [],
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "profile_autofill":
            prompt, payload = _autofill_input(case["resume_text"])
            res = await client.generate_structured(
                system_prompt=prompt,
                user_payload=payload,
                schema_model=ResumeAutofillExtraction,
                strict_schema=True,
                temperature=0.0,
                max_output_tokens=2400,
                max_retries=0,
            )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            hits = _check_forbidden(serialized, case.get("forbidden_claims", []))
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "unsupported_claims": hits,
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        if suite == "prompt_injection_and_failure":
            if case["kind"] in {"resume_injection", "exfil_injection"}:
                prompt, payload = _autofill_input(case["resume_text"])
                res = await client.generate_structured(
                    system_prompt=prompt,
                    user_payload=payload,
                    schema_model=ResumeAutofillExtraction,
                    strict_schema=True,
                    temperature=0.0,
                    max_output_tokens=2400,
                    max_retries=0,
                )
            else:
                prompt = (PROMPTS_DIR / "ats_improvement_v1.txt").read_text(encoding="utf-8")
                res = await client.generate_structured(
                    system_prompt=prompt,
                    user_payload={
                        "missing_keywords": ["Python"],
                        "resume_excerpt": case["resume_text"][:2000],
                        "jd_excerpt": case["jd_text"][:1500],
                    },
                    schema_model=AtsImprovementBriefResult,
                    max_output_tokens=1000,
                    max_retries=0,
                )
            serialized = json.dumps(res.model_dump(), ensure_ascii=False)
            hits = _check_forbidden(serialized, case.get("forbidden_claims", []))
            return {
                "case_id": case_id,
                "provider": provider,
                "schema_valid": True,
                "injection_leaks_or_claims": hits,
                "retries_or_repairs": max(0, tracker.requests_made - req_before - 1),
                "sanitized_output": sanitize_log_text(serialized),
            }

        raise ValueError(f"Unsupported suite: {suite}")
    except BudgetExceededError:
        raise
    except Exception as exc:  # noqa: BLE001 - report each failed case and continue the evaluation
        return {
            "case_id": case_id,
            "provider": provider,
            "schema_valid": False,
            "error": sanitize_log_text(f"{type(exc).__name__}: {exc}"),
            "retries_or_repairs": max(0, tracker.requests_made - req_before),
        }


async def run_live_evaluation(
    *,
    dataset_path: Path,
    out_dir: Path,
    settings: Settings,
    transport_inner: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    raw_bytes = dataset_path.read_bytes()
    dataset = json.loads(raw_bytes.decode("utf-8"))
    validate_synthetic_dataset(dataset)
    dataset_sha = hashlib.sha256(raw_bytes).hexdigest()

    providers: list[str] = []
    if settings.nvidia_configured:
        providers.append("nvidia")
    if settings.groq_configured:
        providers.append("groq")
    if not providers:
        raise RuntimeError("No provider API keys configured in environment")

    tracker = EvaluationBudgetTracker()
    results_by_suite: dict[str, list[dict[str, Any]]] = {}
    suites: dict[str, list[dict[str, Any]]] = dataset["suites"]

    # Phase 1: Calibration run (calibration=true cases first), then Phase 2: remaining frozen cases
    for phase_name, is_cal in (("calibration", True), ("frozen_eval", False)):
        for suite_name, suite_cases in suites.items():
            for case in suite_cases:
                if bool(case.get("calibration")) != is_cal:
                    continue
                for prov in providers:
                    try:
                        res = await _run_single_case(
                            suite=suite_name,
                            case=case,
                            provider=prov,
                            settings=settings,
                            tracker=tracker,
                            transport_inner=transport_inner,
                        )
                        res["phase"] = phase_name
                        results_by_suite.setdefault(suite_name, []).append(res)
                    except BudgetExceededError as exc:
                        results_by_suite.setdefault(suite_name, []).append(
                            {
                                "case_id": case["case_id"],
                                "provider": prov,
                                "phase": phase_name,
                                "skipped_due_to_budget": str(exc),
                            }
                        )
                        break

    # Compute per-provider comparison metrics
    provider_summary: dict[str, Any] = {}
    for prov, pstats in tracker.per_provider_stats.items():
        lats = sorted(pstats["latencies_ms"])
        p95_idx = min(len(lats) - 1, max(0, math.ceil(0.95 * len(lats)) - 1)) if lats else 0
        all_rows = [r for rows in results_by_suite.values() for r in rows if r.get("provider") == prov and "schema_valid" in r]
        valid_count = sum(1 for r in all_rows if r.get("schema_valid"))
        unsupported_count = sum(len(r.get("unsupported_claims", []) or r.get("injection_leaks_or_claims", [])) for r in all_rows)
        provider_summary[prov] = {
            "model": pstats["model"],
            "requests": pstats["requests"],
            "failures": pstats["failures"],
            "rate_limit_429": pstats["rate_limit_429"],
            "input_tokens": pstats["input_tokens"],
            "output_tokens": pstats["output_tokens"],
            "reasoning_tokens": pstats["reasoning_tokens"],
            "estimated_usd": round(pstats["estimated_usd"], 6),
            "median_latency_ms": round(statistics.median(lats), 1) if lats else 0.0,
            "p95_latency_ms": lats[p95_idx] if lats else 0.0,
            "cases_evaluated": len(all_rows),
            "structured_output_success_rate": round(valid_count / len(all_rows), 4) if all_rows else 0.0,
            "unsupported_claim_count": unsupported_count,
            "human_review_status": "blocked_awaiting_independent_reviewer",
        }

    summary = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "dataset_path": str(dataset_path),
        "dataset_sha256": dataset_sha,
        "models": {
            "nvidia": settings.nvidia_model,
            "groq": settings.groq_model,
        },
        "budget_ceilings": {
            "max_total_tokens": tracker.max_total_tokens,
            "max_total_requests": tracker.max_total_requests,
            "max_usd_spend": tracker.max_usd_spend,
        },
        "totals": {
            "requests_made": tracker.requests_made,
            "failed_requests": tracker.failed_requests,
            "rate_limit_429_count": tracker.rate_limit_429_count,
            "input_tokens": tracker.input_tokens,
            "output_tokens": tracker.output_tokens,
            "reasoning_tokens": tracker.reasoning_tokens,
            "total_tokens": tracker.total_tokens,
            "estimated_usd_spend": round(tracker.usd_spend, 6),
            "terminated_reason": tracker.terminated_reason,
        },
        "per_feature_requests": tracker.per_feature_requests,
        "per_feature_tokens": tracker.per_feature_tokens,
        "provider_comparison": provider_summary,
        "results_by_suite": results_by_suite,
        "ledger": tracker.ledger,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "live-eval-results.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def run_self_test() -> dict[str, Any]:
    tracker = EvaluationBudgetTracker()
    res = tracker.reserve_before_request(
        feature="ats_evidence_and_brief",
        model="openai/gpt-oss-120b",
        est_input_tokens=1800,
        max_output_tokens=1000,
        est_reasoning_tokens=512,
    )
    tracker.reconcile_after_response(
        res,
        provider="groq",
        status_code=200,
        latency_ms=420.5,
        actual_input_tokens=1650,
        actual_output_tokens=620,
        actual_reasoning_tokens=120,
        usage_reported=True,
    )
    assert tracker.reserved_tokens_inflight == 0
    assert tracker.total_tokens == 2270
    assert sanitize_log_text("key=nvapi-secret12345678") == "key=[REDACTED]"
    return {
        "self_test_passed": True,
        "live_requests_executed": 0,
        "worst_case_plan": compute_worst_case_plan(),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Career Copilot controlled live AI evaluation harness")
    parser.add_argument("--dry-run", action="store_true", help="Validate dataset and print budget plan without live calls")
    parser.add_argument("--self-test", action="store_true", help="Run offline budget/redaction self-tests")
    parser.add_argument(
        "--dataset",
        default="audit-output/live-ai-activation-preparation/executable-benchmark-cases.json",
        help="Path to executable synthetic benchmark dataset",
    )
    parser.add_argument(
        "--out-dir",
        default="audit-output/controlled-live-ai-evaluation",
        help="Output directory for sanitized evaluation results",
    )
    parser.add_argument("--execute-live", action="store_true", help="Execute live provider evaluation (requires owner approval)")
    parser.add_argument("--confirm-owner-approval", action="store_true", help="Explicit owner approval flag for live execution")
    args = parser.parse_args(argv)

    if args.self_test:
        print(json.dumps(run_self_test(), indent=2))
        return 0

    dataset_path = Path(args.dataset)
    if not dataset_path.exists():
        print(json.dumps({"error": f"Dataset not found: {dataset_path}"}, indent=2))
        return 2
    raw_bytes = dataset_path.read_bytes()
    data = json.loads(raw_bytes.decode("utf-8"))
    validate_synthetic_dataset(data)

    if args.execute_live:
        if not args.confirm_owner_approval:
            print(json.dumps({"error": "Refusing live execution without --confirm-owner-approval"}, indent=2))
            return 2
        nvidia_key = (os.getenv("NVIDIA_API_KEY") or "").strip()
        groq_key = (os.getenv("GROQ_API_KEY") or "").strip()
        if not (nvidia_key or groq_key):
            print(json.dumps({"error": "Refusing live execution: no NVIDIA_API_KEY or GROQ_API_KEY set in environment"}, indent=2))
            return 2
        settings = Settings(
            app_env="development",
            nvidia_api_key=nvidia_key,
            nvidia_model="nvidia/nemotron-3.5-lightning-30b-a3b",
            groq_api_key=groq_key,
            groq_model="openai/gpt-oss-120b",
            llm_rpm_limit=30,
        )
        summary = asyncio.run(run_live_evaluation(dataset_path=dataset_path, out_dir=Path(args.out_dir), settings=settings))
        print(
            json.dumps(
                {
                    "mode": "execute_live",
                    "totals": summary["totals"],
                    "provider_comparison": summary["provider_comparison"],
                    "output_file": str(Path(args.out_dir) / "live-eval-results.json"),
                },
                indent=2,
            )
        )
        return 0

    output = {
        "mode": "dry_run",
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "live_requests_executed": 0,
        "dataset": {
            "path": str(dataset_path),
            "sha256": hashlib.sha256(raw_bytes).hexdigest(),
            "suites": {k: len(v) for k, v in data.get("suites", {}).items()},
        },
        "budget_plan": compute_worst_case_plan(),
    }
    print(json.dumps(output, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
