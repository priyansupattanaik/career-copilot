"""Shared HTTP helpers used by more than one route module."""
import logging
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import unquote, urlparse

from fastapi import UploadFile

from app.core.config import Settings
from app.core.errors import ApiError
from app.features.auth.service import CurrentUser
from app.features.document_parsing.pipeline import parse_document_bytes
from app.features.document_parsing.service import (
    infer_resume_title,
    safe_filename,
    sha256_bytes,
    validate_document,
)
from app.features.profile.agent.normalize import normalize_date_value

logger = logging.getLogger(__name__)


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _title_from_upload_filename(filename: str | None, profile_name: str) -> str:
    """Name an uploaded resume from its file, not the signed-in account."""
    name = (filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    stem = name
    for ext in (".pdf", ".docx", ".txt"):
        if stem.lower().endswith(ext):
            stem = stem[: -len(ext)]
            break
    cleaned = " ".join(stem.replace("_", " ").replace("-", " ").split())
    if not cleaned or cleaned.casefold() in {"document", "resume"}:
        if profile_name:
            return f"{profile_name} Resume"[:200]
        return infer_resume_title(filename)
    if cleaned.islower():
        cleaned = cleaned.title()
    return cleaned[:200]


async def _extract_resume_content(
    content: bytes, filename: str, declared_mime: str | None, settings: Settings
) -> tuple[str, dict[str, Any]]:
    """Parse resume with pypdf (and optional fast PDF backends) + section map (no source-block payload)."""
    mime = validate_document(filename or "document", declared_mime, content, settings.document_max_bytes)
    return await parse_document_bytes(content, mime_type=mime, settings=settings)


def ensure_preference_row(client, table: str, user_id: str) -> dict[str, Any]:
    """Return a candidate preference row, repairing legacy users missing defaults."""
    rows = (
        client.table(table)
        .select("*")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return rows[0]
    defaults: dict[str, Any] = {"user_id": user_id}
    if table == "notification_preferences":
        defaults.update(dict(NEW_ACCOUNT_NOTIFICATION_DEFAULTS))
    created = client.table(table).upsert(defaults).execute().data or []
    if created:
        return created[0]
    # A concurrent request may have inserted the row between our read and upsert; re-read it.
    rows = (
        client.table(table)
        .select("*")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return rows[0]
    raise ApiError(500, "preferences_unavailable", "Candidate preferences could not be loaded.")


def _normalize_token(value: str) -> str:
    return " ".join(value.strip().lower().split())


# Destination aliases accepted on project create/patch. Only ``url`` is persisted.
_PROJECT_URL_GROUPS: tuple[tuple[str, ...], ...] = (
    ("url",),
    ("live_url", "liveUrl", "live", "demo_url"),
    ("github_url", "githubUrl", "github"),
)


def _collapse_project_destination(data: dict[str, Any]) -> None:
    """Resolve at most one project destination onto ``url``.

    ``candidate_projects`` stores a single ``url``. An explicitly supplied ``url``
    wins. Otherwise the first present live alias wins (``live_url``, ``liveUrl``,
    ``live``, ``demo_url``), then the first present GitHub alias (``github_url``,
    ``githubUrl``, ``github``). Remaining aliases are removed and are not written.

    A blank or null winning field clears ``url``. When no destination field is
    present, ``url`` is left unset so a patch does not clear a stored destination.
    Every non-blank supplied destination is validated, including aliases that lose
    precedence, so an unsafe value is never silently ignored.
    """
    alias_keys = [key for group in _PROJECT_URL_GROUPS for key in group]
    for key in alias_keys:
        if key not in data or data.get(key) is None:
            continue
        text = str(data.get(key) or "").strip()
        if text:
            validate_safe_http_url(text, code="invalid_project_url")
    winner: str | None = None
    for group in _PROJECT_URL_GROUPS:
        for key in group:
            if key in data:
                winner = key
                break
        if winner is not None:
            break
    raw = None if winner is None else data.get(winner)
    for key in alias_keys:
        if key != "url":
            data.pop(key, None)
    if winner is None:
        data.pop("url", None)
        return
    text = "" if raw is None else str(raw).strip()
    data["url"] = validate_safe_http_url(text, code="invalid_project_url") if text else None


_UNSAFE_URL_SCHEMES = ("javascript:", "data:", "file:", "vbscript:")


def _url_has_forbidden_chars(value: str) -> bool:
    return any(ord(ch) < 32 or ord(ch) == 127 or ch.isspace() for ch in value)


def validate_safe_http_url(raw_url: str, *, code: str = "invalid_link_url", max_len: int = 500) -> str:
    """Validate an external profile/project URL: http/https only, no credentials, no obscured schemes."""
    cleaned = str(raw_url or "").strip()
    if not cleaned or len(cleaned) > max_len:
        raise ApiError(400, code, f"URL must be between 1 and {max_len} characters.")
    if _url_has_forbidden_chars(cleaned):
        raise ApiError(400, code, "URL contains invalid whitespace or control characters.")
    decoded = unquote(cleaned)
    if _url_has_forbidden_chars(decoded):
        raise ApiError(400, code, "URL contains invalid whitespace or control characters.")
    compact = "".join(decoded.split()).lower()
    if compact.startswith(_UNSAFE_URL_SCHEMES):
        raise ApiError(400, code, "URL must use http:// or https:// with a valid host.")
    parsed = urlparse(cleaned)
    decoded_parsed = urlparse(decoded)
    scheme = (parsed.scheme or "").lower()
    decoded_scheme = (decoded_parsed.scheme or "").lower()
    if scheme not in {"http", "https"} or decoded_scheme not in {"http", "https"} or not parsed.netloc:
        raise ApiError(400, code, "URL must use http:// or https:// with a valid host.")
    if (
        parsed.username is not None
        or parsed.password is not None
        or decoded_parsed.username is not None
        or decoded_parsed.password is not None
        or "@" in parsed.netloc
        or "@" in decoded_parsed.netloc
    ):
        raise ApiError(400, code, "URLs with embedded credentials are not allowed.")
    return cleaned


NEW_ACCOUNT_NOTIFICATION_DEFAULTS: dict[str, Any] = {
    "email_alerts": False,
    "job_recommendations": False,
    "interview_reminders": False,
    "job_alerts": False,
    "learning_reminders": False,
    "product_updates": False,
    "email_frequency": "never",
}


def notification_preferences_for_new_account(user_id: str) -> dict[str, Any]:
    """Opt-out record for a new account. Does not describe a live delivery service."""
    return {"user_id": user_id, **NEW_ACCOUNT_NOTIFICATION_DEFAULTS}


def profile_patch_values(payload) -> dict[str, Any]:
    """Fields the client actually sent. Blank text clears. Username is never cleared here."""
    values = payload.model_dump(exclude_unset=True)
    if "username" in values:
        raw_username = values.pop("username")
        if raw_username is not None and str(raw_username).strip():
            values["username"] = str(raw_username).strip()
    for key, value in list(values.items()):
        if isinstance(value, str):
            values[key] = value.strip() or None
    return values


NOTIFICATION_WRITABLE_FIELDS = frozenset({
    "email_alerts",
    "job_recommendations",
    "interview_reminders",
    "job_alerts",
    "learning_reminders",
    "product_updates",
    "email_frequency",
})


def notification_patch_values(payload) -> dict[str, Any]:
    """Only fields present on the request. Omitted and null fields must not reset stored preferences."""
    incoming = payload.model_dump(exclude_unset=True)
    return {
        key: value
        for key, value in incoming.items()
        if key in NOTIFICATION_WRITABLE_FIELDS and value is not None
    }


def preference_patch_values(payload) -> dict[str, Any]:
    """Career-preference write values.

    ``salary_max`` is a legacy ceiling that the public editor does not expose, so
    an unrelated save must not wipe it. It is only written when the caller named
    it explicitly (an explicit null clears it).
    """
    values = payload.model_dump(exclude={"salary_max"})
    if "salary_max" in payload.model_fields_set:
        values["salary_max"] = payload.salary_max
    return values


PRIVACY_WRITABLE_FIELDS = frozenset({
    "camera_permission",
    "microphone_permission",
    "recording_retention_days",
    "resume_processing_consent",
    "job_recommendation_consent",
    "public_profile",
    "profile_visibility",
    "analytics_sharing",
})


def privacy_patch_values(payload, existing: dict[str, Any] | None = None) -> dict[str, Any]:
    """Privacy write values that preserve stored preferences the caller omitted.

    Publication is fail-closed: a public request becomes published only when the
    resulting state is ``profile_visibility == "public"`` and ``public_profile`` was
    not explicitly denied. Any other visibility forces ``public_profile = False``.
    Saving an unrelated control never changes publication state.
    """
    stored = existing or {}
    incoming = payload.model_dump(exclude_unset=True)
    patch = {
        key: value
        for key, value in incoming.items()
        if key in PRIVACY_WRITABLE_FIELDS and not (key == "public_profile" and value is None)
    }
    touches_publication = "profile_visibility" in patch or "public_profile" in patch
    if touches_publication:
        visibility = patch.get("profile_visibility", stored.get("profile_visibility") or "private")
        if visibility == "public":
            denied = patch.get("public_profile") is False
            patch["public_profile"] = not denied
            if denied:
                patch["profile_visibility"] = "private"
        else:
            patch["public_profile"] = False
    return patch


def stored_value_matches(saved: Any, expected: Any) -> bool:
    if saved == expected:
        return True
    if expected is None:
        return saved in (None, "")
    if isinstance(expected, bool) or isinstance(saved, bool):
        return False
    try:
        if isinstance(expected, (int, float)) and saved is not None and not isinstance(saved, bool):
            return float(saved) == float(expected)
    except (TypeError, ValueError):
        return False
    return False


def _prepare_candidate_payload(
    resource: str, payload: dict[str, Any], *, require_core: bool
) -> dict[str, Any]:
    data = {key: value for key, value in payload.items() if key not in {"user_id", "id"}}
    if resource == "skills":
        if "name" in data or require_core:
            name = str(data.get("name") or "").strip()
            if not name:
                raise ApiError(400, "invalid_skill", "Skill name is required.")
            data["name"] = name
            data["normalized_name"] = _normalize_token(str(data.get("normalized_name") or name))
    elif resource == "languages":
        if "language" in data or require_core:
            language = str(data.get("language") or "").strip()
            if not language:
                raise ApiError(400, "invalid_language", "Language is required.")
            data["language"] = language
            data["normalized_language"] = _normalize_token(str(data.get("normalized_language") or language))
    elif resource == "experiences" and require_core:
        if not str(data.get("company_name") or "").strip() or not str(data.get("role_title") or "").strip():
            raise ApiError(400, "invalid_experience", "Company name and role title are required.")
    if resource == "experiences":
        for key in ("start_date", "end_date"):
            if key in data and data[key] not in (None, ""):
                normalized = normalize_date_value(data[key])
                if normalized is None:
                    raise ApiError(400, "invalid_experience_date", "Experience dates must use YYYY-MM-DD format.")
                data[key] = normalized
        if data.get("is_current"):
            data["end_date"] = None
        if data.get("start_date") and data.get("end_date") and data["end_date"] < data["start_date"]:
            raise ApiError(400, "invalid_experience_date", "Experience end date cannot be before start date.")
    elif resource == "education" and require_core:
        if not str(data.get("institution") or "").strip():
            raise ApiError(400, "invalid_education", "Institution is required.")
    elif resource == "projects":
        # Title is required for new projects; patch may update only URLs.
        if require_core and not str(data.get("title") or "").strip():
            raise ApiError(400, "invalid_project", "Project title is required.")
        if "title" in data:
            title = str(data.get("title") or "").strip()
            if not title and require_core:
                raise ApiError(400, "invalid_project", "Project title is required.")
            if title:
                if len(title) > 200:
                    raise ApiError(400, "invalid_project", "Project title must be 200 characters or fewer.")
                data["title"] = title
        # One persisted destination: candidate_projects.url.
        # Precedence: explicit url, then live aliases, then GitHub aliases.
        # Aliases are compatibility input only and are not stored as extra columns.
        _collapse_project_destination(data)
        # Description / role optional but trimmed and length-limited
        for key, max_len in (("description", 4000), ("role", 160)):
            if key in data and data[key] is not None:
                val = str(data[key] or "").strip()
                if not val:
                    data[key] = None
                else:
                    if len(val) > max_len:
                        raise ApiError(400, "invalid_project", f"{key} must be {max_len} characters or fewer.")
                    data[key] = val
    elif resource == "certifications":
        if "credential_url" in data:
            raw = str(data.get("credential_url") or "").strip()
            data["credential_url"] = (
                validate_safe_http_url(raw, code="invalid_credential_url") if raw else None
            )
    elif resource == "links":
        if require_core or "link_type" in data or "url" in data:
            link_type = str(data.get("link_type") or "").strip()
            url = str(data.get("url") or "").strip()
            if require_core and (
                link_type not in {"linkedin", "github", "portfolio", "website", "other"}
                or not url
            ):
                raise ApiError(400, "invalid_link", "A valid link type and URL are required.")
            if link_type:
                if link_type not in {"linkedin", "github", "portfolio", "website", "other"}:
                    raise ApiError(400, "invalid_link", "Invalid link type.")
                data["link_type"] = link_type
            if "url" in data:
                data["url"] = validate_safe_http_url(url, code="invalid_link_url")
    if resource in {"experiences", "education", "projects", "languages", "links"}:
        data.setdefault("display_order", 0)
    return data


def ensure_profile_row(client, user: CurrentUser) -> dict[str, Any]:
    """Return the candidate profile row, auto-creating default for legacy or OAuth accounts."""
    uid = str(user.id)
    rows = client.table("profiles").select("*").eq("id", uid).limit(1).execute().data or []
    if rows and rows[0]:
        return rows[0]
    profile_data: dict[str, Any] = {
        "id": uid,
        "full_name": (user.full_name or "").strip()[:120] or None,
        "profile_completion": 0,
    }
    client.table("profiles").upsert(profile_data).execute()
    return profile_data


async def _upload_resume_version(
    client, settings: Settings, user: CurrentUser, resume_id: str, file: UploadFile, content: bytes
) -> dict[str, Any]:
    mime = validate_document(
        file.filename or "document", file.content_type, content, settings.document_max_bytes
    )
    version_id = str(uuid.uuid4())
    suffix = ".pdf" if mime == "application/pdf" else ".docx"
    path = f"{user.id}/resumes/{resume_id}/{version_id}/{uuid.uuid4()}{suffix}"
    count = (
        client.table("resume_versions")
        .select("id", count="exact", head=True)
        .eq("resume_id", resume_id)
        .execute()
        .count
        or 0
    )
    try:
        client.storage.from_(settings.document_bucket).upload(
            path, content, {"content-type": mime, "upsert": "false"}
        )
        text, structured = await _extract_resume_content(
            content, file.filename or "document", mime, settings
        )
        record = {
            "id": version_id,
            "resume_id": resume_id,
            "user_id": str(user.id),
            "version_number": count + 1,
            "source_type": "uploaded",
            "original_filename": safe_filename(file.filename or "document"),
            "storage_path": path,
            "mime_type": mime,
            "size_bytes": len(content),
            "sha256": sha256_bytes(content),
            "plain_text": text,
            "structured_content": structured,
            "extraction_status": "review_required",
            "extraction_warnings": list(structured.get("warnings") or []),
            "created_at": utc_now(),
        }
        if getattr(settings, "ats_confirmed_sources_enabled", False):
            record["extraction_baseline"] = {
                "sections": structured.get("sections", {}),
                "schema_version": structured.get("schema_version"),
            }
        saved = client.table("resume_versions").insert(record).execute().data[0]
        if "extraction_baseline" in record and saved.get("extraction_baseline") != record["extraction_baseline"]:
            client.table("resume_versions").delete().eq("id", version_id).eq("user_id", str(user.id)).execute()
            raise ApiError(503, "ats_revision_schema_required", "The confirmed-source database schema is required.")
        return saved
    except ApiError:
        try:
            client.storage.from_(settings.document_bucket).remove([path])
        except Exception:
            pass
        raise
    except Exception as exc:
        try:
            client.storage.from_(settings.document_bucket).remove([path])
        except Exception:
            pass
        raise ApiError(500, "resume_upload_failed", "The resume could not be stored.") from exc


async def _store_uploaded_resume(
    client,
    settings: Settings,
    user: CurrentUser,
    file: UploadFile,
    content: bytes,
    title: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Create a resumes row + stored version from an uploaded PDF/DOCX.

    Shared by POST /resumes and profile fill upload so a resume used during
    profile completion is available for ATS and mock interview without re-upload.
    """
    resume_id = str(uuid.uuid4())
    profile_name = ""
    try:
        profile_rows = (
            client.table("profiles").select("full_name").eq("id", str(user.id)).limit(1).execute().data or []
        )
        profile_name = str((profile_rows[0] if profile_rows else {}).get("full_name") or "").strip()
    except Exception as exc:
        logger.warning("resume_create_profile_lookup_failed type=%s", type(exc).__name__)
        profile_name = ""
    if (title or "").strip():
        resume_title = title.strip()[:200]
    else:
        resume_title = _title_from_upload_filename(file.filename, profile_name)
    has_existing = bool(
        client.table("resumes")
        .select("id")
        .eq("user_id", str(user.id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    resume = (
        client.table("resumes")
        .insert(
            {
                "id": resume_id,
                "user_id": str(user.id),
                "title": resume_title,
                "created_at": utc_now(),
                "is_active": not has_existing,
            }
        )
        .execute()
        .data[0]
    )
    try:
        version = await _upload_resume_version(client, settings, user, resume_id, file, content)
    except Exception:
        client.table("resumes").delete().eq("id", resume_id).eq("user_id", str(user.id)).execute()
        raise
    return resume, version
