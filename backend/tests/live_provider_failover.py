"""Opt-in, isolated live integration check. Never import this from the web server.

Run from backend with python tests/live_provider_failover.py --live.
Creates and removes one synthetic user. Only Groq failure responses are simulated.
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import sys
from unittest.mock import patch

import httpx

from app.agents.providers.routing import preferred_llm_providers
from app.main import app, settings


async def exercise(client: httpx.AsyncClient, fault: int | None) -> None:
    created = await client.post(
        "/interviews",
        json={
            "mode": "technical",
            "target_role": "Backend Engineer",
            "topic": "Python",
            "difficulty": "intermediate",
            "question_count": 1,
        },
    )
    created.raise_for_status()
    session = created.json()["id"]
    original = httpx.AsyncHTTPTransport.handle_async_request
    calls: list[tuple[str, int]] = []
    groq = httpx.URL(settings.groq_base_url).host
    nvidia = httpx.URL(settings.nvidia_base_url).host

    async def observe(transport, request):
        host = request.url.host
        if host == groq and fault:
            calls.append(("groq", fault))
            return httpx.Response(fault, request=request)
        reply = await original(transport, request)
        if host in (groq, nvidia):
            calls.append(("groq" if host == groq else "nvidia", reply.status_code))
        return reply

    with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", observe):
        started = await client.post(f"/interviews/{session}/start")
    started.raise_for_status()
    data = started.json()
    expected = "nvidia" if fault else "groq"
    print(f"FAILOVER_CHECK fault={fault} calls={calls} provider={data.get('question_provider')}", flush=True)
    if not calls or calls[-1] != (expected, 200):
        raise RuntimeError("Missing live provider response")
    if fault and (calls[0] != ("groq", fault) or any(name != "nvidia" for name, _ in calls[1:])):
        raise RuntimeError("Unexpected failover order")
    if (
        data["question_provider"] != expected
        or data["fallback"]
        or not data["questions"][0]["question"].strip()
    ):
        raise RuntimeError("Missing generated interview question")


async def main() -> None:
    logging.disable(logging.CRITICAL)
    if preferred_llm_providers(settings) != ["groq", "nvidia"]:
        raise RuntimeError("Expected Groq primary and NVIDIA backup")
    settings.assert_production_ready()
    username = "quality" + secrets.token_hex(6)
    email = username + "@example.com"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://test.invalid/api/v1/"
    ) as client:
        signup = await client.post(
            "/auth/sign-up",
            json={
                "username": username,
                "email": email,
                "full_name": "Casey Example",
                "password": secrets.token_urlsafe(24) + "Ax5!",
            },
        )
        signup.raise_for_status()
        client.headers["Authorization"] = "Bearer " + signup.json()["access_token"]
        try:
            for fault in (None, 429, 503, None):
                await exercise(client, fault)
        finally:
            deleted = await client.request(
                "DELETE",
                "/account",
                json={
                    "confirmation": "DELETE MY ACCOUNT",
                    "email": email,
                },
            )
            if deleted.status_code != 204 or (await client.post("/auth/session")).status_code != 401:
                raise RuntimeError("Account cleanup failed")
            print("FAILOVER_CHECK cleanup=204 revoked=401", flush=True)
    print("FAILOVER_CHECK PASS", flush=True)


if __name__ == "__main__" and sys.argv[1:] == ["--live"]:
    asyncio.run(main())
