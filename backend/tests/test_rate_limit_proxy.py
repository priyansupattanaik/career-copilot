"""Regression tests for spoof-resistant client IP resolution and rate limiting."""
from types import SimpleNamespace

import pytest
from starlette.datastructures import Headers

from app.core.errors import ApiError
from app.features.community.rate_limit import SlidingWindowRateLimiter, client_ip_key


def _req(peer_host: str, headers: dict[str, str] | None = None):
    return SimpleNamespace(
        client=SimpleNamespace(host=peer_host),
        headers=Headers(headers or {}),
    )


def test_untrusted_public_peer_ignores_spoofed_headers():
    r = _req("198.51.100.10", {
        "x-forwarded-for": "203.0.113.99",
        "cf-connecting-ip": "203.0.113.88",
        "true-client-ip": "203.0.113.77",
    })
    assert client_ip_key(r) == "198.51.100.10"


def test_trusted_proxy_prefers_edge_ip_and_ignores_spoofed_xff_prefix():
    r1 = _req("10.0.1.5", {"x-forwarded-for": "203.0.113.1, 198.51.100.55"})
    r2 = _req("10.0.1.5", {"x-forwarded-for": "203.0.113.2, 198.51.100.55"})
    assert client_ip_key(r1) == "198.51.100.55"
    assert client_ip_key(r2) == "198.51.100.55"


def test_trusted_proxy_prefers_cf_connecting_ip_over_spoofed_xff():
    r = _req("100.64.0.12", {
        "cf-connecting-ip": "198.51.100.42",
        "x-forwarded-for": "203.0.113.1, 203.0.113.2",
    })
    assert client_ip_key(r) == "198.51.100.42"


def test_malformed_forwarding_headers_fall_back_safely():
    r = _req("10.0.1.5", {"cf-connecting-ip": "not-an-ip, 1.2.3.4", "x-forwarded-for": "garbage, ???"})
    assert client_ip_key(r) == "10.0.1.5"


def test_rate_limiter_enforces_429_despite_varying_spoofed_xff_prefix():
    limiter = SlidingWindowRateLimiter()
    for i in range(5):
        key = client_ip_key(_req("10.0.1.5", {"x-forwarded-for": f"203.0.113.{i}, 198.51.100.77"}))
        limiter.check("test_scope", key, limit=5, window_seconds=60)
    with pytest.raises(ApiError) as exc:
        key = client_ip_key(_req("10.0.1.5", {"x-forwarded-for": "203.0.113.99, 198.51.100.77"}))
        limiter.check("test_scope", key, limit=5, window_seconds=60)
    assert exc.value.status_code == 429


def test_distinct_users_behind_same_trusted_proxy_do_not_share_bucket():
    limiter = SlidingWindowRateLimiter()
    for _ in range(5):
        k1 = client_ip_key(_req("10.0.1.5", {"cf-connecting-ip": "198.51.100.10"}))
        limiter.check("test_scope", k1, limit=5, window_seconds=60)
    k2 = client_ip_key(_req("10.0.1.5", {"cf-connecting-ip": "198.51.100.20"}))
    remaining = limiter.check("test_scope", k2, limit=5, window_seconds=60)
    assert remaining == 4
