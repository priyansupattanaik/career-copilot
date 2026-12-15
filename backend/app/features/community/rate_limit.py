"""Process-local sliding-window rate limiter for Community & public-profile endpoints."""

from __future__ import annotations

import ipaddress
import time
from collections import deque
from threading import Lock

from fastapi import Request

from app.core.errors import ApiError

_TRUSTED_PROXY_NETS = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
)


def _parse_ip(raw: str | None) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    text = str(raw or "").strip()
    if not text or "," in text:
        return None
    try:
        return ipaddress.ip_address(text)
    except ValueError:
        return None


def _is_trusted_proxy(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return any(ip in net for net in _TRUSTED_PROXY_NETS)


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
    """Resolve client IP without trusting client-supplied forwarding header prefixes."""
    if request is None or request.client is None or not request.client.host:
        return "unknown"
    peer_raw = str(request.client.host).strip()
    peer_ip = _parse_ip(peer_raw)
    if peer_ip is None or not _is_trusted_proxy(peer_ip):
        return peer_raw

    for hdr in ("cf-connecting-ip", "true-client-ip"):
        edge_ip = _parse_ip(request.headers.get(hdr))
        if edge_ip is not None and not _is_trusted_proxy(edge_ip):
            return str(edge_ip)

    xff = str(request.headers.get("x-forwarded-for") or "")
    for part in reversed(xff.split(",")):
        hop_ip = _parse_ip(part)
        if hop_ip is not None and not _is_trusted_proxy(hop_ip):
            return str(hop_ip)

    return peer_raw
