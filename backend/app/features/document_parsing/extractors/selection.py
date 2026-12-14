"""Explicit PDF extractor policy.

Phase 3 selected a PDF backend purely by import availability, so installing an
optional package silently changed which extractor produced the scored text and
nothing recorded which one ran. This module makes the choice explicit and
reportable.

Policies
--------
``auto``
    Historic behaviour: try PyMuPDF, then pdfplumber, then pypdf for the plain
    path. Used when no policy is configured, so an existing deployment keeps the
    exact backend order it had.
``pypdf`` / ``pdfplumber`` / ``pymupdf``
    The named backend only. If it is unavailable the caller falls back to pypdf
    and the reported backend says so rather than pretending.
"""

from __future__ import annotations

from typing import Literal

Backend = Literal["pymupdf", "pdfplumber", "pypdf"]
POLICIES = ("auto", "pymupdf", "pdfplumber", "pypdf")

# Order used by the plain (non-reviewed) extraction path.
AUTO_ORDER: tuple[Backend, ...] = ("pymupdf", "pdfplumber", "pypdf")


def resolve_policy(value: str | None) -> str:
    policy = (value or "auto").strip().lower()
    if policy not in POLICIES:
        return "auto"
    return policy


def is_available(backend: str) -> bool:
    if backend == "pymupdf":
        try:
            import fitz  # noqa: F401
        except Exception:
            return False
        return True
    if backend == "pdfplumber":
        try:
            import pdfplumber  # noqa: F401
        except Exception:
            return False
        return True
    return True


def availability_snapshot() -> dict[str, bool]:
    return {backend: is_available(backend) for backend in AUTO_ORDER}


def plain_order(policy: str) -> list[Backend]:
    resolved = resolve_policy(policy)
    if resolved == "auto":
        return list(AUTO_ORDER)
    if not is_available(resolved):
        # Never fail an upload because an optional backend is missing; say pypdf
        # ran instead of claiming the requested one did.
        return ["pypdf"]
    order: list[Backend] = [resolved]  # type: ignore[list-item]
    for fallback in AUTO_ORDER:
        if fallback != resolved:
            order.append(fallback)
    return order


def reviewed_order(policy: str) -> list[Backend]:
    """Backend order for the candidate-reviewed (confirmed-source) path.

    Phase 3 always used pypdf here, because only pypdf carried the line-level
    reading-order correction. ``auto`` therefore keeps pypdf first so existing
    reviewed output cannot change silently; a coordinate backend must be chosen
    explicitly and measured.
    """
    resolved = resolve_policy(policy)
    if resolved == "pdfplumber" and is_available("pdfplumber"):
        return ["pdfplumber", "pypdf"]
    return ["pypdf"]
