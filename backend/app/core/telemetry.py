"""Optional backend Sentry telemetry with strict PII/secret redaction."""
from __future__ import annotations

import logging
from typing import Any

from app.core.logging import redact_sensitive_text

logger = logging.getLogger("career_copilot.api")

_initialized = False


def _is_placeholder(value: str) -> bool:
    normalized = (value or "").strip().lower()
    return (
        not normalized
        or "placeholder" in normalized
        or "your-dsn" in normalized
        or "replace-with" in normalized
    )


def _before_send(event: dict[str, Any], _hint: dict[str, Any]) -> dict[str, Any]:
    request = event.get("request")
    if isinstance(request, dict):
        headers = request.get("headers")
        if isinstance(headers, dict):
            for key in ("authorization", "Authorization", "cookie", "Cookie", "x-api-key"):
                headers.pop(key, None)
        if isinstance(request.get("url"), str):
            request["url"] = redact_sensitive_text(request["url"])
        if isinstance(request.get("query_string"), str):
            request["query_string"] = redact_sensitive_text(request["query_string"])
        request.pop("data", None)

    user = event.get("user")
    if isinstance(user, dict):
        user.pop("email", None)
        user.pop("ip_address", None)

    message = event.get("message")
    if isinstance(message, str):
        event["message"] = redact_sensitive_text(message)

    return event


def init_backend_telemetry(settings: Any) -> bool:
    """Initialize Sentry only when SENTRY_DSN is explicitly configured."""
    global _initialized
    if _initialized:
        return True

    dsn = str(getattr(settings, "sentry_dsn", "") or "").strip()
    if _is_placeholder(dsn):
        return False

    try:
        import sentry_sdk

        sentry_sdk.init(
            dsn=dsn,
            send_default_pii=False,
            traces_sample_rate=0.1,
            environment=str(getattr(settings, "app_env", "development")),
            before_send=_before_send,
        )
        _initialized = True
        logger.info("backend_telemetry_initialized provider=sentry")
        return True
    except Exception as exc:  # pragma: no cover - fail open
        logger.warning("backend_telemetry_init_failed type=%s", type(exc).__name__)
        return False


def capture_backend_exception(exc: Exception, context: dict[str, Any] | None = None) -> None:
    """Safely report an unhandled exception to Sentry if initialized."""
    if not _initialized:
        return
    try:
        import sentry_sdk

        with sentry_sdk.push_scope() as scope:
            if context:
                for key, value in context.items():
                    safe_value = redact_sensitive_text(value) if isinstance(value, str) else value
                    scope.set_extra(key, safe_value)
            sentry_sdk.capture_exception(exc)
    except Exception:  # pragma: no cover - fail open
        return
