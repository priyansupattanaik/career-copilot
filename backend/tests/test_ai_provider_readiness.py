import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import BaseModel

from app.agents.providers import reliable
from app.agents.providers.nvidia_client import NvidiaClient
from app.api.routers.health import agent_probe
from app.core.errors import ApiError


class Ping(BaseModel):
    result: str


def config():
    return SimpleNamespace(
        nvidia_configured=True,
        nvidia_model="nvidia/nemotron-3.5-lightning-30b-a3b",
        nvidia_base_url="https://example.invalid",
        nvidia_api_key="fixture",
        nvidia_timeout_seconds=3,
        nvidia_max_retries=0,
        nvidia_temperature=0,
        groq_configured=False,
        groq_api_key="",
        groq_model="",
        groq_base_url="",
        llm_rpm_limit=60,
        llm_provider="nvidia",
        interviewer_tts_configured=False,
        groq_tts_configured=False,
        nvidia_tts_configured=False,
        fish_audio_configured=False,
        youtube_configured=False,
    )


@pytest.mark.anyio
async def test_nemotron_reserves_the_token_budget_for_json():
    def respond(request):
        data = json.loads(request.content)
        assert data["chat_template_kwargs"] == {"enable_thinking": False}
        assert data["max_tokens"] == 96
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"result":"ready"}'}}]})

    client = NvidiaClient(config(), transport=httpx.MockTransport(respond))
    result = await client.generate_structured(
        system_prompt="Return JSON", user_payload={}, schema_model=Ping, max_output_tokens=96
    )
    assert result.result == "ready"


@pytest.mark.anyio
@pytest.mark.parametrize("content", [None, "", "not json", "{}", '{"result":"ready"}'])
async def test_probe_requires_a_valid_reply(monkeypatch, content):
    async def post(self, *args, **kwargs):
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    result = await agent_probe(config())
    assert result["status"] == ("ok" if content == '{"result":"ready"}' else "degraded")


@pytest.mark.anyio
async def test_slow_primary_leaves_time_for_failover(monkeypatch):
    import asyncio

    async def stalled(self, **kwargs):
        await asyncio.sleep(1)
        return Ping(result="late")

    async def backup(self, **kwargs):
        return Ping(result="ready")

    cfg = config()
    cfg.groq_configured = True
    monkeypatch.setattr(reliable.NvidiaClient, "generate_structured", stalled)
    monkeypatch.setattr(reliable.GroqClient, "generate_structured", backup)
    answer, provider = await asyncio.wait_for(
        reliable.generate_structured_with_failover(
            cfg,
            system_prompt="Return JSON",
            user_payload={},
            schema_model=Ping,
            attempts_per_provider=1,
            timeout_seconds=0.4,
        ),
        timeout=0.5,
    )
    assert provider == "groq"
    assert answer.result == "ready"


@pytest.mark.anyio
async def test_rate_limit_switches_providers_without_retrying(monkeypatch):
    cfg = config()
    cfg.groq_configured = True
    limited = AsyncMock(side_effect=ApiError(429, "rate_limited", "Try later"))
    backup = AsyncMock(return_value=Ping(result="ready"))
    monkeypatch.setattr(reliable.NvidiaClient, "generate_structured", limited)
    monkeypatch.setattr(reliable.GroqClient, "generate_structured", backup)
    answer, provider = await reliable.generate_structured_with_failover(
        cfg,
        system_prompt="Return JSON",
        user_payload={},
        schema_model=Ping,
    )
    limited.assert_awaited_once()
    backup.assert_awaited_once()
    assert provider == "groq"
    assert answer.result == "ready"
