"""Outbound provider payload minimisation.

Two layers are used:

- ``allowlisted`` builds a payload from an explicit field list. Values that are
  not a string, number, boolean or a list of those are dropped, and long text is
  truncated. Unknown fields never leave the process.
- ``sanitize`` is a boundary filter applied to every provider payload. It drops
  credential-shaped keys and URL query strings at any depth. It is a safety net,
  not a replacement for an allowlist.
"""
from __future__ import annotations

import re
from typing import Any, Iterable

SECRET_KEY = re.compile(
    r"(?:password|passwd|secret|token|api[_\-]?key|private[_\-]?key|credential|"
    r"session|cookie|authorization|auth[_\-]?header|email|phone|mobile|address|"
    r"national[_\-]?id|ssn|passport|dob|birth|"
    r"user[_\-]?id|supabase[_\-]?uid|account[_\-]?id|internal[_\-]?id)",
    re.IGNORECASE,
)
URL_USERINFO = re.compile(r"(https?://)[^/\s@]+@")
URL_WITH_QUERY = re.compile(r"(https?://[^\s?#]+)\?[^\s#]*")
CONTACT_VALUE = re.compile(
    r"(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b|\b\+?\d[\d\s().\-]{8,}\d\b"
)
MAX_TEXT = 4_000


def _scalar(value: Any, limit: int = MAX_TEXT) -> Any:
    if isinstance(value, bool) or isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        text = URL_USERINFO.sub(r"\1", value)
        text = URL_WITH_QUERY.sub(r"\1", text)
        return CONTACT_VALUE.sub("[removed]", text)[:limit]
    return None


def allowlisted(mapping: Any, fields: Iterable[str], *, limit: int = MAX_TEXT) -> dict[str, Any]:
    """Return only the listed fields, with scalar or scalar-list values."""
    if not isinstance(mapping, dict):
        return {}
    result: dict[str, Any] = {}
    for field in fields:
        if field not in mapping:
            continue
        value = mapping[field]
        if isinstance(value, (list, tuple)):
            items = [_scalar(item, 240) for item in list(value)[:40]]
            cleaned = [item for item in items if item not in (None, "")]
            if cleaned:
                result[field] = cleaned
            continue
        scalar = _scalar(value, limit)
        if scalar not in (None, ""):
            result[field] = scalar
    return result


def sanitize(value: Any, *, depth: int = 0) -> Any:
    """Drop credential-shaped keys and query strings at every depth."""
    if depth > 6:
        return None
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            name = str(key)
            if SECRET_KEY.search(name):
                continue
            cleaned[name] = sanitize(item, depth=depth + 1)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [sanitize(item, depth=depth + 1) for item in list(value)[:80]]
    return _scalar(value)
