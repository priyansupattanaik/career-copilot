"""Process-local sliding-window rate limiter for Community & public-profile endpoints."""

from __future__ import annotations

import time
from collections import deque
from threading import Lock

from fastapi import Request

from app.core.errors import ApiError


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._lock = Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = {}

    def check(self, scope: str, identity: str, *, limit: int, window_seconds: int) -> int:
        """Record a request and raise 429 if limit is exceeded. Returns remaining quota."""
        now = time.monotonic()
        cutoff = now - float(window_seconds)
        bucket_key = (scope, identity)
        with self._lock:
            q = self._buckets.setdefault(bucket_key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(q[0] + float(window_seconds) - now) + 1)
                raise ApiError(
                    429,
                    "rate_limit_exceeded",
                    f"Too many requests. Please try again in {retry_after} seconds.",
                    details={"retry_after": retry_after, "scope": scope},
                )
            q.append(now)
            return max(0, limit - len(q))

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


community_rate_limiter = SlidingWindowRateLimiter()


def client_ip_key(request: Request | None) -> str:
    """Use direct peer socket host rather than trusting arbitrary client-supplied forwarding headers."""
    if request is None or request.client is None or not request.client.host:
        return "unknown"
    return str(request.client.host)
