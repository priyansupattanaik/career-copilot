"""Authoritative publication policy and explicit allowlist projection for Community & public profiles.

Phase 3 corrections (see audit-output/community-phase-3/):

* COM-DAT-01 — ``target_role`` is an aspiration stored on ``public.profiles.target_role``.
  Owner-entered ``profiles.current_role`` is a separate Settings field and is not
  published. A current occupation is only ever published when the database derives
  it from exactly one owner-declared ``is_current`` experience row
  (``community_derived_current_role``); otherwise the field is ``None`` and the UI
  omits it.
* COM-SRCH-02 — :data:`SEARCHABLE_PUBLIC_FIELDS` is the single authoritative
  searchable-field contract. The FastAPI helper, the database predicate and the
  frontend placeholder all advertise exactly these four persisted fields. Fields that
  do not exist on ``public.profiles`` (headline, career_level, career_goal) are no
  longer presented as searchable.
"""

from __future__ import annotations

import base64
import hashlib
import json
from typing import Any
from urllib.parse import urlparse

#: The complete, authoritative set of searchable published fields.
#: Must stay identical to the concatenated expression in
#: ``community_search_profiles`` and ``idx_profiles_public_search_trgm``.
SEARCHABLE_PUBLIC_FIELDS: tuple[str, ...] = (
    "username",
    "full_name",
    "target_role",
    "location",
)

#: Fields a discovery card may serialise externally.
PUBLIC_CARD_FIELDS: tuple[str, ...] = (
    "username",
    "full_name",
    "avatar_url",
    "location",
    "target_role",
    "current_role",
)

#: Fields a public profile header may serialise externally.
PUBLIC_PROFILE_FIELDS: tuple[str, ...] = (
    "username",
    "full_name",
    "avatar_url",
    "bio",
    "location",
    "target_role",
    "current_role",
    "years_experience",
)

PUBLIC_SECTION_ALLOWLISTS: dict[str, tuple[str, ...]] = {
    "skills": ("name", "category", "level"),
    "experiences": ("company", "role", "start_date", "end_date", "is_current", "description", "highlights"),
    "projects": ("name", "description", "role", "technologies", "url"),
    "education": ("institution", "degree", "field_of_study", "start_date", "end_date"),
    "certifications": ("name", "issuer", "issue_date", "expiry_date", "credential_url"),
    "languages": ("language", "proficiency"),
    "links": ("label", "url"),
}

#: Never allowed to leave the API on a public response.
FORBIDDEN_PUBLIC_FIELDS: frozenset[str] = frozenset(
    {
        "id",
        "user_id",
        "avatar_path",
        "phone",
        "email",
        "password_hash",
        "auth_provider",
        "public_profile",
        "profile_visibility",
        "analytics_sharing",
        "resume_text",
        "raw_resume",
    }
)


def is_safe_public_http_url(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    text = value.strip()
    if not text:
        return False
    try:
        parsed = urlparse(text)
    except ValueError:
        return False
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc) and not parsed.username and not parsed.password


def is_publicly_safe_avatar_url(value: Any, avatar_path: Any = None) -> bool:
    """Whether an avatar destination may be published on a public surface.

    A backup-storage signed URL embeds both the object path and a bearer token in its
    query string. Publishing either would disclose private storage layout and hand out
    a credential, so those are refused and the UI falls back to neutral initials. Only
    a genuinely public, credential-free http(s) image URL is published.
    """
    if not is_safe_public_http_url(value):
        return False
    text = str(value).strip()
    lowered = text.lower()
    if "token=" in lowered:
        return False
    if "/storage/v1/object/" in lowered or "/object/sign/" in lowered:
        return False
    path = str(avatar_path or "").strip()
    if path and path in text:
        return False
    return True


def is_profile_published(
    privacy_row: dict[str, Any] | None,
    profile_row: dict[str, Any] | None,
) -> bool:
    """Fail-closed publication policy: valid username, public_profile is true, and visibility public."""
    if not profile_row or not str(profile_row.get("username") or "").strip():
        return False
    if not privacy_row:
        return False
    visibility = str(privacy_row.get("profile_visibility") or "").strip().lower()
    return privacy_row.get("public_profile") is True and visibility == "public"


def public_search_haystack(row: dict[str, Any]) -> str:
    """Case-folded concatenation of exactly the searchable published fields."""
    return " ".join(str(row.get(field) or "") for field in SEARCHABLE_PUBLIC_FIELDS).casefold()


def project_directory_card(row: dict[str, Any]) -> dict[str, Any]:
    """Explicit allowlist. ``current_role`` is only present when the database derived it."""
    card = {field: row.get(field) for field in PUBLIC_CARD_FIELDS}
    if not isinstance(card.get("username"), str) or not card["username"].strip():
        card["username"] = ""
    return card


def project_public_profile(row: dict[str, Any]) -> dict[str, Any]:
    return {field: row.get(field) for field in PUBLIC_PROFILE_FIELDS}


def project_public_sections(sections: dict[str, Any] | None) -> dict[str, list[dict[str, Any]]]:
    raw_sections = sections or {}
    projected: dict[str, list[dict[str, Any]]] = {}
    for key, allowed_fields in PUBLIC_SECTION_ALLOWLISTS.items():
        items = raw_sections.get(key) or []
        out_rows: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            row = {field: item.get(field) for field in allowed_fields}
            if key == "links" and not is_safe_public_http_url(row.get("url")):
                continue
            if key in {"projects", "certifications"}:
                url_key = "url" if key == "projects" else "credential_url"
                if row.get(url_key) and not is_safe_public_http_url(row.get(url_key)):
                    row[url_key] = None
            out_rows.append(row)
        projected[key] = out_rows
    return projected


def search_query_binding(needle: str) -> str:
    """Stable short digest binding a cursor to the query that produced it."""
    return hashlib.sha256(needle.casefold().encode("utf-8")).hexdigest()[:16]


def encode_search_cursor(rank_tier: int, full_name: str, username: str, query_binding: str) -> str:
    """Encode a keyset cursor.

    The payload deliberately carries no database identifier: ordering is
    (rank_tier, lower(full_name), lower(username)) and ``profiles_username_lower_unique``
    makes ``lower(username)`` a sufficient tiebreaker. The trailing digest binds the
    cursor to its originating query. Base64 is encoding, not confidentiality — the
    payload contains only a display name and an already-public username.
    """
    payload = json.dumps(
        [int(rank_tier), full_name.casefold(), username.casefold(), query_binding],
        separators=(",", ":"),
    ).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def decode_search_cursor(cursor: str | None) -> tuple[int, str, str, str] | None:
    """Return ``(tier, sort_name, sort_username, query_binding)`` or ``None`` if malformed."""
    if not cursor or not isinstance(cursor, str) or len(cursor) > 512:
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        data = json.loads(raw)
        if not isinstance(data, list) or len(data) != 4:
            return None
        tier, fname, uname, binding = data
        if isinstance(tier, bool) or not isinstance(tier, int) or tier < 0 or tier > 2:
            return None
        if not all(isinstance(value, str) for value in (fname, uname, binding)):
            return None
        return tier, fname, uname, binding
    except Exception:
        return None
