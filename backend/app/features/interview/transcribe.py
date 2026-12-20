"""
Groq Whisper transcription for mock-interview answers.

Keeps filler words (um, uh, like, you know) so coaching can hear how the
candidate actually spoke. Caller falls back to browser SpeechRecognition.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)

GROQ_STT_MODEL = "whisper-large-v3-turbo"
MAX_AUDIO_BYTES = 8 * 1024 * 1024
ALLOWED_AUDIO_EXTENSIONS = {"flac", "mp3", "mpga", "m4a", "mpeg", "ogg", "wav", "webm"}
VERBATIM_PROMPT = (
    "This is a spoken mock job interview. Transcribe the candidate verbatim, "
    "including filler words such as um, uh, uhm, er, ah, like, you know, I mean, "
    "sort of, kind of, and false starts. Do not clean up, paraphrase, or omit fillers."
)


def groq_stt_configured(settings: Settings) -> bool:
    if not getattr(settings, "ai_voice_stt_enabled", False):
        return False
    return bool(getattr(settings, "groq_configured", False))


def transcribe_audio(
    settings: Settings,
    audio_bytes: bytes,
    *,
    filename: str = "answer.webm",
    content_type: str = "audio/webm",
    duration_seconds: int = 10,
) -> str:
    """Return a verbatim transcript. Raises RuntimeError or ValueError on invalid input/provider failure."""
    payload = audio_bytes or b""
    if len(payload) < 32:
        raise ValueError("Audio is empty")
    if len(payload) > MAX_AUDIO_BYTES:
        raise ValueError("Audio is too large to transcribe")
    ext = (filename or "answer.webm").rsplit(".", 1)[-1].casefold()
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise ValueError(f"Unsupported audio format: .{ext}")
    if not groq_stt_configured(settings):
        raise RuntimeError("Speech transcription is not configured")
    from app.agents.providers.rate_limit import get_canary_budget_guard, get_daily_usage_guard

    billable_secs = max(10, int(duration_seconds or 10))
    daily_guard = get_daily_usage_guard()
    if getattr(settings, "supabase_storage_configured", False):
        daily_guard.configure_remote(
            supabase_url=settings.resolved_supabase_url,
            supabase_key=settings.supabase_server_key,
            storage_bucket=settings.supabase_storage_bucket,
                fail_open=not getattr(settings, "is_production", False),
        )
    daily_guard.reserve_stage4_metric(
        metric="stt_seconds",
        amount=billable_secs,
        max_amount=int(getattr(settings, "ai_daily_stt_seconds_limit", 1_800) or 1_800),
        estimated_usd_delta=(billable_secs / 3600.0) * 0.04,
        max_usd=float(getattr(settings, "ai_daily_usd_limit", 1.00) or 1.00),
    )
    if getattr(settings, "ai_canary_budget_enabled", False):
        guard = get_canary_budget_guard(str(getattr(settings, "ai_canary_epoch", "") or "default"))
        if getattr(settings, "supabase_storage_configured", False):
            guard.configure_remote(
                supabase_url=settings.resolved_supabase_url,
                supabase_key=settings.supabase_server_key,
                storage_bucket=settings.supabase_storage_bucket,
            )
        guard.reserve_stage4_metric(
            metric="stt_seconds",
            amount=billable_secs,
            max_amount=int(getattr(settings, "ai_canary_max_stt_seconds", 120) or 120),
            estimated_usd_delta=(billable_secs / 3600.0) * 0.04,
            max_usd=float(getattr(settings, "ai_canary_max_usd", 0.015) or 0.015),
        )

    base = (settings.groq_base_url or "").rstrip("/")
    url = f"{base}/audio/transcriptions"
    timeout = float(getattr(settings, "groq_timeout_seconds", 45) or 45)
    headers: dict[str, str] = {}
    if settings.groq_api_key:
        headers["Authorization"] = f"Bearer {settings.groq_api_key.strip()}"

    files: dict[str, Any] = {
        "file": (filename or "answer.webm", payload, content_type or "application/octet-stream"),
    }
    data = {
        "model": GROQ_STT_MODEL,
        "language": "en",
        "temperature": "0",
        "response_format": "json",
        "prompt": VERBATIM_PROMPT,
    }

    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(url, headers=headers, files=files, data=data)
    except httpx.TimeoutException as exc:
        logger.warning("Groq Whisper timeout after %ss", timeout)
        raise RuntimeError("Speech transcription timed out") from exc
    except httpx.HTTPError as exc:
        logger.warning("Groq Whisper network error: %s", type(exc).__name__)
        raise RuntimeError("Speech transcription network error") from exc

    if response.status_code in {401, 403}:
        raise RuntimeError("Speech transcription authentication failed — check GROQ_API_KEY")
    if response.status_code == 429:
        raise RuntimeError("Speech transcription is rate limited. Try again in a moment.")
    if response.status_code >= 400:
        logger.warning("Groq Whisper failed status=%s", response.status_code)
        raise RuntimeError(f"Speech transcription failed ({response.status_code})")

    try:
        body = response.json()
    except ValueError as exc:
        raise RuntimeError("Speech transcription returned unreadable JSON") from exc
    text = str((body or {}).get("text") or "").strip()
    if not text:
        raise RuntimeError("Speech transcription returned empty text")
    return text
