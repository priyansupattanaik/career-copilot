"""Liveness, readiness, and agent status."""
import asyncio
import json
import logging
import time
from typing import Any

import httpx
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.agents.providers.common import extract_message_content
from app.agents.providers.nvidia_client import nemotron_json_options
from app.agents.registry import agents_status
from app.core.config import Settings, get_settings
from app.database.client import clear_probe_cache, database_probe

router = APIRouter()
logger = logging.getLogger(__name__)

@router.get("/health/live")
def health_live(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Process liveness only — no database/storage network I/O.

    Used by local ``npm run dev`` readiness waits so a slow remote probe cannot
    block starting the frontend after uvicorn is already up.
    """
    return {
        "status": "ok",
        "service": settings.app_name,
        "live": True,
    }


@router.get("/health")
def health(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """App health with bounded dependency probes (never hangs indefinitely)."""
    status = agents_status(settings)
    # Concurrent probes + 5s timeout (was 3s sequential)
    probe = database_probe(settings, timeout_seconds=5.0)
    probe_status = probe.get("status") or "unreachable"
    overall = "ok" if probe_status == "reachable" else "degraded"
    return {
        "status": overall,
        "service": settings.app_name,
        "database_engine": "supabase",
        "storage_engine": probe.get("storage_engine")
        or ("supabase_storage" if settings.supabase_storage_configured else "unconfigured"),
        "database_configured": settings.database_configured,
        "storage_configured": settings.storage_configured,
        "supabase_url": settings.resolved_supabase_url or None,
        "nvidia_configured": settings.nvidia_configured,
        "groq_configured": settings.groq_configured,
        "agent_count": status["agent_count"],
        "agents_ready": status["ready_count"],
        "llm_agents_configured": status["llm_configured_agent_count"],
        "database_status": probe["database_status"],
        "storage_status": probe["storage_status"],
        "probe_status": probe_status,
        "database_error": probe.get("database_error"),
        "storage_error": probe.get("storage_error"),
    }


@router.get("/health/ready", response_model=None)
def health_ready(settings: Settings = Depends(get_settings)) -> dict[str, Any] | JSONResponse:
    """Database readiness, separate from liveness, with no infrastructure detail.

    The response carries a state name only. It never includes a host, a key, a
    provider name or a driver error, so it is safe for a public probe.
    """
    if not settings.database_configured:
        payload = {"status": "not_ready", "live": True, "database": "not_configured"}
        return JSONResponse(status_code=503, content=payload)
    clear_probe_cache()
    probe = database_probe(settings, timeout_seconds=3.0)
    reachable = probe.get("database_status") in {"reachable", "ok"}
    payload = {
        "status": "ready" if reachable else "not_ready",
        "live": True,
        "database": "ready" if reachable else "unavailable",
    }
    if not reachable:
        return JSONResponse(status_code=503, content=payload)
    return payload


@router.get("/agents/status")
def agent_status(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Public agent inventory + configuration readiness (no secrets)."""
    return agents_status(settings)


@router.get("/health/database")
def health_database(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Deep dependency probe with bounded timeouts (ops / diagnostics)."""
    return database_probe(settings, timeout_seconds=5.0)


@router.get("/agents/probe")
async def agent_probe(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Live connectivity probe for configured AI providers (never exposes keys)."""

    results: dict[str, Any] = {}

    async def _ping_chat(name: str, configured: bool, base_url: str, api_key: str, model: str) -> dict[str, Any]:
        if not configured:
            return {"configured": False, "status": "unconfigured", "model": model or None}
        started = time.perf_counter()
        url = f"{base_url.rstrip('/')}/chat/completions"
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": 'Return only the JSON object {"result":"ready"}.'}],
            "response_format": {"type": "json_object"},
            "max_tokens": 160,
            **(nemotron_json_options(model) if name == "nvidia" else {}),
            "temperature": 0,
        }
        headers = {"Authorization": f"Bearer {api_key.strip()}", "Content-Type": "application/json"}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(8.0)) as client:
                resp = await client.post(url, headers=headers, json=payload)
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            if resp.status_code == 200:
                try:
                    message = extract_message_content(resp.json())
                    valid = json.loads(message) == {"result": "ready"}
                except (TypeError, ValueError, KeyError, AttributeError):
                    valid = False
                if not valid:
                    return {"configured": True, "status": "error", "http_status": 200,
                            "error": "invalid_completion", "model": model, "latency_ms": elapsed_ms}
                return {"configured": True, "status": "ok", "http_status": 200, "model": model, "latency_ms": elapsed_ms}
            return {"configured": True, "status": "error", "http_status": resp.status_code, "model": model, "latency_ms": elapsed_ms}
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
            return {"configured": True, "status": "error", "error": type(exc).__name__, "model": model, "latency_ms": elapsed_ms}

    results["groq_llm"], results["nvidia_llm"] = await asyncio.gather(
        _ping_chat("groq", settings.groq_configured, settings.groq_base_url, settings.groq_api_key, settings.groq_model),
        _ping_chat("nvidia", settings.nvidia_configured, settings.nvidia_base_url, settings.nvidia_api_key, settings.nvidia_model),
    )
    results["voice_tts"] = {
        "configured": settings.interviewer_tts_configured and bool(getattr(settings, "ai_voice_tts_enabled", False)),
        "enabled": bool(getattr(settings, "ai_voice_tts_enabled", False)),
        "providers": {
            "groq_orpheus": settings.groq_tts_configured,
            "nvidia_magpie": settings.nvidia_tts_configured,
            "fish_audio": settings.fish_audio_configured,
        },
    }
    results["voice_stt"] = {
        "configured": settings.groq_configured and bool(getattr(settings, "ai_voice_stt_enabled", False)),
        "enabled": bool(getattr(settings, "ai_voice_stt_enabled", False)),
        "model": "whisper-large-v3-turbo",
    }
    results["youtube_api"] = {
        "configured": settings.youtube_configured,
    }
    overall_ok = any(
        results[k].get("status") == "ok" for k in ("groq_llm", "nvidia_llm")
    )
    return {
        "status": "ok" if overall_ok else "degraded",
        "preferred_provider": settings.llm_provider,
        "providers": results,
    }
