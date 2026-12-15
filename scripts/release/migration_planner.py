"""Tracked Release-Candidate Database Migration Planner & Safest Execution Tool.

Self-contained release tool (zero dependencies on audit-output/).
Enforces:
- Genuine PostgreSQL `BEGIN READ ONLY` transactions during `--inspect`.
- Exact project-reference verification (no substring matching).
- SHA-256 verification of all 22 SQL migrations in the authoritative chain.
- Multi-object partial-migration & hash-drift detection across every SQL file.
- Incompatible DB checks (missing roles, orphan FKs, unexpected grants).
- Strict remote `--apply` gates requiring owner approval, expected project ref,
  expected pending SHA-256, verified backup SHA-256, real TOC/restore verification,
  and immediate pre-apply state re-verification inside stop-on-error DDL.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlparse

import psycopg

ROOT = Path(__file__).resolve().parents[2]
SCHEMA = ROOT / "docs" / "database"

BASE_CHAIN = [
    "supabase-schema.sql",
    "supabase-grants.sql",
    "username-public-profile.sql",
    "community-phase-2.sql",
    "community-phase-3.sql",
    "settings-phase-2.sql",
    "onboarding-phase-2.sql",
    "recommended-jobs-phase-2.sql",
    "recommended-jobs-phase-3.sql",
    "learning-path-phase-2.sql",
    "learning-path-phase-3.sql",
    "learning-path-phase-4.sql",
    "learning-path-phase-5.sql",
    "learning-progress-generation-guard.sql",
    "mock-interview-phase-2.sql",
    "mock-interview-phase-3.sql",
    "product-assurance-phase-2.1-resume-lifecycle.sql",
    "product-assurance-phase-2.sql",
    "ats-confirmed-source-revisions.sql",
    "ats-phase5-integrity.sql",
]
PHASE4_CHAIN = ["product-assurance-phase-4.sql", "product-assurance-phase-4.1.sql"]
CHAIN = [*BASE_CHAIN, *PHASE4_CHAIN]

V7 = "evidence-keyword-coverage-v7-confirmed"
V8 = "evidence-keyword-coverage-v8-contextual"
PROJECT_REF_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def strip_extensions(sql: str) -> str:
    return "\n".join(
        line for line in sql.splitlines()
        if not line.strip().lower().startswith("create extension")
    )


def v7_only(sql: str) -> str:
    return (
        sql.replace(f", '{V8}'", "")
        .replace(f",'{V8}'", "")
        .replace(f"'{V7}','{V8}'", f"'{V7}'")
    )


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _find_pg_tool(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    try:
        from embedded_postgres._commands import POSTGRES_BIN_PATH
        candidate = Path(POSTGRES_BIN_PATH) / (f"{name}.exe" if os.name == "nt" else name)
        if candidate.is_file():
            return str(candidate)
    except Exception:
        pass
    return None


def verify_target_project_identity(expected_project_ref: str, *, host: str | None, db_name: str | None, dsn_user: str | None, db_user: str | None) -> None:
    ref = expected_project_ref.strip()
    if not PROJECT_REF_RE.fullmatch(ref):
        raise RuntimeError(f"Invalid --expected-project-ref format '{expected_project_ref}': must match {PROJECT_REF_RE.pattern}")
    ref_l = ref.lower()
    host_l = (host or "").strip().lower()
    db_l = (db_name or "").strip().lower()
    users_l = {(dsn_user or "").strip().lower(), (db_user or "").strip().lower()} - {""}

    exact_supabase_host = host_l in {f"db.{ref_l}.supabase.co", f"{ref_l}.supabase.co"}
    pooler_user_match = (
        (host_l == "pooler.supabase.com" or host_l.endswith(".pooler.supabase.com"))
        and any(u.endswith(f".{ref_l}") and len(u) > len(ref_l) + 1 for u in users_l)
    )
    exact_local_match = host_l == ref_l or db_l == ref_l

    if not (exact_supabase_host or pooler_user_match or exact_local_match):
        raise RuntimeError(
            f"Target database identification mismatch: expected exact project ref '{ref}', "
            f"got host='{host}' database='{db_name}'"
        )


def _scalar(db, sql: str, params=()):
    row = db.execute(sql, params).fetchone()
    return row[0] if row else None


def _table(db, name: str) -> bool:
    return bool(_scalar(db, "select to_regclass('public.' || %s) is not null", (name,)))


def _role(db, name: str) -> bool:
    return bool(_scalar(db, "select exists(select 1 from pg_roles where rolname=%s)", (name,)))


def _has_table_priv(db, role: str, table: str, priv: str) -> bool:
    if not _role(db, role) or not _table(db, table):
        return False
    return bool(_scalar(db, "select has_table_privilege(%s, 'public.' || %s, %s)", (role, table, priv)))


def _col(db, table: str, col: str) -> bool:
    return bool(
        db.execute(
            "select 1 from information_schema.columns where table_schema='public' and table_name=%s and column_name=%s",
            (table, col),
        ).fetchone()
    )


def _fn(db, name: str) -> bool:
    return bool(
        db.execute(
            "select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=%s",
            (name,),
        ).fetchone()
    )


def _trg(db, name: str) -> bool:
    return bool(db.execute("select 1 from pg_trigger where tgname=%s and not tgisinternal", (name,)).fetchone())


def _idx(db, name: str) -> bool:
    return bool(db.execute("select 1 from pg_indexes where schemaname='public' and indexname=%s", (name,)).fetchone())


def _con_exists(db, name: str) -> bool:
    return bool(db.execute("select 1 from pg_constraint where connamespace='public'::regnamespace and conname=%s", (name,)).fetchone())


def _con_validated(db, name: str) -> bool:
    row = db.execute(
        "select convalidated from pg_constraint where connamespace='public'::regnamespace and conname=%s",
        (name,),
    ).fetchone()
    return bool(row and row[0])


def _fn_src_has(db, fn_name: str, token: str) -> bool:
    src = str(_scalar(db, "select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=%s limit 1", (fn_name,)) or "")
    return token in src


def migration_object_checks(db) -> dict[str, dict[str, bool]]:
    """Multi-object completeness predicates per authoritative SQL file."""
    return {
        "supabase-schema.sql": {
            "table:users": _table(db, "users"),
            "table:profiles": _table(db, "profiles"),
            "table:resumes": _table(db, "resumes"),
            "table:resume_versions": _table(db, "resume_versions"),
            "table:job_descriptions": _table(db, "job_descriptions"),
            "table:ats_analyses": _table(db, "ats_analyses"),
            "table:ats_evidence": _table(db, "ats_evidence"),
            "table:learning_paths": _table(db, "learning_paths"),
            "table:interview_sessions": _table(db, "interview_sessions"),
        },
        "supabase-grants.sql": {
            "grant:service_role_users": _has_table_priv(db, "service_role", "users", "SELECT"),
            "grant:service_role_ats": _has_table_priv(db, "service_role", "ats_analyses", "SELECT"),
        },
        "username-public-profile.sql": {
            "col:profiles.username": _col(db, "profiles", "username"),
            "col:users.username": _col(db, "users", "username"),
            "idx:profiles_username_lower_unique": _idx(db, "profiles_username_lower_unique"),
        },
        "community-phase-2.sql": {
            "col:privacy_preferences.profile_visibility": _col(db, "privacy_preferences", "profile_visibility"),
            "idx:idx_privacy_preferences_published": _idx(db, "idx_privacy_preferences_published"),
            "fn:community_search_profiles": _fn(db, "community_search_profiles"),
        },
        "community-phase-3.sql": {
            "fn:community_get_public_profile": _fn(db, "community_get_public_profile"),
            "fn_src:current_title_split": _fn_src_has(db, "community_get_public_profile", "candidate_experiences"),
        },
        "settings-phase-2.sql": {
            "col:notification_preferences.email_frequency": _col(db, "notification_preferences", "email_frequency"),
            "fn:settings_check_optional_table_exists": _fn(db, "settings_check_optional_table_exists"),
        },
        "onboarding-phase-2.sql": {
            "default:notification_preferences.email_frequency=never": str(_scalar(db, "select column_default from information_schema.columns where table_schema='public' and table_name='notification_preferences' and column_name='email_frequency'") or "").startswith("'never'"),
        },
        "recommended-jobs-phase-2.sql": {
            "col:jobs.eligibility_evidence": _col(db, "jobs", "eligibility_evidence"),
            "idx:jobs_provider_identity_unique": _idx(db, "jobs_provider_identity_unique"),
            "col:job_recommendations.source_revision_id": _col(db, "job_recommendations", "source_revision_id"),
        },
        "recommended-jobs-phase-3.sql": {
            "col:jobs.availability": _col(db, "jobs", "availability"),
            "fn:search_stored_jobs": _fn(db, "search_stored_jobs"),
        },
        "learning-path-phase-2.sql": {
            "col:learning_paths.progress_contract_version": _col(db, "learning_paths", "progress_contract_version"),
            "col:learning_resources.watched_ranges": _col(db, "learning_resources", "watched_ranges"),
            "col:learning_items.completed_at": _col(db, "learning_items", "completed_at"),
        },
        "learning-path-phase-3.sql": {
            "col:learning_items.topic_key": _col(db, "learning_items", "topic_key"),
            "col:learning_paths.request_fingerprint": _col(db, "learning_paths", "request_fingerprint"),
        },
        "learning-path-phase-4.sql": {
            "fn:learning_commit_generated_path": _fn(db, "learning_commit_generated_path"),
        },
        "learning-path-phase-5.sql": {
            "fn:learning_record_resource_progress": _fn(db, "learning_record_resource_progress"),
            "col:learning_resources.watched_ranges": _col(db, "learning_resources", "watched_ranges"),
        },
        "learning-progress-generation-guard.sql": {
            "fn:learning_record_resource_progress": _fn(db, "learning_record_resource_progress"),
            "fn_src:progress_generation": _fn_src_has(db, "learning_record_resource_progress", "progress_generation"),
        },
        "mock-interview-phase-2.sql": {
            "col:interview_sessions.question_count": _col(db, "interview_sessions", "question_count"),
            "col:interview_sessions.operation_id": _col(db, "interview_sessions", "operation_id"),
            "col:interview_responses.typed_response": _col(db, "interview_responses", "typed_response"),
        },
        "mock-interview-phase-3.sql": {
            "table:interview_plans": _table(db, "interview_plans"),
            "table:interview_assessments": _table(db, "interview_assessments"),
            "col:interview_sessions.interview_plan_version": _col(db, "interview_sessions", "interview_plan_version"),
        },
        "product-assurance-phase-2.1-resume-lifecycle.sql": {
            "fk:ats_analyses_resume_version_fk": _con_exists(db, "ats_analyses_resume_version_fk"),
            "fk:ats_analyses_job_description_fk": _con_exists(db, "ats_analyses_job_description_fk"),
        },
        "product-assurance-phase-2.sql": {
            "table:account_operations": _table(db, "account_operations"),
            "fn:account_operation_guard": _fn(db, "account_operation_guard"),
            "trg:account_operation_interview_before_insert": _trg(db, "account_operation_interview_before_insert"),
            "trg:account_operation_learning_before_insert": _trg(db, "account_operation_learning_before_insert"),
        },
        "ats-confirmed-source-revisions.sql": {
            "table:ats_source_revisions": _table(db, "ats_source_revisions"),
            "col:resume_versions.confirmed_source_revision_id": _col(db, "resume_versions", "confirmed_source_revision_id"),
            "col:ats_analyses.resume_source_revision_id": _col(db, "ats_analyses", "resume_source_revision_id"),
            "fn:ats_validate_revision": _fn(db, "ats_validate_revision"),
            "trg:ats_validate_revision": _trg(db, "ats_validate_revision"),
            "trg:ats_purge_revisions_for_deleted_resume": _trg(db, "ats_purge_revisions_for_deleted_resume"),
        },
        "ats-phase5-integrity.sql": {
            "fn:ats_commit_confirmed_analysis": _fn(db, "ats_commit_confirmed_analysis"),
            "fn:ats_expire_abandoned_processing": _fn(db, "ats_expire_abandoned_processing"),
            "idx:ats_one_completed_per_source_pair": _idx(db, "ats_one_completed_per_source_pair"),
            "idx:ats_one_processing_per_source_pair": _idx(db, "ats_one_processing_per_source_pair"),
        },
        "product-assurance-phase-4.sql": {
            "fn:ats_abandon_processing": _fn(db, "ats_abandon_processing"),
            "fn:ats_scrub_breakdown_text": _fn(db, "ats_scrub_breakdown_text"),
            "fn:ats_scrub_revision_evidence": _fn(db, "ats_scrub_revision_evidence"),
            "fn_src:v8_in_validate_evidence": _fn_src_has(db, "ats_validate_evidence_row", "evidence-keyword-coverage-v8-contextual"),
            "trg:ats_scrub_on_revision_delete": _trg(db, "ats_scrub_on_revision_delete"),
        },
        "product-assurance-phase-4.1.sql": {
            "fn_src:domain_gate_in_scrub": _fn_src_has(db, "ats_scrub_breakdown_text", "domain_gate"),
            "col:resume_improvement_runs.error_code": _col(db, "resume_improvement_runs", "error_code"),
            "col:resume_suggestions.decision": _col(db, "resume_suggestions", "decision"),
            "col:resume_versions.improvement_run_id": _col(db, "resume_versions", "improvement_run_id"),
            "col:resume_exports.export_format": _col(db, "resume_exports", "export_format"),
            "fk_valid:ats_analyses_resume_version_fk": _con_validated(db, "ats_analyses_resume_version_fk"),
            "fk_valid:ats_analyses_job_description_fk": _con_validated(db, "ats_analyses_job_description_fk"),
        },
    }


def _read_history_tables(db) -> dict:
    history = {"supabase_cli": [], "app_history": {}}
    if _scalar(db, "select to_regclass('supabase_migrations.schema_migrations') is not null"):
        rows = db.execute("select version::text from supabase_migrations.schema_migrations order by 1").fetchall()
        history["supabase_cli"] = [r[0] for r in rows]
    if _table(db, "schema_migration_history"):
        rows = db.execute("select filename, file_sha256, applied_at::text from public.schema_migration_history order by chain_order").fetchall()
        history["app_history"] = {r[0]: {"sha256": r[1], "applied_at": r[2]} for r in rows}
    return history


def inspect_database_readonly(db, *, expected_project_ref: str = "", dsn: str = "") -> dict:
    """Execute genuine READ ONLY transaction inspection without side effects."""
    db.rollback()
    db.execute("begin read only")
    try:
        db_name = _scalar(db, "select current_database()")
        db_user = _scalar(db, "select current_user")
        parsed = urlparse(dsn) if dsn else None
        host = parsed.hostname if parsed else None
        dsn_user = parsed.username if parsed else None

        if expected_project_ref:
            verify_target_project_identity(expected_project_ref, host=host, db_name=db_name, dsn_user=dsn_user, db_user=db_user)

        roles_present = {r: bool(_scalar(db, "select exists(select 1 from pg_roles where rolname=%s)", (r,))) for r in ("anon", "authenticated", "service_role")}
        missing_roles = [r for r, ok in roles_present.items() if not ok]

        public_tables = int(_scalar(db, "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'") or 0)
        history = _read_history_tables(db)

        chain_hashes = {f: file_sha256(SCHEMA / f) for f in CHAIN}
        checks = migration_object_checks(db)

        applied, partial, pending, drifted_hashes = [], [], [], []
        for fname in CHAIN:
            predicates = checks[fname]
            passed_objs = [k for k, v in predicates.items() if v]
            missing_objs = [k for k, v in predicates.items() if not v]
            recorded = history["app_history"].get(fname)
            if recorded and recorded["sha256"] != chain_hashes[fname]:
                drifted_hashes.append({"file": fname, "recorded_sha256": recorded["sha256"], "disk_sha256": chain_hashes[fname]})

            if not missing_objs:
                applied.append(fname)
            elif passed_objs and fname != "learning-progress-generation-guard.sql":
                partial.append({"file": fname, "present": passed_objs, "missing": missing_objs})
            elif fname == "learning-progress-generation-guard.sql" and passed_objs and "fn_src:progress_generation" not in passed_objs:
                pending.append(fname)
            else:
                pending.append(fname)

        incompatibilities = []
        if missing_roles:
            incompatibilities.append({"type": "missing_roles", "roles": missing_roles})
        if public_tables > 0 and not _table(db, "users"):
            incompatibilities.append({"type": "unrecognized_non_empty_schema", "public_tables": public_tables})

        orphans = {}
        nullable_references = {}
        ownership_mismatches = {}
        if _table(db, "ats_evidence") and _table(db, "ats_analyses"):
            orphans["ats_evidence_without_analysis"] = int(_scalar(db, "select count(*) from public.ats_evidence e left join public.ats_analyses a on a.id=e.analysis_id where a.id is null") or 0)
        if _table(db, "ats_analyses") and _table(db, "resume_versions"):
            nullable_references["ats_analyses_null_rv_refs"] = int(_scalar(db, "select count(*) from public.ats_analyses where resume_version_id is null") or 0)
            orphans["ats_analyses_without_resume_version"] = int(_scalar(db, "select count(*) from public.ats_analyses a left join public.resume_versions v on v.id=a.resume_version_id where a.resume_version_id is not null and v.id is null") or 0)
        if _table(db, "ats_analyses") and _table(db, "job_descriptions"):
            nullable_references["ats_analyses_null_jd_refs"] = int(_scalar(db, "select count(*) from public.ats_analyses where job_description_id is null") or 0)
            orphans["ats_analyses_dangling_jd_refs"] = int(_scalar(db, "select count(*) from public.ats_analyses a left join public.job_descriptions j on j.id=a.job_description_id where a.job_description_id is not null and j.id is null") or 0)
        for k, cnt in orphans.items():
            if cnt > 0:
                incompatibilities.append({"type": "orphan_rows", "check": k, "count": cnt})

        if _table(db, "ats_analyses") and _table(db, "users"):
            ownership_mismatches["ats_analyses_missing_owner_user"] = int(_scalar(db, "select count(*) from public.ats_analyses a left join public.users u on u.id=a.user_id where u.id is null") or 0)
        if _table(db, "ats_analyses") and _table(db, "resume_versions"):
            ownership_mismatches["ats_analyses_rv_owner_mismatch"] = int(_scalar(db, "select count(*) from public.ats_analyses a join public.resume_versions rv on rv.id=a.resume_version_id where rv.user_id is distinct from a.user_id") or 0)
        if _table(db, "ats_analyses") and _table(db, "job_descriptions"):
            ownership_mismatches["ats_analyses_jd_owner_mismatch"] = int(_scalar(db, "select count(*) from public.ats_analyses a join public.job_descriptions j on j.id=a.job_description_id where j.user_id is distinct from a.user_id") or 0)
        for k, cnt in ownership_mismatches.items():
            if cnt > 0:
                incompatibilities.append({"type": "ownership_mismatch", "check": k, "count": cnt})

        confirmed_rev_issues = 0
        if _table(db, "ats_analyses") and _table(db, "ats_source_revisions") and _col(db, "ats_analyses", "resume_source_revision_id"):
            confirmed_rev_issues = int(
                _scalar(
                    db,
                    "select count(*) from public.ats_analyses a "
                    "left join public.ats_source_revisions r on r.id = a.resume_source_revision_id "
                    "left join public.ats_source_revisions j on j.id = a.job_source_revision_id "
                    "where a.status = 'completed' "
                    "  and ("
                    "    (a.resume_source_revision_id is not null and ("
                    "      r.id is null or r.user_id is distinct from a.user_id "
                    "      or r.resume_version_id is distinct from a.resume_version_id"
                    "    ))"
                    "    or (a.job_source_revision_id is not null and ("
                    "      j.id is null or j.user_id is distinct from a.user_id "
                    "      or j.job_description_id is distinct from a.job_description_id"
                    "    ))"
                    "    or (coalesce(a.breakdown->>'algorithm_version','') in (%s, %s) and ("
                    "      (a.resume_source_revision_id is not null and a.job_source_revision_id is null and a.job_description_id is not null) "
                    "      or (a.job_source_revision_id is not null and a.resume_source_revision_id is null and a.resume_version_id is not null)"
                    "    ))"
                    "  )",
                    (V7, V8),
                )
                or 0
            )
            if confirmed_rev_issues > 0:
                incompatibilities.append({"type": "confirmed_source_revision_inconsistencies", "count": confirmed_rev_issues})

        insecure_grants = []
        for fn in ("ats_commit_confirmed_analysis", "ats_scrub_breakdown_text", "ats_scrub_revision_evidence"):
            if _fn(db, fn):
                if _scalar(db, "select has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=%s limit 1", (fn,)):
                    insecure_grants.append(fn)
        if insecure_grants:
            incompatibilities.append({"type": "unexpected_function_grants", "functions": insecure_grants})

        if drifted_hashes:
            incompatibilities.append({"type": "migration_hash_drift", "files": drifted_hashes})

        pending_digest = hashlib.sha256(
            json.dumps([{"file": f, "sha256": chain_hashes[f]} for f in pending], sort_keys=True).encode()
        ).hexdigest()

        if public_tables == 0 and not missing_roles:
            state = "empty_fresh_install"
        elif incompatibilities or partial:
            state = "incompatible_or_partial_drift"
        elif not pending:
            state = "converged"
        else:
            state = "populated_upgrade_ready"

        return {
            "target_identification": {"database": db_name, "user": db_user, "host": host, "expected_project_ref": expected_project_ref or None},
            "database_state": state,
            "public_table_count": public_tables,
            "history": history,
            "chain_hashes": chain_hashes,
            "applied_migrations": applied,
            "partial_migrations": partial,
            "pending_migrations": pending,
            "pending_plan_sha256": pending_digest,
            "orphans": orphans,
            "nullable_references": nullable_references,
            "ownership_mismatches": ownership_mismatches,
            "incompatibilities": incompatibilities,
            "safe_to_apply": (not partial and not incompatibilities),
        }
    finally:
        db.rollback()


def verify_backup_and_restore_evidence(backup_path: Path, expected_sha256: str, restore_evidence_path: Path) -> dict:
    """Require valid backup hash, valid pg_restore TOC (for custom dumps), and restore verification evidence."""
    if not backup_path.is_file() or backup_path.stat().st_size < 128:
        raise RuntimeError(f"Verified backup file missing or too small ({backup_path})")
    if not SHA256_RE.fullmatch(expected_sha256.strip()):
        raise RuntimeError(f"Invalid --backup-sha256 format: {expected_sha256}")
    actual_sha = file_sha256(backup_path)
    if actual_sha.lower() != expected_sha256.strip().lower():
        raise RuntimeError(f"Backup SHA-256 mismatch: expected {expected_sha256}, got {actual_sha}")

    head = backup_path.read_bytes()[:5]
    pg_restore = _find_pg_tool("pg_restore")
    toc_lines = 0
    if head == b"PGDMP":
        if not pg_restore:
            raise RuntimeError("pg_restore executable required to verify custom PGDMP backup TOC")
        proc = subprocess.run([pg_restore, "--list", str(backup_path)], capture_output=True, text=True)
        if proc.returncode != 0 or not proc.stdout.strip():
            raise RuntimeError(f"Backup file failed pg_restore --list verification: {proc.stderr[:300]}")
        toc_lines = len(proc.stdout.splitlines())
    else:
        sample = backup_path.read_bytes()[:2048]
        if b"PostgreSQL" not in sample or b"CREATE " not in sample:
            raise RuntimeError(f"SQL backup lacks PostgreSQL dump headers and DDL statements ({backup_path})")

    if not restore_evidence_path.is_file() or restore_evidence_path.stat().st_size < 16:
        raise RuntimeError(f"Verified backup restoration evidence file missing or empty ({restore_evidence_path})")
    ev_text = restore_evidence_path.read_text(encoding="utf-8", errors="ignore").strip()
    try:
        ev_json = json.loads(ev_text)
        ok_flag = bool(ev_json.get("restore_verified") is True or ev_json.get("exit_code") == 0)
        ev_sha = str(ev_json.get("backup_sha256") or "").strip().lower()
        if ev_sha and ev_sha != actual_sha.lower():
            raise RuntimeError("Restore evidence backup_sha256 does not match backup file")
        if not ok_flag:
            raise RuntimeError("Restore evidence JSON does not report restore_verified=true or exit_code=0")
    except ValueError:
        if "restore_verified" not in ev_text.lower() and "exit_code=0" not in ev_text.lower():
            raise RuntimeError("Restore evidence log must explicitly record restore verification (restore_verified / exit_code=0)")

    return {"backup_sha256": actual_sha, "toc_lines": toc_lines, "restore_evidence_verified": True}


def apply_pending_migrations(
    db,
    plan: dict,
    *,
    strip_extensions_flag: bool = False,
    expected_project_ref: str = "",
    dsn: str = "",
    expected_pending_sha256: str = "",
) -> list[str]:
    """Re-verify hashes & DB state immediately before running stop-on-error atomic DDL."""
    recheck = inspect_database_readonly(db, expected_project_ref=expected_project_ref, dsn=dsn)
    if not recheck["safe_to_apply"]:
        raise RuntimeError("Refusing to apply: partial migrations or incompatibilities detected on immediate pre-apply check.")
    if recheck["chain_hashes"] != plan["chain_hashes"] or recheck["pending_plan_sha256"] != plan["pending_plan_sha256"]:
        raise RuntimeError("Refusing to apply: migration files or database state drifted between inspect and apply.")
    if expected_pending_sha256 and recheck["pending_plan_sha256"].lower() != expected_pending_sha256.strip().lower():
        raise RuntimeError(
            f"Refusing to apply: pending SHA-256 mismatch ({recheck['pending_plan_sha256']} != {expected_pending_sha256})."
        )

    pending = recheck["pending_migrations"]
    applied_now: list[str] = []

    db.rollback()
    db.execute("begin")
    try:
        db.execute(
            """
            create table if not exists public.schema_migration_history (
              filename text primary key,
              file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
              chain_order integer not null,
              applied_at timestamptz not null default now(),
              applied_by text not null default current_user
            );
            alter table public.schema_migration_history enable row level security;
            revoke all on table public.schema_migration_history from public, anon, authenticated;
            grant select, insert, update on table public.schema_migration_history to service_role;
            """
        )
        for fname in pending:
            sql = (SCHEMA / fname).read_text(encoding="utf-8-sig")
            if strip_extensions_flag and fname == "supabase-schema.sql":
                sql = strip_extensions(sql)
            sql = re.sub(r"(?im)^\s*begin\s*;\s*$", "", sql)
            sql = re.sub(r"(?im)^\s*commit\s*;\s*$", "", sql)
            db.execute(sql)
            idx = CHAIN.index(fname) + 1
            db.execute(
                "insert into public.schema_migration_history (filename, file_sha256, chain_order) values (%s, %s, %s) "
                "on conflict (filename) do update set file_sha256 = excluded.file_sha256, chain_order = excluded.chain_order, applied_at = now()",
                (fname, recheck["chain_hashes"][fname], idx),
            )
            applied_now.append(fname)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return applied_now


def self_test() -> int:
    from embedded_postgres import get_server

    results = {}
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(TemporaryDirectory(prefix="rc-mig-")))

        def new_db(name: str, with_roles: bool = True, with_auth_schema: bool = True):
            pg = stack.enter_context(get_server(tmp / name))
            conn = stack.enter_context(psycopg.connect(pg.get_uri(), autocommit=False))
            if with_roles:
                conn.rollback()
                conn.execute("begin")
                conn.execute("create role anon; create role authenticated; create role service_role nologin bypassrls;")
                if with_auth_schema:
                    conn.execute(
                        "create schema auth; create function auth.uid() returns uuid language sql stable as "
                        "$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;"
                    )
                conn.commit()
            return conn, pg.get_uri()

        # 1. Empty fresh install
        db1, uri1 = new_db("db1")
        empty_plan = inspect_database_readonly(db1)
        apply_pending_migrations(db1, empty_plan, strip_extensions_flag=True)
        converged_plan = inspect_database_readonly(db1)
        results["case_1_empty"] = {
            "initial_state": empty_plan["database_state"],
            "initial_pending_count": len(empty_plan["pending_migrations"]),
            "after_state": converged_plan["database_state"],
            "history_count": len(converged_plan["history"]["app_history"]),
            "pass": empty_plan["database_state"] == "empty_fresh_install" and len(empty_plan["pending_migrations"]) == 22 and converged_plan["database_state"] == "converged" and len(converged_plan["history"]["app_history"]) == 22,
        }

        # 2. Populated pre-v8 database + real pg_dump/pg_restore verification
        db2, uri2 = new_db("db2")
        db2.rollback()
        db2.execute("begin")
        for f in BASE_CHAIN:
            sql = (SCHEMA / f).read_text(encoding="utf-8-sig")
            if f == "supabase-schema.sql":
                sql = strip_extensions(sql)
            if f in {"ats-confirmed-source-revisions.sql", "ats-phase5-integrity.sql"}:
                sql = v7_only(sql)
            db2.execute(sql)
        db2.commit()
        pop_plan = inspect_database_readonly(db2)

        pg_dump = _find_pg_tool("pg_dump")
        pg_restore = _find_pg_tool("pg_restore")
        real_dump = tmp / "pre-v8.dump"
        restore_ev = tmp / "restore-evidence.json"
        if pg_dump and pg_restore:
            subprocess.run([pg_dump, uri2, "-Fc", "-f", str(real_dump)], check=True)
            db_rest, uri_rest = new_db("db_rest", with_roles=True, with_auth_schema=False)
            db_rest.close()
            rr = subprocess.run([pg_restore, "--exit-on-error", "--no-owner", "--dbname", uri_rest, str(real_dump)], capture_output=True, text=True)
            dump_sha = file_sha256(real_dump)
            restore_ev.write_text(json.dumps({"restore_verified": rr.returncode == 0, "exit_code": rr.returncode, "stderr": rr.stderr[:400], "backup_sha256": dump_sha}), encoding="utf-8")
            backup_check = verify_backup_and_restore_evidence(real_dump, dump_sha, restore_ev)
        else:
            backup_check = {"skipped_no_pg_dump": True}

        apply_pending_migrations(db2, pop_plan, expected_pending_sha256=pop_plan["pending_plan_sha256"])
        pop_after = inspect_database_readonly(db2)
        results["case_2_populated_pre_v8"] = {
            "initial_state": pop_plan["database_state"],
            "pending": pop_plan["pending_migrations"],
            "after_state": pop_after["database_state"],
            "backup_restore_verified": backup_check.get("restore_evidence_verified", False),
            "pass": pop_plan["database_state"] == "populated_upgrade_ready" and pop_plan["pending_migrations"] == PHASE4_CHAIN and pop_after["database_state"] == "converged" and backup_check.get("restore_evidence_verified", False),
        }

        # 3. Partial drift refused
        db3, _ = new_db("db3")
        apply_pending_migrations(db3, inspect_database_readonly(db3), strip_extensions_flag=True)
        db3.rollback()
        db3.execute("begin")
        db3.execute("drop trigger ats_scrub_on_revision_delete on public.ats_source_revisions;")
        db3.execute("alter table public.resume_suggestions drop column decision;")
        db3.commit()
        drift_plan = inspect_database_readonly(db3)
        blocked_apply = False
        try:
            apply_pending_migrations(db3, drift_plan)
        except RuntimeError:
            blocked_apply = True
        results["case_3_partial_drift"] = {
            "state": drift_plan["database_state"],
            "safe_to_apply": drift_plan["safe_to_apply"],
            "blocked_apply": blocked_apply,
            "pass": drift_plan["database_state"] == "incompatible_or_partial_drift" and len(drift_plan["partial_migrations"]) >= 2 and not drift_plan["safe_to_apply"] and blocked_apply,
        }

        # 4. Converged & history hash drift
        db1.rollback()
        db1.execute("begin")
        db1.execute("update public.schema_migration_history set file_sha256 = repeat('0', 64) where filename = 'product-assurance-phase-4.1.sql';")
        db1.commit()
        hash_drift = inspect_database_readonly(db1)
        results["case_4_converged_and_hash_drift"] = {
            "converged_was_clean": converged_plan["database_state"] == "converged",
            "hash_drift_detected": any(i["type"] == "migration_hash_drift" for i in hash_drift["incompatibilities"]),
            "safe_after_drift": hash_drift["safe_to_apply"],
            "pass": converged_plan["database_state"] == "converged" and any(i["type"] == "migration_hash_drift" for i in hash_drift["incompatibilities"]) and not hash_drift["safe_to_apply"],
        }

        # 5. Incompatible DB (missing roles + orphan rows)
        db5, _ = new_db("db5", with_roles=False)
        missing_roles_plan = inspect_database_readonly(db5)
        db5.rollback()
        db5.execute("begin")
        db5.execute("create role anon; create role authenticated; create role service_role nologin bypassrls; create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;")
        db5.commit()
        apply_pending_migrations(db5, inspect_database_readonly(db5), strip_extensions_flag=True)
        db5.rollback()
        db5.execute("begin")
        uid = "11111111-1111-1111-1111-111111111111"
        db5.execute("insert into public.users(id,email,full_name,password_hash,auth_provider) values (%s,'orph@example.com','Orph','x','email')", (uid,))
        db5.execute("alter table public.ats_analyses disable trigger all;")
        db5.execute("insert into public.ats_analyses(id,user_id,job_description_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,'22222222-2222-2222-2222-222222222222','completed',0,'{}'::jsonb)", (uid,))
        db5.execute("alter table public.ats_analyses enable trigger all;")
        db5.commit()
        orphan_plan = inspect_database_readonly(db5)
        results["case_5_incompatible"] = {
            "missing_roles_detected": any(i["type"] == "missing_roles" for i in missing_roles_plan["incompatibilities"]),
            "orphan_detected": any(i["type"] == "orphan_rows" for i in orphan_plan["incompatibilities"]),
            "safe_to_apply_orphan": orphan_plan["safe_to_apply"],
            "pass": any(i["type"] == "missing_roles" for i in missing_roles_plan["incompatibilities"]) and any(i["type"] == "orphan_rows" for i in orphan_plan["incompatibilities"]) and not orphan_plan["safe_to_apply"],
        }

        # 6. Safeguard checks: precise project ref (reject substring), fake PGDMP rejection, missing apply flags blocked
        sub_blocked = False
        try:
            verify_target_project_identity("abcdef", host="db.xabcdefy123456.supabase.co", db_name="postgres", dsn_user="postgres", db_user="postgres")
        except RuntimeError:
            sub_blocked = True

        exact_ok = True
        try:
            verify_target_project_identity("abcdefghijklmnopqrst", host="db.abcdefghijklmnopqrst.supabase.co", db_name="postgres", dsn_user="postgres", db_user="postgres")
        except RuntimeError:
            exact_ok = False

        fake_dump = tmp / "fake.dump"
        fake_dump.write_bytes(b"PGDMP" + b"\x00" * 256)
        fake_sha = file_sha256(fake_dump)
        fake_ev = tmp / "fake-ev.json"
        fake_ev.write_text(json.dumps({"restore_verified": True, "exit_code": 0, "backup_sha256": fake_sha}), encoding="utf-8")
        fake_blocked = False
        try:
            verify_backup_and_restore_evidence(fake_dump, fake_sha, fake_ev)
        except RuntimeError:
            fake_blocked = True

        cli_missing_proc = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()), "--apply", "--i-have-owner-approval"],
            env={**os.environ, "TARGET_DATABASE_URL": uri2},
            capture_output=True,
            text=True,
        )
        results["case_6_remote_apply_safeguards"] = {
            "substring_project_ref_rejected": sub_blocked,
            "exact_supabase_project_ref_accepted": exact_ok,
            "fake_pgdmp_header_rejected": fake_blocked,
            "missing_remote_apply_args_exit_2": cli_missing_proc.returncode == 2,
            "pass": sub_blocked and exact_ok and fake_blocked and cli_missing_proc.returncode == 2,
        }

        # 7. Legitimate nullable historical JD reference & deleted source with preserved score
        db7, _ = new_db("db7")
        apply_pending_migrations(db7, inspect_database_readonly(db7), strip_extensions_flag=True)
        db7.rollback()
        db7.execute("begin")
        u7 = "77777777-7777-7777-7777-777777777771"
        jd7 = "77777777-7777-7777-7777-777777777772"
        a7_null = "77777777-7777-7777-7777-777777777773"
        a7_del = "77777777-7777-7777-7777-777777777774"
        db7.execute("insert into public.users(id,email,full_name,password_hash,auth_provider) values (%s,'u7@example.com','U7','x','email')", (u7,))
        db7.execute("insert into public.job_descriptions(id,user_id,title,raw_text) values (%s,%s,'JD7','text')", (jd7, u7))
        db7.execute("insert into public.ats_analyses(id,user_id,job_description_id,status,overall_score,breakdown) values (%s,%s,null,'completed',72,'{}'::jsonb)", (a7_null, u7))
        db7.execute("insert into public.ats_analyses(id,user_id,job_description_id,status,overall_score,breakdown) values (%s,%s,%s,'completed',84,'{}'::jsonb)", (a7_del, u7, jd7))
        db7.execute("delete from public.job_descriptions where id=%s", (jd7,))
        db7.commit()
        plan7 = inspect_database_readonly(db7)
        preserved_score = _scalar(db7, "select overall_score from public.ats_analyses where id=%s", (a7_del,))
        results["case_7_nullable_and_deleted_jd_preserved"] = {
            "null_jd_refs": plan7["nullable_references"].get("ats_analyses_null_jd_refs"),
            "dangling_jd_refs": plan7["orphans"].get("ats_analyses_dangling_jd_refs"),
            "preserved_score": float(preserved_score) if preserved_score is not None else None,
            "safe_to_apply": plan7["safe_to_apply"],
            "pass": (
                plan7["nullable_references"].get("ats_analyses_null_jd_refs") == 2
                and plan7["orphans"].get("ats_analyses_dangling_jd_refs") == 0
                and float(preserved_score) == 84.0
                and plan7["safe_to_apply"]
            ),
        }

        # 8. Genuine non-NULL dangling JD reference & foreign-owner source reference
        db8, _ = new_db("db8")
        db8.rollback()
        db8.execute("begin")
        for f in ("supabase-schema.sql", "supabase-grants.sql", "username-public-profile.sql"):
            sql = (SCHEMA / f).read_text(encoding="utf-8-sig")
            if f == "supabase-schema.sql":
                sql = strip_extensions(sql)
            db8.execute(sql)
        u8a = "88888888-8888-8888-8888-888888888881"
        u8b = "88888888-8888-8888-8888-888888888882"
        jd8b = "88888888-8888-8888-8888-888888888883"
        db8.execute("insert into public.users(id,email,full_name,password_hash,auth_provider) values (%s,'u8a@example.com','U8A','x','email'), (%s,'u8b@example.com','U8B','x','email')", (u8a, u8b))
        db8.execute("insert into public.job_descriptions(id,user_id,title,raw_text) values (%s,%s,'JD8B','text')", (jd8b, u8b))
        db8.execute("insert into public.ats_analyses(id,user_id,job_description_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,'88888888-8888-8888-8888-888888888899','completed',50,'{}'::jsonb)", (u8a,))
        db8.execute("insert into public.ats_analyses(id,user_id,job_description_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,%s,'completed',60,'{}'::jsonb)", (u8a, jd8b))
        db8.commit()
        plan8 = inspect_database_readonly(db8)
        results["case_8_dangling_and_foreign_owner_refs"] = {
            "dangling_jd_refs": plan8["orphans"].get("ats_analyses_dangling_jd_refs"),
            "jd_owner_mismatch": plan8["ownership_mismatches"].get("ats_analyses_jd_owner_mismatch"),
            "safe_to_apply": plan8["safe_to_apply"],
            "pass": (
                plan8["orphans"].get("ats_analyses_dangling_jd_refs") == 1
                and plan8["ownership_mismatches"].get("ats_analyses_jd_owner_mismatch") == 1
                and not plan8["safe_to_apply"]
            ),
        }

        # 9. Confirmed-source revision checks: allow legacy-path v8 & deleted-source cleared refs; block corrupted/cross-owner pairs
        db9, _ = new_db("db9")
        apply_pending_migrations(db9, inspect_database_readonly(db9), strip_extensions_flag=True)
        db9.rollback()
        db9.execute("begin")
        u9a = "99999999-9999-9999-9999-999999999991"
        u9b = "99999999-9999-9999-9999-999999999992"
        r9a = "99999999-9999-9999-9999-999999999993"
        rv9a = "99999999-9999-9999-9999-999999999994"
        jd9a = "99999999-9999-9999-9999-999999999995"
        rev_r9a = "99999999-9999-9999-9999-999999999996"
        rev_j9b = "99999999-9999-9999-9999-999999999997"
        jd9b = "99999999-9999-9999-9999-999999999998"
        db9.execute("insert into public.users(id,email,full_name,password_hash,auth_provider) values (%s,'u9a@example.com','U9A','x','email'), (%s,'u9b@example.com','U9B','x','email')", (u9a, u9b))
        db9.execute("insert into public.resumes(id,user_id,title) values (%s,%s,'R9A')", (r9a, u9a))
        db9.execute("insert into public.resume_versions(id,resume_id,user_id,version_number,raw_text) values (%s,%s,%s,1,'text')", (rv9a, r9a, u9a))
        db9.execute("insert into public.job_descriptions(id,user_id,title,raw_text) values (%s,%s,'JD9A','jd'), (%s,%s,'JD9B','jd')", (jd9a, u9a, jd9b, u9b))
        db9.execute(
            "insert into public.ats_source_revisions(id,user_id,resume_version_id,content_hash,content) values (%s,%s,%s,repeat('a',64),'{}'::jsonb)",
            (rev_r9a, u9a, rv9a),
        )
        db9.execute(
            "insert into public.ats_source_revisions(id,user_id,job_description_id,content_hash,content) values (%s,%s,%s,repeat('b',64),'{}'::jsonb)",
            (rev_j9b, u9b, jd9b),
        )
        db9.execute("alter table public.ats_analyses disable trigger all;")
        # 9a. Legitimate legacy-path v8 report without confirmed revisions
        db9.execute(
            "insert into public.ats_analyses(id,user_id,resume_version_id,job_description_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,%s,%s,'completed',88,%s::jsonb)",
            (u9a, rv9a, jd9a, json.dumps({"algorithm_version": V8})),
        )
        # 9b. Historical confirmed-source report whose source revision was cleared via ON DELETE SET NULL (both source & rev null)
        db9.execute(
            "insert into public.ats_analyses(id,user_id,resume_version_id,job_description_id,resume_source_revision_id,job_source_revision_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,%s,null,%s,null,'completed',91,%s::jsonb)",
            (u9a, rv9a, rev_r9a, json.dumps({"algorithm_version": V7})),
        )
        db9.execute("alter table public.ats_analyses enable trigger all;")
        db9.commit()
        plan9_valid = inspect_database_readonly(db9)

        # 9c. Corrupted/cross-owner revision pair must still block
        db9.rollback()
        db9.execute("begin")
        db9.execute("alter table public.ats_analyses disable trigger all;")
        db9.execute(
            "insert into public.ats_analyses(id,user_id,resume_version_id,job_description_id,resume_source_revision_id,job_source_revision_id,status,overall_score,breakdown) values (gen_random_uuid(),%s,%s,%s,%s,%s,'completed',90,%s::jsonb)",
            (u9a, rv9a, jd9a, rev_r9a, rev_j9b, json.dumps({"algorithm_version": V7})),
        )
        db9.execute("alter table public.ats_analyses enable trigger all;")
        db9.commit()
        plan9_corrupt = inspect_database_readonly(db9)
        results["case_9_confirmed_source_revision_checks"] = {
            "valid_legacy_v8_and_deleted_source_safe": plan9_valid["safe_to_apply"],
            "corrupt_cross_owner_incompatibilities": [i["type"] for i in plan9_corrupt["incompatibilities"]],
            "corrupt_blocked": not plan9_corrupt["safe_to_apply"],
            "pass": (
                plan9_valid["safe_to_apply"]
                and any(i["type"] == "confirmed_source_revision_inconsistencies" for i in plan9_corrupt["incompatibilities"])
                and not plan9_corrupt["safe_to_apply"]
            ),
        }

    overall = all(v["pass"] for v in results.values())
    out = {"tool": "scripts/release/migration_planner.py", "results": results, "passed": overall}
    print(json.dumps(out, indent=2))
    return 0 if overall else 1


def main() -> int:
    ap = argparse.ArgumentParser(description="Career Copilot target PostgreSQL preflight and safe migration executor.")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--inspect", action="store_true")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--i-have-owner-approval", action="store_true")
    ap.add_argument("--expected-project-ref", default="")
    ap.add_argument("--backup-file", default="")
    ap.add_argument("--backup-sha256", default="")
    ap.add_argument("--backup-restore-evidence", default="")
    ap.add_argument("--expected-pending-sha256", default="")
    args = ap.parse_args()

    if args.self_test:
        return self_test()

    if not (args.inspect or args.apply):
        print("Specify --inspect, --apply, or --self-test.", file=sys.stderr)
        return 2

    dsn = os.environ.get("TARGET_DATABASE_URL", "").strip()
    if not dsn:
        print("BLOCKED: TARGET_DATABASE_URL environment variable is required.", file=sys.stderr)
        return 2

    if not args.expected_project_ref.strip():
        print("BLOCKED: --expected-project-ref is required for target database identification.", file=sys.stderr)
        return 2

    if args.apply:
        missing = []
        if not args.i_have_owner_approval:
            missing.append("--i-have-owner-approval")
        if not args.expected_pending_sha256.strip():
            missing.append("--expected-pending-sha256")
        if not args.backup_file.strip():
            missing.append("--backup-file")
        if not args.backup_sha256.strip():
            missing.append("--backup-sha256")
        if not args.backup_restore_evidence.strip():
            missing.append("--backup-restore-evidence")
        if missing:
            print(f"BLOCKED: Remote --apply requires all mandatory safety arguments; missing: {', '.join(missing)}", file=sys.stderr)
            return 2
        if not SHA256_RE.fullmatch(args.expected_pending_sha256.strip()):
            print("BLOCKED: --expected-pending-sha256 must be a valid 64-character hex digest.", file=sys.stderr)
            return 2
        try:
            verify_backup_and_restore_evidence(
                Path(args.backup_file),
                args.backup_sha256,
                Path(args.backup_restore_evidence),
            )
        except Exception as exc:
            print(f"BLOCKED: Backup/restoration check failed: {exc}", file=sys.stderr)
            return 2

    with psycopg.connect(dsn, autocommit=False) as db:
        plan = inspect_database_readonly(db, expected_project_ref=args.expected_project_ref, dsn=dsn)
        print(json.dumps(plan, indent=2))
        if args.apply:
            try:
                applied = apply_pending_migrations(
                    db,
                    plan,
                    expected_project_ref=args.expected_project_ref,
                    dsn=dsn,
                    expected_pending_sha256=args.expected_pending_sha256,
                )
            except Exception as exc:
                print(f"BLOCKED: Migration apply aborted: {exc}", file=sys.stderr)
                return 1
            print(json.dumps({"applied_now": applied, "pending_plan_sha256": plan["pending_plan_sha256"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
