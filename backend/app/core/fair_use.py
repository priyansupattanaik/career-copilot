"""Per-user UTC-day fair-use quotas keeping Career Copilot 100% free and sustainable."""
from __future__ import annotations

import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal

from app.core.config import get_settings
from app.core.errors import ApiError

FairUseFeature = Literal["ats", "interview", "learning"]

_lock = threading.Lock()
_counts: dict[tuple[str, str, str], int] = {}


@dataclass(frozen=True)
class FairUseStatus:
    feature: FairUseFeature
    limit: int
    used: int
    remaining: int
    resets_at: str

    def as_dict(self) -> dict[str, object]:
        return {
            "feature": self.feature,
            "limit": self.limit,
            "used": self.used,
            "remaining": self.remaining,
            "resets_at": self.resets_at,
        }


def _utc_day_and_reset() -> tuple[str, str, int]:
    now = datetime.now(timezone.utc)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    retry_after = max(1, int((tomorrow - now).total_seconds()))
    return now.strftime("%Y-%m-%d"), tomorrow.isoformat().replace("+00:00", "Z"), retry_after


def _limit_for(feature: FairUseFeature) -> int:
    settings = get_settings()
    if feature == "ats":
        return int(getattr(settings, "daily_ats_limit", 10))
    if feature == "interview":
        return int(getattr(settings, "daily_interview_limit", 5))
    return int(getattr(settings, "daily_learning_limit", 5))


def _prune_old_days(current_day: str) -> None:
    stale = [k for k in _counts if k[2] != current_day]
    for k in stale:
        _counts.pop(k, None)


def get_fair_use_status(user_id: str, feature: FairUseFeature) -> FairUseStatus:
    day, resets_at, _ = _utc_day_and_reset()
    limit = _limit_for(feature)
    with _lock:
        _prune_old_days(day)
        used = _counts.get((user_id, feature, day), 0)
    remaining = max(0, limit - used) if limit > 0 else 0
    return FairUseStatus(
        feature=feature,
        limit=limit,
        used=used,
        remaining=remaining,
        resets_at=resets_at,
    )


def check_and_consume_fair_use(user_id: str, feature: FairUseFeature) -> FairUseStatus:
    """Increment and enforce the UTC-day fair-use quota for (user_id, feature)."""
    day, resets_at, retry_after = _utc_day_and_reset()
    limit = _limit_for(feature)
    if limit <= 0:
        return FairUseStatus(
            feature=feature,
            limit=0,
            used=0,
            remaining=0,
            resets_at=resets_at,
        )

    key = (user_id, feature, day)
    with _lock:
        _prune_old_days(day)
        used = _counts.get(key, 0)
        if used >= limit:
            raise ApiError(
                status_code=429,
                code="fair_use_limit",
                message=(
                    f"Career Copilot is 100% free — you've reached today's fair-use limit "
                    f"({used}/{limit}) so everyone gets fast AI responses. "
                    f"Your quota resets at 00:00 UTC."
                ),
                details={
                    "feature": feature,
                    "limit": limit,
                    "used": used,
                    "resets_at": resets_at,
                    "retry_after": retry_after,
                },
            )
        new_used = used + 1
        _counts[key] = new_used

    return FairUseStatus(
        feature=feature,
        limit=limit,
        used=new_used,
        remaining=max(0, limit - new_used),
        resets_at=resets_at,
    )
