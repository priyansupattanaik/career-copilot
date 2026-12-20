from __future__ import annotations

import asyncio
import logging
from typing import Any

from app.agents.payload import sanitize
from app.agents.providers.groq_client import GroqClient
from app.agents.providers.nvidia_client import NvidiaClient
from app.agents.providers.routing import preferred_llm_providers
from app.core.errors import ApiError

logger = logging.getLogger(__name__)


async def generate_structured_with_failover(
    settings: Any,
    *,
    system_prompt: str,
    user_payload: dict[str, Any],
    schema_model: type,
    temperature: float | None = None,
    temperature_overrides: dict[str, float] | None = None,
    max_output_tokens: int | None = None,
    strict_schema: bool = False,
    attempts_per_provider: int = 2,
    allow_repair: bool = True,
    timeout_seconds: float | None = None,
) -> tuple[Any, str]:
    """Generate validated LLM output, retrying providers without static content.

    Provider clients already retry transport-level transient failures. This
    helper retries the complete structured generation contract and then moves
    to the next configured provider. It never returns a template or inferred
    answer; callers receive an explicit ApiError when no provider produces a
    schema-valid response.
    """
    providers = preferred_llm_providers(settings)
    if not providers:
        raise ApiError(
            503,
            "llm_not_configured",
            "No LLM provider is configured. Configure a provider and retry.",
        )

    attempts = max(1, min(int(attempts_per_provider or 1), 3))
    # Boundary filter for every caller: no credential-shaped key from any payload
    # reaches a provider client, even if a caller builds its payload by hand.
    safe_payload = sanitize(user_payload)
    failures: list[str] = []
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_seconds if timeout_seconds is not None else None
    for index, provider in enumerate(providers):
        # Share one wall-clock budget, including repair calls and retry delays.
        provider_deadline = None
        if deadline is not None:
            now = loop.time()
            provider_deadline = now + (deadline - now) / (len(providers) - index)
        client = GroqClient(settings) if provider == "groq" else NvidiaClient(settings)
        for attempt in range(1, attempts + 1):
            try:
                kwargs: dict[str, Any] = {
                    "system_prompt": system_prompt,
                    "user_payload": safe_payload,
                    "schema_model": schema_model,
                }
                if temperature_overrides and provider in temperature_overrides:
                    kwargs["temperature"] = temperature_overrides[provider]
                elif temperature is not None:
                    kwargs["temperature"] = temperature
                if max_output_tokens is not None:
                    kwargs["max_output_tokens"] = max_output_tokens
                if strict_schema:
                    kwargs["strict_schema"] = strict_schema
                kwargs["allow_repair"] = allow_repair
                kwargs["max_retries"] = 0
                if provider_deadline is None:
                    result = await client.generate_structured(**kwargs)
                else:
                    remaining = provider_deadline - loop.time()
                    if remaining <= 0:
                        raise TimeoutError
                    kwargs["timeout_seconds"] = remaining
                    result = await asyncio.wait_for(client.generate_structured(**kwargs), timeout=remaining)
                if result is None:
                    raise ApiError(
                        502,
                        "invalid_llm_response",
                        "The LLM returned an empty structured response. Retry the request.",
                    )
                return result, provider
            except Exception as exc:
                reason = getattr(exc, "code", None) or type(exc).__name__
                if isinstance(exc, ApiError) and exc.code.startswith("ai_"):
                    # Global budgets apply across providers. Switching cannot clear them.
                    raise
                failures.append(f"{provider}:{reason}")
                logger.warning(
                    "llm_generation_attempt_failed provider=%s attempt=%d/%d reason=%s",
                    provider,
                    attempt,
                    attempts,
                    reason,
                )
                if isinstance(exc, TimeoutError) or getattr(exc, "status_code", None) == 429:
                    break
                if index + 1 < len(providers) and isinstance(exc, ApiError) and exc.status_code >= 500:
                    break
                if provider_deadline is not None and provider_deadline - loop.time() <= 0.2:
                    break
                if attempt < attempts:
                    await asyncio.sleep(0.2)

    raise ApiError(
        503,
        "llm_generation_failed",
        "The configured LLM providers did not return a valid answer after retrying. Retry the request.",
        details={"attempts": failures},
    )
