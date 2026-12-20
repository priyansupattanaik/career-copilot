from __future__ import annotations

import logging
import re
from typing import Any
from uuid import UUID

import httpx

from app.core.config import Settings
from app.core.errors import ApiError
from app.features.auth.service import CurrentUser

logger = logging.getLogger(__name__)
CONFIRM_PHRASE = "DELETE MY ACCOUNT"

# Shared catalog tables are never user-owned. Everything else with user_id is.
_SHARED_TABLES = frozenset({"jobs", "_setup_checks"})

# Tables introduced by optional/opt-in feature migrations that may legitimately
# be absent on a reduced-schema deployment. All other user tables are required.
_OPTIONAL_FEATURE_TABLES = frozenset({
    "ats_source_revisions",
    "job_discovery_preferences",
    "interview_plans",
    "interview_assessments",
    # Absent until product-assurance-phase-2.sql is applied. When present, the
    # user-row cascade removes it and remaining_user_rows still requires zero.
    "account_operations",
})

# User-owned collections deleted before the users document (children first by convention).
# Keep the explicit list as a fallback if TABLE_COLUMNS is unavailable.
USER_OWNED_TABLES: list[tuple[str, str]] = [
    ("activity_events", "user_id"),
    ("user_notifications", "user_id"),
    ("saved_jobs", "user_id"),
    ("job_recommendations", "user_id"),
    ("learning_resources", "user_id"),
    ("learning_items", "user_id"),
    ("learning_paths", "user_id"),
    ("interview_reports", "user_id"),
    ("interview_plans", "user_id"),
    ("interview_responses", "user_id"),
    ("interview_questions", "user_id"),
    ("interview_sessions", "user_id"),
    ("ats_evidence", "user_id"),
    ("ats_analyses", "user_id"),
    ("resume_suggestions", "user_id"),
    ("resume_improvement_runs", "user_id"),
    ("resume_exports", "user_id"),
    ("resume_versions", "user_id"),
    ("resumes", "user_id"),
    ("job_descriptions", "user_id"),
    ("candidate_links", "user_id"),
    ("candidate_languages", "user_id"),
    ("candidate_certifications", "user_id"),
    ("candidate_education", "user_id"),
    ("candidate_projects", "user_id"),
    ("candidate_experiences", "user_id"),
    ("candidate_skills", "user_id"),
    ("candidate_preferences", "user_id"),
    ("notification_preferences", "user_id"),
    ("privacy_preferences", "user_id"),
]

_DOCUMENT_PATH_QUERIES: list[tuple[str, str]] = [
    ("resume_versions", "storage_path"),
    ("resume_exports", "storage_path"),
    ("job_descriptions", "storage_path"),
    ("interview_responses", "audio_path"),
]


def _owned_tables() -> list[tuple[str, str]]:
    """Return user-owned tables in strict children-first deletion order."""
    ordered: list[tuple[str, str]] = list(USER_OWNED_TABLES)
    seen: set[str] = {table for table, _ in ordered}
    try:
        from app.database.client import TABLE_COLUMNS
    except Exception:
        return ordered
    for table, columns in TABLE_COLUMNS.items():
        if table in _SHARED_TABLES or table in {"users", "profiles", "account_operations"} or table in seen:
            continue
        if "user_id" in columns:
            ordered.append((table, "user_id"))
            seen.add(table)
    return ordered


def confirmation_is_valid(phrase: str | None) -> bool:
    return (phrase or "").strip() == CONFIRM_PHRASE


def email_matches_account(provided: str | None, account_email: str | None) -> bool:
    if provided is None or not str(provided).strip():
        return False
    if not account_email:
        return False
    return str(provided).strip().lower() == str(account_email).strip().lower()


def collect_user_storage_paths(client, user: CurrentUser) -> dict[str, list[str]]:
    uid = str(user.id)
    buckets: dict[str, list[str]] = {"candidate-documents": [], "candidate-avatars": []}

    def _add(bucket: str, path: Any) -> None:
        if not path:
            return
        cleaned = str(path).strip()
        if cleaned and not cleaned.startswith(f"{uid}/"):
            raise ApiError(500, "account_deletion_incomplete", "Could not verify ownership of a stored file.")
        if cleaned and cleaned not in buckets[bucket]:
            buckets[bucket].append(cleaned)

    for table, column in _DOCUMENT_PATH_QUERIES:
        try:
            rows = client.table(table).select(column).eq("user_id", uid).execute().data or []
            for row in rows:
                _add("candidate-documents", row.get(column))
        except Exception as exc:
            logger.exception("account_delete_path_collect_failed table=%s user_id=%s", table, uid)
            raise ApiError(500, "account_deletion_incomplete", "Could not enumerate stored account files.") from exc
    try:
        profile = client.table("profiles").select("avatar_path").eq("id", uid).limit(1).execute().data or []
        if profile:
            _add("candidate-avatars", profile[0].get("avatar_path"))
    except Exception as exc:
        logger.exception("account_delete_path_collect_failed table=profiles user_id=%s", uid)
        raise ApiError(500, "account_deletion_incomplete", "Could not enumerate the account avatar.") from exc
    return buckets


def lookup_supabase_auth_ids(settings: Settings, *, supabase_uid: str, email: str | None) -> list[str]:
    """Only the stable linked Auth ID proves ownership. Email can be reassigned."""
    if not supabase_uid:
        # A legacy local account can share an address with an unrelated identity.
        # Require reconciliation before erasing either side in that case.
        if settings.resolved_supabase_url and settings.supabase_server_key and email:
            key = settings.supabase_server_key
            try:
                page = 1
                while True:
                    response = httpx.get(
                        f"{settings.resolved_supabase_url}/auth/v1/admin/users",
                        headers={"Authorization": f"Bearer {key}", "apikey": key},
                        params={"page": page, "per_page": 100}, timeout=15,
                    )
                    response.raise_for_status()
                    rows = response.json()["users"]
                    if not isinstance(rows, list):
                        raise ValueError("Invalid identity list")
                    if any(str(row.get("email") or "").lower() == email.lower() for row in rows):
                        raise ApiError(409, "unlinked_identity", "Verify your linked sign-in account before deleting.")
                    if len(rows) < 100:
                        break
                    page += 1
            except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
                raise ApiError(503, "identity_lookup_failed", "Could not verify your sign-in account.") from exc
        return []
    try:
        return [str(UUID(supabase_uid))]
    except ValueError as exc:
        raise ApiError(500, "account_deletion_incomplete", "Invalid linked sign-in identity.") from exc


def delete_supabase_auth_user(settings: Settings, supabase_uid: str) -> bool:
    """Delete the Supabase Auth identity so nothing about the account survives.

    Returns True when the user was deleted (or was already gone). Raises
    RuntimeError on any other failure so the caller can stop the destructive
    local purge while the provider identity still exists.
    """
    base_url = settings.resolved_supabase_url
    key = settings.supabase_server_key
    if not base_url or not key:
        raise RuntimeError("Supabase admin credentials are not configured.")
    url = f"{base_url}/auth/v1/admin/users/{supabase_uid}"
    response = httpx.delete(
        url,
        headers={"Authorization": f"Bearer {key}", "apikey": key},
        timeout=30,
    )
    if response.status_code in (200, 204, 404):
        check = httpx.get(url, headers={"Authorization": f"Bearer {key}", "apikey": key}, timeout=15)
        if check.status_code == 404 and check.json().get("error_code") == "user_not_found":
            return True
        raise RuntimeError("Could not verify removal of the linked Auth user.")
    logger.error("account_delete_supabase_auth_failed status=%s", response.status_code)
    raise RuntimeError(f"Supabase auth deletion failed with status {response.status_code}.")


def _extract_error_code(exc: Exception) -> str | None:
    """Extract structured SQLSTATE or PostgREST error code from an exception."""
    for obj in (exc, getattr(exc, "__cause__", None)):
        if obj is None:
            continue
        code = getattr(obj, "code", None)
        if isinstance(code, str) and code.strip() and code.strip() != "database_unavailable":
            return code.strip().upper()
        response = getattr(obj, "response", None)
        if response is not None:
            try:
                payload = response.json() if callable(getattr(response, "json", None)) else None
            except Exception:
                payload = None
            if isinstance(payload, dict):
                resp_code = payload.get("code")
                if isinstance(resp_code, str) and resp_code.strip():
                    return resp_code.strip().upper()
        match = re.search(r'"code"\s*:\s*"([A-Za-z0-9]{5,8})"', f"{obj}")
        if match:
            return match.group(1).upper()
    return None


def _missing_table_error(exc: Exception, table: str | None = None) -> bool:
    """Return True only for PostgreSQL undefined-table (42P01) on an optional table.

    PGRST205 is a PostgREST schema-cache miss. It is not proof that the relation
    is physically absent. Column, function, permission, timeout, and required-table
    errors are never treated as absence.
    """
    if table is not None and table not in _OPTIONAL_FEATURE_TABLES:
        return False
    return _extract_error_code(exc) == "42P01"


def _optional_relation_exists(client, table: str, original: Exception) -> bool:
    """Ask the allowlisted service-role RPC whether an optional relation exists.

    Returns False only when that RPC explicitly reports physical absence.
    Any other outcome fails closed.
    """
    if not hasattr(client, "rpc"):
        raise ApiError(
            500,
            "account_deletion_incomplete",
            f"Could not verify whether optional table {table} exists.",
        ) from original
    try:
        exists = client.rpc("settings_check_optional_table_exists", {"p_table": table})
    except ApiError as exc:
        raise ApiError(
            500,
            "account_deletion_incomplete",
            f"Could not verify whether optional table {table} exists.",
        ) from exc
    except Exception as exc:
        raise ApiError(
            500,
            "account_deletion_incomplete",
            f"Could not verify whether optional table {table} exists.",
        ) from exc
    if exists is False:
        logger.info("account_delete_table_absent_authoritative table=%s", table)
        return False
    if exists is True:
        logger.error("account_delete_stale_schema_cache_for_existing_table table=%s", table)
        raise ApiError(
            500,
            "account_deletion_incomplete",
            f"Optional table {table} exists in database but is inaccessible via API.",
        ) from original
    raise ApiError(
        500,
        "account_deletion_incomplete",
        f"Could not verify whether optional table {table} exists.",
    ) from original


def _table_exists(client, table: str) -> bool:
    """Return whether a table can be read through this client.

    Optional tables are skipped only when PostgreSQL reports 42P01 or the
    allowlisted existence RPC returns false. A stale PostgREST cache is not absence.
    """
    try:
        client.table(table).select("*").limit(0).execute()
        return True
    except Exception as exc:  # noqa: BLE001 - classification happens below
        code = _extract_error_code(exc)
        if table in _OPTIONAL_FEATURE_TABLES and code == "42P01":
            logger.info("account_delete_table_absent table=%s", table)
            return False
        if table in _OPTIONAL_FEATURE_TABLES and code == "PGRST205":
            return _optional_relation_exists(client, table, exc)
        logger.exception("account_delete_table_exists_check_failed table=%s", table)
        raise


def _session_ids(client, user_id: str) -> list[str]:
    if not _table_exists(client, "interview_sessions"):
        return []
    rows = (
        client.table("interview_sessions")
        .select("id")
        .eq("user_id", user_id)
        .execute()
        .data
        or []
    )
    return [str(row.get("id")) for row in rows if row.get("id")]


def _erase_interview_assessments(client, session_ids: list[str]) -> None:
    """Remove assessments owned through interview_sessions.session_id, then prove it.

    interview_assessments has no user_id. Cascades are verified, not assumed:
    leftover rows for the captured session ids fail the deletion.
    """
    if not session_ids:
        return
    if not _table_exists(client, "interview_assessments"):
        return
    for session_id in session_ids:
        try:
            client.table("interview_assessments").delete().eq("session_id", session_id).execute()
        except Exception as exc:
            logger.exception("account_delete_assessment_failed session_id=%s", session_id)
            raise ApiError(
                500,
                "account_deletion_incomplete",
                "Could not delete interview assessments. Account deletion stopped.",
            ) from exc
        remaining = _count_eq(client, "interview_assessments", "session_id", session_id)
        if remaining != 0:
            raise ApiError(
                500,
                "account_deletion_incomplete",
                "Interview assessments still remained after deletion. Please retry.",
            )


def delete_user_owned_records(client, user: CurrentUser) -> dict[str, int]:
    uid = str(user.id)
    deleted: dict[str, int] = {}
    session_ids = _session_ids(client, uid)
    _erase_interview_assessments(client, session_ids)
    # Break mutual/self foreign keys on resume_versions before deleting runs/versions.
    if _table_exists(client, "resume_versions"):
        try:
            client.table("resume_versions").update(
                {"improvement_run_id": None, "created_from_version_id": None}
            ).eq("user_id", uid).execute()
        except Exception:
            logger.warning("account_delete_resume_version_unlink_warning user_id=%s", uid)
    # Reports must go before their evidence. A completed confirmed report rejects
    # a standalone evidence delete, and the analysis delete cascades evidence.
    owned = _owned_tables()
    tables = [
        item
        for _, item in sorted(
            enumerate(owned),
            key=lambda pair: (
                {
                    "learning_resources": 0,
                    "learning_items": 1,
                    "learning_paths": 2,
                    "resume_suggestions": 3,
                    "resume_improvement_runs": 4,
                    "resume_exports": 5,
                    "ats_analyses": 6,
                    "ats_evidence": 7,
                    "job_recommendations": 8,
                    "saved_jobs": 9,
                    "interview_reports": 10,
                    "interview_plans": 11,
                    "interview_responses": 12,
                    "interview_questions": 13,
                    "interview_sessions": 14,
                    "resume_versions": 15,
                    "resumes": 16,
                    "job_descriptions": 17,
                    "ats_source_revisions": 20,
                }.get(pair[1][0], 18),
                pair[0],
            ),
        )
    ]
    tables = [(t, c) for (t, c) in tables if _table_exists(client, t)]
    for table, column in tables:
        try:
            result = client.table(table).delete().eq(column, uid).execute()
            deleted[table] = len(result.data or [])
        except Exception as exc:
            logger.exception("account_delete_table_failed table=%s user_id=%s", table, uid)
            raise ApiError(
                500,
                "account_deletion_incomplete",
                f"Could not delete user data from {table}. Account deletion stopped.",
            ) from exc
    try:
        result = client.table("profiles").delete().eq("id", uid).execute()
        deleted["profiles"] = len(result.data or [])
    except Exception as exc:
        logger.exception("account_delete_profile_failed user_id=%s", uid)
        raise ApiError(
            500,
            "account_deletion_incomplete",
            "Could not delete the profile. Account deletion stopped.",
        ) from exc
    return deleted


def remaining_user_rows(client, user_id: str) -> dict[str, int]:
    """Count leftover rows that still mention this account.

    Operation-ledger rows are not deleted in the child sweep. Session and path
    deletes leave a tombstone, and deleting the user row cascades those rows.
    They are still counted here so a failed user delete cannot report success.
    """
    uid = str(user_id)
    leftover: dict[str, int] = {}
    tables = list(_owned_tables())
    if not any(table == "account_operations" for table, _column in tables):
        tables.append(("account_operations", "user_id"))
    for table, column in tables:
        if not _table_exists(client, table):
            continue
        count = _count_eq(client, table, column, uid)
        if count:
            leftover[table] = count
    for table in ("profiles", "users"):
        count = _count_eq(client, table, "id", uid)
        if count:
            leftover[table] = count
    return leftover


def _count_eq(client, table: str, column: str, value: str) -> int:
    try:
        result = client.table(table).select(column, count="exact", head=True).eq(column, value).execute()
        if result.count is not None:
            return int(result.count)
        rows = client.table(table).select(column).eq(column, value).limit(20).execute().data or []
        return len(rows)
    except Exception:
        logger.exception("account_delete_leftover_count_failed table=%s", table)
        return -1


def assert_user_erased(client, user_id: str) -> None:
    leftover = remaining_user_rows(client, user_id)
    unknown = [table for table, count in leftover.items() if count < 0]
    present = {table: count for table, count in leftover.items() if count > 0}
    if unknown or present:
        logger.error(
            "account_delete_leftover user_id=%s leftover=%s unknown=%s",
            user_id,
            present,
            unknown,
        )
        raise ApiError(
            500,
            "account_deletion_incomplete",
            "Account data still remained after deletion. Please retry.",
        )


def _list_prefix_recursive(admin_client, bucket: str, prefix: str) -> list[str]:
    found: list[str] = []
    stack = [prefix.strip("/")]
    seen_dirs: set[str] = set()
    while stack:
        current = stack.pop()
        if current in seen_dirs:
            continue
        seen_dirs.add(current)
        try:
            entries = admin_client.storage.from_(bucket).list(current) or []
        except Exception as exc:
            logger.exception("account_delete_storage_list_failed bucket=%s prefix=%s", bucket, current)
            raise RuntimeError(f"Could not enumerate Supabase Storage bucket {bucket}") from exc
        for entry in entries:
            name = (entry or {}).get("name")
            if not name:
                continue
            path = f"{current}/{name}" if current else name
            metadata = (entry or {}).get("metadata") or {}
            is_file = bool(metadata) or (entry or {}).get("id")
            if is_file:
                found.append(path)
            else:
                stack.append(path)
    return found


def purge_user_storage(
    admin_client, settings: Settings, user: CurrentUser, known_paths: dict[str, list[str]]
) -> dict[str, int]:
    uid = str(user.id)
    bucket_map = {
        "candidate-documents": settings.document_bucket,
        "candidate-avatars": settings.avatar_bucket,
    }
    removed: dict[str, int] = {key: 0 for key in bucket_map}
    for logical, bucket in bucket_map.items():
        paths = list(known_paths.get(logical) or [])
        try:
            paths.extend(_list_prefix_recursive(admin_client, bucket, uid))
        except Exception as exc:
            logger.exception("account_delete_storage_list_failed bucket=%s user_id=%s", bucket, uid)
            raise ApiError(500, "account_deletion_incomplete", "Could not enumerate stored account files.") from exc
        unique: list[str] = []
        seen: set[str] = set()
        for path in paths:
            if path and path not in seen:
                seen.add(path)
                unique.append(path)
        chunk_size = 50
        for index in range(0, len(unique), chunk_size):
            chunk = unique[index : index + chunk_size]
            try:
                admin_client.storage.from_(bucket).remove(chunk)
                removed[logical] += len(chunk)
            except Exception as exc:
                logger.warning(
                    "account_delete_storage_remove_warning bucket=%s count=%s user_id=%s err=%s",
                    bucket,
                    len(chunk),
                    uid,
                    type(exc).__name__,
                )
        try:
            leftover_files = _list_prefix_recursive(admin_client, bucket, uid)
        except Exception as exc:
            logger.exception("account_delete_storage_relist_failed bucket=%s user_id=%s", bucket, uid)
            raise ApiError(
                500,
                "account_deletion_incomplete",
                "Could not verify whether stored account files were removed.",
            ) from exc
        if leftover_files:
            logger.error(
                "account_delete_storage_leftover bucket=%s user_id=%s count=%s",
                bucket,
                uid,
                len(leftover_files),
            )
            raise ApiError(
                500,
                "account_deletion_incomplete",
                "Stored account files still remained after deletion. Please retry.",
            )
    return removed

