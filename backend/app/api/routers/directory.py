"""Usernames and public profiles."""
import logging
import hashlib
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response

from app.api.schemas import (
    UsernameChange,
)
from app.api.support import (
    ensure_profile_row,
)
from app.core.config import Settings, get_settings
from app.core.errors import ApiError
from app.database.client import database_client
from app.database.repository import (
    client_for,
    recalculate_completion,
    write_activity,
)
from app.features.auth.service import (
    CurrentUser,
    get_current_user,
)
from app.features.auth.username import change_username, normalize_username, validate_username
from app.features.community.rate_limit import client_ip_key, community_rate_limiter
from app.features.community.visibility import (
    decode_search_cursor,
    encode_search_cursor,
    is_profile_published,
    is_publicly_safe_avatar_url,
    project_directory_card,
    project_public_profile,
    project_public_sections,
    public_search_haystack,
    search_query_binding,
)
from app.features.profile.avatars import (
    attach_avatar_url,
)

router = APIRouter()
logger = logging.getLogger(__name__)

@router.get("/profile/username/availability")
def username_availability(
    username: str = Query(..., min_length=3, max_length=30),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    try:
        normalized = validate_username(username)
    except ValueError as exc:
        return {"username": normalize_username(username), "available": False, "reason": str(exc)}
    rows = (
        client_for(settings, user).table("profiles").select("id").ilike("username", normalized).limit(1).execute().data
        or []
    )
    available = not rows or str(rows[0].get("id")) == str(user.id)
    return {"username": normalized, "available": available, "reason": None if available else "Username is already taken."}


@router.patch("/profile/username")
def update_profile_username(
    payload: UsernameChange,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    ensure_profile_row(client, user)
    try:
        username = change_username(client, str(user.id), payload.username)
    except ValueError as exc:
        raise ApiError(400, "invalid_username", str(exc)) from None
    write_activity(client, user, "username_updated", f"Username changed to @{username}", "profile", str(user.id))
    profile = recalculate_completion(client, user)
    return {"username": username, "profile": attach_avatar_url(profile, client, settings)}


@router.get("/public/username-availability")
def public_username_availability(
    request: Request,
    username: str = Query(..., min_length=3, max_length=30),
    settings: Settings = Depends(get_settings),
):
    community_rate_limiter.check("username_availability", client_ip_key(request), limit=30, window_seconds=60)
    try:
        normalized = validate_username(username)
    except ValueError as exc:
        return {"username": normalize_username(username), "available": False, "reason": str(exc), "suggestions": []}
    rows = database_client(settings).table("profiles").select("id").ilike("username", normalized).limit(1).execute().data or []
    suggestions = [] if not rows else [f"{normalized}_{suffix}"[:30] for suffix in (1, 2, 3)]
    return {"username": normalized, "available": not rows, "reason": None if not rows else "Username is already taken.", "suggestions": suggestions}


def public_profile_search_needle(raw: str) -> str:
    """Normalize a community search. Leading @ is stripped because stored usernames never include it."""
    cleaned = " ".join((raw or "").split()).casefold()
    if cleaned.startswith("@"):
        cleaned = cleaned[1:].lstrip()
    return cleaned


def public_profile_directory_cards(
    rows: list[dict[str, Any]],
    needle: str,
    limit: int,
) -> list[dict[str, Any]]:
    """Return published public identity cards matching all whitespace-separated tokens.

    Searches exactly SEARCHABLE_PUBLIC_FIELDS — the same four persisted fields the
    database predicate searches (COM-SRCH-02 parity).
    """
    cleaned = public_profile_search_needle(needle)
    if len(cleaned) < 2:
        return []
    tokens = [tok for tok in cleaned.split(" ") if tok]
    if not tokens:
        return []
    matches: list[tuple[tuple[int, str, str], dict[str, Any]]] = []
    for row in rows:
        username = str(row.get("username") or "").strip()
        if not username:
            continue
        if not is_profile_published(
            {
                "public_profile": row.get("public_profile"),
                "profile_visibility": row.get("profile_visibility") or ("public" if row.get("public_profile") is True else "private"),
            },
            row,
        ):
            continue
        haystack = public_search_haystack(row)
        if not all(tok in haystack for tok in tokens):
            continue
        full_name_cf = str(row.get("full_name") or "").casefold()
        uname_cf = username.casefold()
        tier = 0 if uname_cf == cleaned else (1 if full_name_cf == cleaned else 2)
        matches.append(((tier, full_name_cf, uname_cf), project_directory_card(row)))
    matches.sort(key=lambda item: item[0])
    return [card for _, card in matches[:limit]]




def _lookup_published_avatar_path(client: Any, username: str) -> str | None:
    """Fallback lookup of profiles.avatar_path AFTER community_get_public_profile confirms publication."""
    try:
        rows = (
            client.table("profiles")
            .select("avatar_path")
            .eq("username", username)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            val = str(rows[0].get("avatar_path") or "").strip()
            return val or None
    except Exception:
        return None
    return None

def _public_avatar_url(
    request: Request,
    settings: Settings,
    username: Any,
    avatar_path: Any,
) -> str | None:
    """Build a safe, token-free public avatar proxy URL for an explicitly published profile."""
    raw_user = str(username or "").strip().lower()
    raw_path = str(avatar_path or "").strip()
    if not raw_user or not raw_path:
        return None
    base = (getattr(settings, "public_api_base_url", None) or "").strip().rstrip("/")
    if not base:
        base = str(request.base_url).rstrip("/")
    prefix = (getattr(settings, "api_v1_prefix", "/api/v1") or "/api/v1").rstrip("/")
    version = hashlib.sha256(raw_path.encode("utf-8")).hexdigest()[:10]
    return f"{base}{prefix}/public/profiles/{raw_user}/avatar?v={version}"


def _detect_public_avatar_mime(raw: bytes, avatar_path: str) -> str:
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if raw[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    lowered = avatar_path.lower()
    if lowered.endswith(".png"):
        return "image/png"
    if lowered.endswith(".webp"):
        return "image/webp"
    return "image/jpeg"


@router.get("/public/profiles/search")
def search_public_profiles(
    request: Request,
    response: Response,
    q: str = Query(..., min_length=2, max_length=80),
    limit: int = Query(20, ge=1, le=50),
    cursor: str | None = Query(default=None, max_length=512),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Search explicitly published profiles with auth, rate limits, and keyset cursor pagination."""
    response.headers["Cache-Control"] = "no-store"
    community_rate_limiter.check("community_search", str(user.id), limit=30, window_seconds=60)
    needle = public_profile_search_needle(q)
    if len(needle) < 2:
        return {"items": [], "next_cursor": None, "has_more": False}

    binding = search_query_binding(needle)
    decoded_cursor = None
    if cursor:
        decoded_cursor = decode_search_cursor(cursor)
        if decoded_cursor is None:
            raise ApiError(400, "invalid_cursor", "Invalid pagination cursor.")
        if decoded_cursor[3] != binding:
            # A cursor is only meaningful for the query that produced it.
            raise ApiError(400, "cursor_query_mismatch", "This pagination cursor belongs to a different search.")

    rpc_payload: dict[str, Any] = {"p_query": needle, "p_limit": limit}
    if decoded_cursor is not None:
        tier, cname, cuser, _binding = decoded_cursor
        rpc_payload.update({
            "p_cursor_tier": tier,
            "p_cursor_name": cname,
            "p_cursor_username": cuser,
        })

    client = database_client(settings)
    raw_rows = client.rpc("community_search_profiles", rpc_payload) or []
    if not isinstance(raw_rows, list):
        raw_rows = []

    has_more = len(raw_rows) > limit
    page_rows = raw_rows[:limit]
    items: list[dict[str, Any]] = []
    for row in page_rows:
        enriched = dict(row)
        # No avatar signing is performed for a public card: a private-storage signed
        # URL embeds the object path and a bearer token, so it is never published.
        # Only an already-public avatar_url survives; otherwise neutral initials.
        if not is_publicly_safe_avatar_url(enriched.get("avatar_url"), enriched.get("avatar_path")):
            enriched["avatar_url"] = _public_avatar_url(
                request, settings, enriched.get("username"), enriched.get("avatar_path")
            )
        items.append(project_directory_card(enriched))

    next_cursor = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_search_cursor(
            int(last.get("rank_tier", 2)),
            str(last.get("full_name") or ""),
            str(last.get("username") or ""),
            binding,
        )

    return {"items": items, "next_cursor": next_cursor, "has_more": has_more}


@router.get("/public/profiles/{username}")
def public_profile(
    username: str,
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
):
    response.headers["Cache-Control"] = "no-store"
    community_rate_limiter.check("public_profile_detail", client_ip_key(request), limit=60, window_seconds=60)
    try:
        normalized = validate_username(username)
    except ValueError:
        raise ApiError(404, "profile_not_found", "Public profile not found.") from None

    client = database_client(settings)
    payload = client.rpc("community_get_public_profile", {"p_username": normalized})
    if not isinstance(payload, dict) or not isinstance(payload.get("profile"), dict):
        raise ApiError(404, "profile_not_found", "Public profile not found.")

    profile = dict(payload["profile"])
    # Same rule as the directory: a signed private-storage URL is never published.
    avatar_path = str(profile.get("avatar_path") or "").strip() or None
    if not avatar_path and not is_publicly_safe_avatar_url(profile.get("avatar_url"), None):
        avatar_path = _lookup_published_avatar_path(client, normalized)
    if not is_publicly_safe_avatar_url(profile.get("avatar_url"), avatar_path):
        profile["avatar_url"] = _public_avatar_url(
            request, settings, profile.get("username") or normalized, avatar_path
        )

    return {
        "profile": project_public_profile(profile),
        "sections": project_public_sections(payload.get("sections")),
    }


@router.get("/public/profiles/{username}/avatar")
def public_profile_avatar(
    username: str,
    request: Request,
    settings: Settings = Depends(get_settings),
):
    """Stream the avatar image of an explicitly published profile without leaking storage paths or tokens."""
    community_rate_limiter.check("public_profile_avatar", client_ip_key(request), limit=120, window_seconds=60)
    try:
        normalized = validate_username(username)
    except ValueError:
        raise ApiError(404, "avatar_not_found", "Avatar not found.") from None

    client = database_client(settings)
    payload = client.rpc("community_get_public_profile", {"p_username": normalized})
    if not isinstance(payload, dict) or not isinstance(payload.get("profile"), dict):
        raise ApiError(404, "avatar_not_found", "Avatar not found.")

    avatar_path = str(payload["profile"].get("avatar_path") or "").strip()
    if not avatar_path:
        avatar_path = _lookup_published_avatar_path(client, normalized) or ""
    if not avatar_path:
        raise ApiError(404, "avatar_not_found", "Avatar not found.")

    try:
        raw = client.storage.from_(settings.avatar_bucket).download(avatar_path)
    except Exception:
        raise ApiError(404, "avatar_not_found", "Avatar not found.") from None

    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise ApiError(404, "avatar_not_found", "Avatar not found.")

    raw_bytes = bytes(raw)
    mime = _detect_public_avatar_mime(raw_bytes, avatar_path)
    return Response(
        content=raw_bytes,
        media_type=mime,
        headers={
            "Cache-Control": "public, max-age=300",
            "X-Content-Type-Options": "nosniff",
        },
    )
