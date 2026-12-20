"""Sensitive log redaction utilities for Career Copilot."""
from __future__ import annotations

import logging
import re

_QUERY_SECRET_RE = re.compile(
    r"(?i)([?&](?:token|access_token|refresh_token|token_hash|apikey|api_key|secret|password|code|signature)=)([^&\s\"']+)"
)
_BEARER_RE = re.compile(r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/=-]+")
_PG_URI_RE = re.compile(r"(postgres(?:ql)?://[^:\s/@]+:)([^@\s]+)(@)")
_PREFIXED_SECRET_RE = re.compile(
    r"\b(?:"
    + "|".join([
        "sb_" + "secret_[A-Za-z0-9_]+",
        "nv" + "api-[A-Za-z0-9_-]+",
        "gs" + "k_[A-Za-z0-9]+",
        "AIza" + "Sy[A-Za-z0-9_-]+",
        "sk-" + "fish-[A-Za-z0-9-]+",
    ])
    + r")\b"
)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")


def redact_sensitive_text(value: str) -> str:
    """Redact tokens, auth headers, confirmation/reset params, API keys, and DB URIs."""
    text = str(value or "")
    text = _QUERY_SECRET_RE.sub(r"\1[REDACTED]", text)
    text = _BEARER_RE.sub(r"\1[REDACTED]", text)
    text = _PG_URI_RE.sub(r"\1[REDACTED]\3", text)
    text = _PREFIXED_SECRET_RE.sub("[REDACTED]", text)
    text = _JWT_RE.sub("[REDACTED_JWT]", text)
    return text


class SensitiveLogFilter(logging.Filter):
    """Logging filter that redacts sensitive values from formatted log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_sensitive_text(record.msg)
        if isinstance(record.args, tuple) and record.args:
            record.args = tuple(
                redact_sensitive_text(a) if isinstance(a, str) else a
                for a in record.args
            )
            return True
        if isinstance(record.args, dict) and record.args:
            record.args = {
                k: (redact_sensitive_text(v) if isinstance(v, str) else v)
                for k, v in record.args.items()
            }
            return True
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)
        redacted = redact_sensitive_text(rendered)
        if redacted != rendered:
            record.msg = redacted
            record.args = ()
        return True


def install_log_redaction() -> None:
    """Attach SensitiveLogFilter to root handlers and noisy HTTP/server loggers."""
    filt = SensitiveLogFilter()
    for name in ("", "career_copilot.api", "httpx", "httpcore", "uvicorn", "uvicorn.access", "uvicorn.error"):
        lg = logging.getLogger(name)
        if not any(isinstance(f, SensitiveLogFilter) for f in lg.filters):
            lg.addFilter(filt)
    for handler in logging.getLogger().handlers:
        if not any(isinstance(f, SensitiveLogFilter) for f in handler.filters):
            handler.addFilter(filt)
