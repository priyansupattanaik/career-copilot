from __future__ import annotations

from typing import Any

__all__ = [
    "apply_autofill_changes",
    "parse_resume_for_autofill",
    "resolve_resume_version_for_autofill",
]


def __getattr__(name: str) -> Any:
    if name in __all__:
        from app.features.profile.autofill import service

        return getattr(service, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
