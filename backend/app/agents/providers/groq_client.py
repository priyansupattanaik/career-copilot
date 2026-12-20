
from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

import httpx
from pydantic import ValidationError

from app.agents.payload import sanitize
from app.agents.providers.common import (
    extract_message_content,
    parse_json_object,
    provider_error_detail,
    strip_json_fence,
)
from app.agents.providers.rate_limit import (
    get_canary_budget_guard,
    get_daily_usage_guard,
    provider_concurrency_semaphore,
    provider_rpm_limiter,
)
from app.agents.providers.routing import provider_route
from app.api.schemas import ProviderSuggestionResult
from app.core.config import Settings
from app.core.errors import ApiError

logger = logging.getLogger(__name__)

TRANSIENT_STATUS = {408, 429, 500, 502, 503, 504}
PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"
def _strict_schema(schema: dict[str, Any]) -> dict[str, Any]:
    result = dict(schema)
    result.pop("title", None)
    result.pop("default", None)
    if result.get("type") == "object" or isinstance(result.get("properties"), dict):
        result["additionalProperties"] = False
    else:
        result.pop("additionalProperties", None)
    properties = result.get("properties")
    if isinstance(properties, dict):
        result["required"] = list(properties)
        result["properties"] = {
            key: _strict_schema(value) if isinstance(value, dict) else value
            for key, value in properties.items()
        }
    for key in ("items",):
        value = result.get(key)
        if isinstance(value, dict):
            result[key] = _strict_schema(value)
    for key in ("anyOf", "oneOf", "allOf"):
        value = result.get(key)
        if isinstance(value, list):
            result[key] = [
                _strict_schema(item) if isinstance(item, dict) else item
                for item in value
            ]
    defs = result.get("$defs")
    if isinstance(defs, dict):
        result["$defs"] = {
            key: _strict_schema(value) if isinstance(value, dict) else value
            for key, value in defs.items()
        }
    return result
class GroqClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self.transport = transport
    def capability(self) -> dict[str, Any]:
        route = provider_route(self.settings, "groq")
        return {
            "configured": self.settings.groq_configured,
            "model": route["model"] or None,
            "provider": route["provider"],
            "base_url": route["base_url"] or None,
            "tasks": [
                "interview_questions",
                "interview_evaluation",
                "ats_improvement_brief",
                "learning_youtube_path",
                "resume_improvement",
                "profile_fill",
                "document_section_extract",
            ],
        }

    def _strip_json_fence(self, content: str) -> str:
        return strip_json_fence(content)

    def _parse_suggestions(self, content: str) -> ProviderSuggestionResult:
        data = parse_json_object(content)
        return ProviderSuggestionResult.model_validate(data)

    async def generate(self, context: dict[str, Any]) -> ProviderSuggestionResult:
        """Resume-improvement suggestions (same contract as NvidiaClient.generate)."""
        if not self.settings.groq_configured:
            raise ApiError(
                503,
                "groq_not_configured",
                "AI improvements are not configured. Manual editing and export remain available.",
            )
        system_prompt = (PROMPTS_DIR / "improve_resume_v1.txt").read_text(encoding="utf-8")
        schema = ProviderSuggestionResult.model_json_schema()
        route = provider_route(self.settings, "groq")
        safe_context = sanitize(context)
        payload = {
            "model": route["model"],
            "temperature": min(self.settings.groq_temperature, 0.4),
            "max_tokens": self.settings.groq_max_output_tokens,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": json.dumps(
                        {"context": safe_context, "output_schema": schema}, separators=(",", ":")
                    ),
                },
            ],
        }
        raw = await self._request(payload)
        try:
            return self._parse_suggestions(raw)
        except (json.JSONDecodeError, ValidationError, TypeError, ValueError):
            repair_path = PROMPTS_DIR / "repair_structured_output_v1.txt"
            repair_prompt = (
                repair_path.read_text(encoding="utf-8")
                if repair_path.is_file()
                else "Return only valid JSON matching the provided output_schema."
            )
            repair_payload = {
                **payload,
                "messages": [
                    {"role": "system", "content": repair_prompt},
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "invalid_output": strip_json_fence(raw)[:12_000],
                                "output_schema": schema,
                            },
                            separators=(",", ":"),
                        ),
                    },
                ],
            }
            repaired = await self._request(repair_payload)
            try:
                return self._parse_suggestions(repaired)
            except (json.JSONDecodeError, ValidationError, TypeError, ValueError) as exc:
                raise ApiError(
                    502,
                    "invalid_provider_response",
                    "The AI provider returned an invalid structured response.",
                ) from exc

    async def generate_structured(
        self,
        *,
        system_prompt: str,
        user_payload: dict[str, Any],
        schema_model: type,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
        allow_repair: bool = True,
        model: str | None = None,
        timeout_seconds: float | None = None,
        max_retries: int | None = None,
        strict_schema: bool = False,
        **kwargs: Any,
    ) -> Any:
        if not self.settings.groq_configured:
            raise ApiError(
                503,
                "groq_not_configured",
                "Groq is not configured. Set GROQ_API_KEY and GROQ_MODEL for interview questions.",
            )
        schema = schema_model.model_json_schema()
        response_format: dict[str, Any] = {"type": "json_object"}
        if strict_schema:
            response_format = {
                "type": "json_schema",
                "json_schema": {
                    "name": "resume_extraction",
                    "strict": True,
                    "schema": _strict_schema(schema),
                },
            }
        route = provider_route(self.settings, "groq")
        safe_payload = sanitize(user_payload)
        payload = {
            "model": model or route["model"],
            "temperature": self.settings.groq_temperature if temperature is None else temperature,
            "max_tokens": max_output_tokens if max_output_tokens is not None else self.settings.groq_max_output_tokens,
            "response_format": response_format,
            "messages": [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": json.dumps(
                        {"input": safe_payload, "output_schema": schema},
                        separators=(",", ":"),
                    ),
                },
            ],
        }
        repair_allowed = allow_repair and bool(getattr(self.settings, "llm_allow_repair", True))
        try:
            raw = await self._request(payload, timeout_seconds=timeout_seconds, max_retries=max_retries)
        except ApiError as exc:
            if strict_schema and exc.status_code in {400, 422, 502}:
                logger.warning("Groq rejected strict_schema; retrying with strict_schema=False: %s", exc)
                payload["response_format"] = {"type": "json_object"}
                raw = await self._request(payload, timeout_seconds=timeout_seconds, max_retries=max_retries)
            else:
                raise
        try:
            return schema_model.model_validate(parse_json_object(raw))
        except (json.JSONDecodeError, ValidationError, TypeError, ValueError):
            if not repair_allowed:
                raise ApiError(
                    502,
                    "invalid_groq_response",
                    "Groq returned an invalid structured response.",
                ) from None
            repair_path = PROMPTS_DIR / "repair_structured_output_v1.txt"
            repair_prompt = (
                repair_path.read_text(encoding="utf-8")
                if repair_path.is_file()
                else "Return only valid JSON matching the provided output_schema."
            )
            repair_payload = {
                **payload,
                "messages": [
                    {"role": "system", "content": repair_prompt},
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "invalid_output": strip_json_fence(raw)[:12_000],
                                "output_schema": schema,
                            },
                            separators=(",", ":"),
                        ),
                    },
                ],
            }
            repaired = await self._request(
                repair_payload, timeout_seconds=timeout_seconds, max_retries=max_retries
            )
            try:
                return schema_model.model_validate(parse_json_object(repaired))
            except (json.JSONDecodeError, ValidationError, TypeError, ValueError) as exc:
                raise ApiError(
                    502,
                    "invalid_groq_response",
                    "Groq returned an invalid structured response after repair.",
                ) from exc
    async def _request(
        self,
        payload: dict[str, Any],
        *,
        timeout_seconds: float | None = None,
        max_retries: int | None = None,
    ) -> str:
        route = provider_route(self.settings, "groq")
        headers = {"Content-Type": "application/json"}
        if route["api_key"]:
            headers["Authorization"] = f"Bearer {route['api_key']}"
        timeout = httpx.Timeout(timeout_seconds or route["timeout_seconds"])
        attempts = (route["max_retries"] if max_retries is None else max_retries) + 1
        limiter = await provider_rpm_limiter(route["provider"], self.settings.llm_rpm_limit)
        daily_guard = get_daily_usage_guard()
        if getattr(self.settings, "supabase_storage_configured", False):
            daily_guard.configure_remote(
                supabase_url=self.settings.resolved_supabase_url,
                supabase_key=self.settings.supabase_server_key,
                storage_bucket=self.settings.supabase_storage_bucket,
                fail_open=not getattr(self.settings, "is_production", False),
            )
        max_daily_reqs = int(getattr(self.settings, "ai_daily_request_limit", 500) or 500)
        max_daily_toks = int(getattr(self.settings, "ai_daily_token_limit", 1_500_000) or 1_500_000)
        max_daily_usd = float(getattr(self.settings, "ai_daily_usd_limit", 1.00) or 1.00)
        canary_guard = None
        if getattr(self.settings, "ai_canary_budget_enabled", False):
            canary_guard = get_canary_budget_guard(str(getattr(self.settings, "ai_canary_epoch", "") or "default"))
            if getattr(self.settings, "supabase_storage_configured", False):
                canary_guard.configure_remote(
                    supabase_url=self.settings.resolved_supabase_url,
                    supabase_key=self.settings.supabase_server_key,
                    storage_bucket=self.settings.supabase_storage_bucket,
                )
        canary_max_reqs = int(getattr(self.settings, "ai_canary_max_requests", 5) or 5)
        canary_max_toks = int(getattr(self.settings, "ai_canary_max_tokens", 20_000) or 20_000)
        canary_max_usd = float(getattr(self.settings, "ai_canary_max_usd", 0.015) or 0.015)
        sem = provider_concurrency_semaphore(int(getattr(self.settings, "ai_max_concurrent_requests", 5) or 5))
        async with sem, httpx.AsyncClient(timeout=timeout, transport=self.transport) as client:
            for attempt in range(attempts):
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
                await limiter.acquire()
                try:
                    response = await client.post(
                        f"{route['base_url'].rstrip('/')}/chat/completions",
                        headers=headers,
                        json=payload,
                    )
                except (httpx.TimeoutException, httpx.NetworkError) as exc:
                    if attempt + 1 < attempts:
                        await asyncio.sleep(min(0.25 * (2**attempt), 1.0))
                        continue
                    raise ApiError(503, "groq_unavailable", "Groq is temporarily unavailable.") from exc
                if response.status_code in TRANSIENT_STATUS and attempt + 1 < attempts:
                    await asyncio.sleep(min(0.25 * (2**attempt), 1.0))
                    continue
                if response.status_code in {401, 403}:
                    raise ApiError(
                        503,
                        "groq_authentication_failed",
                        "Groq API authentication failed. Check GROQ_API_KEY.",
                    )
                if response.status_code == 429:
                    raise ApiError(429, "groq_rate_limited", "Groq rate limit reached. Try again later.")
                if response.status_code >= 500:
                    raise ApiError(503, "groq_unavailable", "Groq is temporarily unavailable.")
                if response.status_code >= 400:
                    detail = provider_error_detail(response.text)
                    message = "Groq rejected the request."
                    if detail:
                        message = f"{message} ({detail})"
                    raise ApiError(502, "groq_request_rejected", message)
                try:
                    body = response.json()
                    usage = body.get("usage") if isinstance(body, dict) else None
                    used_tokens = int(usage.get("total_tokens") or reserved) if isinstance(usage, dict) else reserved
                    daily_guard.reconcile_usage(reserved_tokens=reserved, actual_tokens=used_tokens)
                    if canary_guard is not None:
                        canary_guard.reconcile_usage(reserved_tokens=canary_reserved, actual_tokens=used_tokens)
                    content = extract_message_content(body)
                except (ValueError, KeyError, IndexError, TypeError) as exc:
                    raise ApiError(
                        502, "groq_response_unreadable", "Groq response could not be read."
                    ) from exc
                if not isinstance(content, str) or not content.strip():
                    raise ApiError(502, "groq_empty_response", "Groq returned an empty response.")
                return content
        raise ApiError(503, "groq_unavailable", "Groq is temporarily unavailable.")
