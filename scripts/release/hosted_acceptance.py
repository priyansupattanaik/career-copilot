"""Tracked Release-Candidate Hosted Staging Acceptance Harness.

Self-contained release tool (zero dependencies on audit-output/).
DO NOT RUN LIVE WITHOUT EXPLICIT OWNER STAGING AUTHORIZATION.
Requires --i-have-staging-authorization, --expected-project-ref, HTTPS
non-production origins, and real owner-controlled mailboxes.

Safeguards:
- Separates initial replay acceptance from post-restart persistence acceptance:
  post-restart acceptance is NEVER marked passed unless a verified restart occurs
  (`--phase initial` + owner service restart + `--phase post-restart`, or an
  actual server restart hook in `--self-test`).
- Validates target Supabase project ref and HTTPS origins before transmitting
  any credentials or creating test accounts.
- Never forwards app Bearer tokens to Supabase signed URLs or external origins.
- Keeps hosted proxy X-Forwarded-For spoofing verification explicitly open
  for live staging verification.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import socket
import struct
import sys
import time
import zlib
from contextlib import ExitStack
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock, Thread
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx

ROOT = Path(__file__).resolve().parents[2]
SCHEMA = ROOT / "docs" / "database"
sys.path.insert(0, str(Path(__file__).resolve().parent))
import migration_planner as mp  # noqa: E402

FORBIDDEN_LIVE_DOMAINS = ("example.com", "example.org", "example.net", ".invalid", ".test", ".localhost")
PROJECT_REF_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_http(url: str, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            r = httpx.get(url, timeout=1.5, trust_env=False)
            if r.status_code < 500:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Service did not become ready at {url}")


def pdf_bytes(text: str) -> bytes:
    ops = [b"BT", b"/F1 11 Tf", b"40 750 Td"]
    for idx, line in enumerate(text.splitlines()):
        safe = line.encode("ascii", "ignore").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
        if idx > 0:
            ops.append(b"0 -18 Td")
        ops.append(b"(" + safe + b") Tj")
    ops.append(b"ET")
    stream = b"\n".join(ops)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for pos, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{pos} 0 obj\n".encode())
        out.extend(body)
        out.extend(b"\nendobj\n")
    xref = len(output := out)
    output.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets[1:]:
        output.extend(f"{off:010d} 00000 n \n".encode())
    output.extend(f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(output)


def tiny_png_bytes(variant: int = 1) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    w, h = 8, 8
    rgb = (40 * max(1, variant), 110, 170, 255)
    raw_rows = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw_rows))
        + chunk(b"IEND", b"")
    )


def validate_real_email(email: str, *, allow_synthetic: bool = False) -> None:
    cleaned = email.strip().lower()
    if "@" not in cleaned:
        raise ValueError(f"Invalid test email: {email}")
    if not allow_synthetic:
        domain = cleaned.split("@", 1)[1]
        if any(domain == d.lstrip(".") or domain.endswith(d) for d in FORBIDDEN_LIVE_DOMAINS):
            raise ValueError(f"Refusing placeholder mailbox domain in live staging mode: {email}")


def load_synthetic_allowlist(allowlist_path: Path) -> list[dict]:
    if not allowlist_path.is_file():
        return []
    data = json.loads(allowlist_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("accounts"), list):
        raise ValueError(f"Invalid synthetic allowlist format: {allowlist_path}")
    return data["accounts"]


def record_synthetic_allowlist(allowlist_path: Path, expected_project_ref: str, entry: dict) -> None:
    accounts = load_synthetic_allowlist(allowlist_path)
    accounts = [a for a in accounts if not (a.get("email", "").lower() == entry["email"].lower() and a.get("user_id") == entry["user_id"])]
    accounts.append(entry)
    allowlist_path.parent.mkdir(parents=True, exist_ok=True)
    allowlist_path.write_text(
        json.dumps({"expected_project_ref": expected_project_ref, "accounts": accounts}, indent=2),
        encoding="utf-8",
    )


def assert_account_in_allowlist(allowlist_path: Path, email: str, user_id: str) -> None:
    if not email or not user_id:
        raise RuntimeError("Refusing destructive account operation: exact email and user_id are required.")
    accounts = load_synthetic_allowlist(allowlist_path)
    matched = any(
        str(a.get("email", "")).strip().lower() == email.strip().lower()
        and str(a.get("user_id", "")).strip() == str(user_id).strip()
        and a.get("synthetic_only") is True
        for a in accounts
    )
    if not matched:
        raise RuntimeError(f"BLOCKED: Account ({email}, {user_id}) is not in the synthetic allowlist {allowlist_path}.")


def validate_staging_targets(
    *,
    api_url: str,
    fe_url: str,
    supa_url: str,
    expected_project_ref: str,
    live_mode: bool,
) -> None:
    ref = expected_project_ref.strip()
    if not PROJECT_REF_RE.fullmatch(ref):
        raise ValueError(f"Invalid --expected-project-ref '{expected_project_ref}': must match {PROJECT_REF_RE.pattern}")
    parsed_supa = urlparse(supa_url)
    parsed_api = urlparse(api_url)
    parsed_fe = urlparse(fe_url) if fe_url else None

    if live_mode:
        for label, p in (("STAGING_API_URL", parsed_api), ("STAGING_FRONTEND_URL", parsed_fe), ("STAGING_SUPABASE_URL", parsed_supa)):
            if not p or p.scheme != "https" or not p.netloc:
                raise ValueError(f"{label} must be a valid https:// origin in live staging mode")
            if (p.hostname or "").lower() in {"127.0.0.1", "localhost"}:
                raise ValueError(f"{label} cannot point to localhost in live staging mode")
        expected_host = f"{ref.lower()}.supabase.co"
        if (parsed_supa.hostname or "").lower() != expected_host:
            raise ValueError(
                f"Supabase URL host '{parsed_supa.hostname}' does not match expected project ref '{expected_host}'"
            )


def safe_download_headers(download_url: str, *, api_url: str, supa_url: str, app_token: str) -> dict[str, str]:
    parsed = urlparse(download_url)
    api_parsed = urlparse(api_url)
    supa_parsed = urlparse(supa_url)
    if parsed.scheme not in {"https", "http"} or not parsed.netloc:
        raise ValueError(f"Untrusted download URL: {download_url}")
    origin = (parsed.scheme, parsed.netloc)
    if origin == (api_parsed.scheme, api_parsed.netloc):
        return {"Authorization": f"Bearer {app_token}"}
    if origin == (supa_parsed.scheme, supa_parsed.netloc):
        return {}
    raise ValueError(f"Refusing download from untrusted origin: {parsed.netloc}")


def err_code(resp: httpx.Response | None) -> str | None:
    if resp is None or not resp.content:
        return None
    try:
        body = resp.json()
    except Exception:
        return None
    if isinstance(body, dict):
        if isinstance(body.get("error"), dict):
            return body["error"].get("code")
        return body.get("code")
    return None


def complete_email_confirmation(
    client: httpx.Client,
    *,
    api_url: str,
    supa_url: str,
    supa_key: str,
    callback_url: str,
    email: str,
) -> dict:
    parsed = urlparse(callback_url)
    params = {k: v[0] for k, v in parse_qs(parsed.query).items()}
    frag_params = {k: v[0] for k, v in parse_qs(parsed.fragment).items()}
    merged = {**params, **frag_params}

    access_token = merged.get("access_token", "").strip()
    token_hash = merged.get("token_hash", "").strip()
    verify_type = merged.get("type", "signup").strip() or "signup"

    if not access_token and token_hash:
        v_resp = client.post(
            f"{supa_url}/auth/v1/verify",
            headers={"apikey": supa_key, "Content-Type": "application/json"},
            json={"token_hash": token_hash, "type": verify_type},
        )
        if v_resp.status_code not in (200, 201):
            return {"confirmed": False, "stage": "supabase_verify", "status": v_resp.status_code}
        v_data = v_resp.json() or {}
        access_token = v_data.get("access_token") or ((v_data.get("session") or {}).get("access_token") or "")

    if not access_token:
        return {"confirmed": False, "stage": "missing_access_token"}

    c_resp = client.post(
        f"{api_url}/api/v1/auth/confirm-email",
        json={"access_token": access_token},
    )
    return {"confirmed": c_resp.status_code == 200, "stage": "api_confirm_email", "status": c_resp.status_code, "email": email}


def execute_suite(
    *,
    api_url: str,
    fe_url: str,
    supa_url: str,
    supa_key: str,
    expected_project_ref: str,
    owner_email: str,
    other_email: str,
    confirm_callback_owner: str = "",
    confirm_callback_other: str = "",
    allow_synthetic_domains: bool = False,
    live_mode: bool = False,
    restart_hook=None,
    defer_erasure_state_path: Path | None = None,
    erasure_verifier=None,
    allowlist_file: Path | None = None,
) -> dict:
    validate_staging_targets(
        api_url=api_url,
        fe_url=fe_url,
        supa_url=supa_url,
        expected_project_ref=expected_project_ref,
        live_mode=live_mode,
    )
    validate_real_email(owner_email, allow_synthetic=allow_synthetic_domains)
    validate_real_email(other_email, allow_synthetic=allow_synthetic_domains)
    if owner_email.strip().lower() == other_email.strip().lower():
        raise ValueError("Owner and second test accounts must be distinct.")

    report: dict = {
        "tool": "scripts/release/hosted_acceptance.py",
        "expected_project_ref": expected_project_ref,
        "checks": [],
        "open_requirements": {
            "hosted_proxy_spoof_verification": {
                "status": "open_requires_hosted_staging",
                "verified": False,
                "note": "Private-network FORWARDED_ALLOW_IPS CIDRs do not establish trusted proxy identity without live Render edge testing.",
            }
        },
    }

    def check(name: str, ok: bool, detail=None) -> None:
        report["checks"].append({"name": name, "pass": bool(ok), "detail": detail})
        print(("PASS " if ok else "FAIL ") + name, flush=True)

    run_tag = uuid4().hex[:8]
    password = f"RcStage-{uuid4().hex[:10]}!"

    with httpx.Client(timeout=30.0, trust_env=False) as client:
        # 1. Verify health & target readiness BEFORE transmitting any account credentials
        live = client.get(f"{api_url}/api/v1/health/live")
        ready = client.get(f"{api_url}/api/v1/health/ready")
        health_ok = live.status_code == 200 and ready.status_code == 200 and ready.json().get("status") == "ready"
        check(
            "hosted_health_and_readiness",
            health_ok,
            {"live": live.status_code, "ready": ready.json() if ready.headers.get("content-type", "").startswith("application/json") else ready.status_code},
        )
        if not health_ok:
            raise RuntimeError("Staging API liveness/readiness check failed before credential transmission.")

        if fe_url:
            fe_resp = client.get(fe_url)
            check(
                "frontend_noindex_header_or_meta",
                fe_resp.status_code == 200 and "noindex" in fe_resp.headers.get("x-robots-tag", "").lower(),
                {"status": fe_resp.status_code, "x_robots_tag": fe_resp.headers.get("x-robots-tag")},
            )

        # 2. Register owner + second account; unconfirmed rejected; callback confirms -> sign-in
        def register_user(email: str, uname: str, full_name: str, cb_url: str) -> str:
            su = client.post(
                f"{supa_url}/auth/v1/signup",
                headers={"apikey": supa_key, "Content-Type": "application/json"},
                json={"email": email, "password": password, "options": {"emailRedirectTo": f"{fe_url}/sign-in" if fe_url else "/sign-in"}},
            )
            uid = (su.json() or {}).get("id") or ((su.json() or {}).get("user") or {}).get("id")
            if su.status_code not in (200, 201) or not uid:
                raise RuntimeError(f"Synthetic signup failed or account already exists: status={su.status_code}")
            if allowlist_file is not None:
                record_synthetic_allowlist(allowlist_file, expected_project_ref, {
                    "email": email,
                    "user_id": str(uid),
                    "run_tag": run_tag,
                    "synthetic_only": True,
                })
            app_su = client.post(
                f"{api_url}/api/v1/auth/sign-up",
                json={"email": email, "password": password, "full_name": full_name, "username": uname, "supabase_uid": uid},
            )
            unconf = client.post(f"{api_url}/api/v1/auth/sign-in", json={"identifier": email, "password": password})
            if app_su.status_code != 201 or unconf.status_code not in (401, 403):
                raise RuntimeError(f"Unconfirmed signup/rejection check failed: app_su={app_su.status_code}, unconf={unconf.status_code}")
            if cb_url:
                res = complete_email_confirmation(client, api_url=api_url, supa_url=supa_url, supa_key=supa_key, callback_url=cb_url, email=email)
                if not res["confirmed"]:
                    raise RuntimeError(f"Confirmation callback failed: {res}")
            si = client.post(f"{api_url}/api/v1/auth/sign-in", json={"identifier": email, "password": password})
            if si.status_code != 200 or not si.json().get("access_token"):
                raise RuntimeError(f"Confirmed sign-in failed: {si.status_code}")
            return si.json()["access_token"]

        owner_tok = register_user(owner_email, f"stg_{run_tag}", "Staging Owner", confirm_callback_owner)
        other_tok = register_user(other_email, f"stg2_{run_tag}", "Staging Bystander", confirm_callback_other)
        owner_hdrs = {"Authorization": f"Bearer {owner_tok}"}
        other_hdrs = {"Authorization": f"Bearer {other_tok}"}
        check("auth_unconfirmed_rejected_confirmation_and_dual_signin", True, {"owner_confirmed": True, "second_confirmed": True})

        # 3. Upload real multi-line PDF, check private bucket 403, origin-validated download, foreign 404
        marker = f"ZZHOSTEDMARKER{run_tag.upper()}"
        resume_text = (
            f"Staging Candidate\n"
            f"staging@northwind-eval.invalid\n\n"
            f"SUMMARY\n"
            f"Senior Backend Engineer building reliable Python FastAPI and PostgreSQL systems {marker}.\n\n"
            f"EXPERIENCE\n"
            f"Northwind Systems - Staff Software Engineer (2022 - Present)\n"
            f"Designed and operated Python FastAPI microservices backed by PostgreSQL with automated {marker} audits.\n\n"
            f"EDUCATION\n"
            f"BSc Computer Science\n\n"
            f"SKILLS\n"
            f"Python, FastAPI, PostgreSQL, Docker, REST APIs, {marker}\n"
        )
        pdf = pdf_bytes(resume_text)
        up = client.post(f"{api_url}/api/v1/resumes", headers=owner_hdrs, files={"file": ("staging.pdf", pdf, "application/pdf")}, data={"title": "Staging Resume"})
        if up.status_code != 201:
            raise RuntimeError(f"Resume upload failed: status={up.status_code} body={up.text[:400]}")
        rid = ((up.json() or {}).get("resume") or {}).get("id")
        vid = ((up.json() or {}).get("version") or {}).get("id")
        storage_path = ((up.json() or {}).get("version") or {}).get("storage_path")

        direct_priv = client.get(f"{supa_url}/storage/v1/object/career-copilot-files/candidate-documents/{storage_path}", headers={"apikey": supa_key})
        prev = client.get(f"{api_url}/api/v1/resumes/{rid}/preview", headers=owner_hdrs)
        dl_url = (prev.json() or {}).get("download_url", "")
        dl_hdrs = safe_download_headers(dl_url, api_url=api_url, supa_url=supa_url, app_token=owner_tok)
        dl = client.get(dl_url, headers=dl_hdrs)
        external_hdrs = safe_download_headers(f"{supa_url}/storage/v1/object/sign/career-copilot-files/x?token=t", api_url=api_url, supa_url=supa_url, app_token=owner_tok)
        foreign_prev = client.get(f"{api_url}/api/v1/resumes/{rid}/preview", headers=other_hdrs)

        check(
            "storage_private_upload_origin_validated_download_and_foreign_block",
            up.status_code == 201
            and bool(storage_path)
            and direct_priv.status_code in (400, 401, 403)
            and dl.status_code == 200
            and dl.content.startswith(b"%PDF-")
            and external_hdrs == {}
            and foreign_prev.status_code in (403, 404),
            {"direct_priv": direct_priv.status_code, "dl": dl.status_code, "dl_pdf": dl.content.startswith(b"%PDF-"), "foreign": foreign_prev.status_code},
        )

        # 4. Avatar upload, replacement, deletion
        av1 = client.post(f"{api_url}/api/v1/profile/avatar", headers=owner_hdrs, files={"file": ("a1.png", tiny_png_bytes(1), "image/png")})
        av2 = client.post(f"{api_url}/api/v1/profile/avatar", headers=owner_hdrs, files={"file": ("a2.png", tiny_png_bytes(2), "image/png")})
        av_del = client.delete(f"{api_url}/api/v1/profile/avatar", headers=owner_hdrs)
        check("avatar_upload_replace_and_delete", av1.status_code in (200, 201) and av2.status_code in (200, 201) and av_del.status_code in (200, 204), {"av1": av1.status_code, "av2": av2.status_code, "av_del": av_del.status_code})

        # 5. ATS pre-delete marker confirmed -> delete 204 -> post-delete 200 evidence scrubbed + score preserved
        client.post(f"{api_url}/api/v1/resume-versions/{vid}/confirm", headers=owner_hdrs)
        jd = client.post(f"{api_url}/api/v1/job-descriptions", headers=owner_hdrs, json={"title": "Backend Engineer", "company": "Northwind", "role_title": "Backend Engineer", "raw_text": f"Requirements: Python, PostgreSQL, {marker}."})
        jd_id = (jd.json() or {}).get("id")
        client.post(f"{api_url}/api/v1/job-descriptions/{jd_id}/confirm", headers=owner_hdrs)
        ats = client.post(f"{api_url}/api/v1/ats-analyses", headers=owner_hdrs, json={"resume_version_id": vid, "job_description_id": jd_id})
        aid = (ats.json() or {}).get("id")
        score_before = (ats.json() or {}).get("overall_score")

        ev_before = client.get(f"{api_url}/api/v1/ats-analyses/{aid}/evidence", headers=owner_hdrs)
        marker_present_before = ev_before.status_code == 200 and marker in ev_before.text

        del_res = client.delete(f"{api_url}/api/v1/resumes/{rid}", headers=owner_hdrs)
        rep_after = client.get(f"{api_url}/api/v1/ats-analyses/{aid}", headers=owner_hdrs)
        ev_after = client.get(f"{api_url}/api/v1/ats-analyses/{aid}/evidence", headers=owner_hdrs)
        score_after = (rep_after.json() or {}).get("overall_score") if rep_after.status_code == 200 else None
        rows_after = ev_after.json() if ev_after.status_code == 200 else []
        check(
            "ats_marker_verified_before_and_scrubbed_after_delete",
            ats.status_code in (200, 201)
            and marker_present_before
            and del_res.status_code == 204
            and rep_after.status_code == 200
            and ev_after.status_code == 200
            and len(rows_after) > 0
            and marker not in ev_after.text
            and all(r.get("match_status") == "unavailable" for r in rows_after)
            and score_after == score_before,
            {"marker_before": marker_present_before, "ev_after_status": ev_after.status_code, "score_before": score_before, "score_after": score_after},
        )

        # 6a. Initial replay protection (interview + learning path)
        op_iv = str(uuid4())
        iv_payload = {
            "operation_id": op_iv,
            "session": {"mode": "behavioural", "target_role": "Backend Engineer", "question_count": 1},
            "questions": [{"question_key": "q1", "position": 1, "question": "Describe an incident."}],
            "responses": [{"question_key": "q1", "position": 1, "typed_response": "Fixed query plan and verified latency drop."}],
        }
        iv_create = client.post(f"{api_url}/api/v1/interviews/commit", headers=owner_hdrs, json=iv_payload)
        sid = ((iv_create.json() or {}).get("session") or {}).get("id") or (iv_create.json() or {}).get("id")
        iv_del = client.delete(f"{api_url}/api/v1/interviews/{sid}", headers=owner_hdrs)
        iv_gone = client.get(f"{api_url}/api/v1/interviews/{sid}", headers=owner_hdrs)
        iv_replay = client.post(f"{api_url}/api/v1/interviews/commit", headers=owner_hdrs, json=iv_payload)
        iv_list = client.get(f"{api_url}/api/v1/interviews", headers=owner_hdrs)

        prev_lp = client.post(f"{api_url}/api/v1/learning-paths/preview", headers=owner_hdrs, json={"mode": "learn_skill", "skill_query": "fastapi", "starting_level": "intermediate", "known_skills": ["python"]})
        op_lp = f"lp-{run_tag}-{uuid4().hex[:6]}"
        lp_payload = {
            "mode": "learn_skill",
            "skill_query": "fastapi",
            "starting_level": "intermediate",
            "known_skills": ["python"],
            "expected_proposal_fingerprint": prev_lp.json().get("proposal_fingerprint"),
            "idempotency_key": op_lp,
        }
        lp_create = client.post(f"{api_url}/api/v1/learning-paths/commit", headers=owner_hdrs, json=lp_payload)
        lp_id = ((lp_create.json() or {}).get("learning_path") or lp_create.json() or {}).get("id")
        lp_del = client.delete(f"{api_url}/api/v1/learning-paths/{lp_id}", headers=owner_hdrs)
        lp_gone = client.get(f"{api_url}/api/v1/learning-paths/{lp_id}", headers=owner_hdrs)
        lp_replay = client.post(f"{api_url}/api/v1/learning-paths/commit", headers=owner_hdrs, json=lp_payload)
        lp_list = client.get(f"{api_url}/api/v1/learning-paths", headers=owner_hdrs)

        initial_replay_ok = (
            iv_create.status_code == 201 and iv_del.status_code == 204 and iv_gone.status_code == 404
            and iv_replay.status_code == 409 and err_code(iv_replay) == "operation_retired"
            and sid not in json.dumps(iv_list.json())
            and lp_create.status_code == 201 and lp_del.status_code == 204 and lp_gone.status_code == 404
            and lp_replay.status_code == 409 and err_code(lp_replay) == "operation_retired"
            and lp_id not in json.dumps(lp_list.json())
        )
        check(
            "replay_protection_initial_interview_and_learning",
            initial_replay_ok,
            {"iv_replay": (iv_replay.status_code, err_code(iv_replay)), "lp_replay": (lp_replay.status_code, err_code(lp_replay))},
        )

        # 6b. Post-restart replay acceptance — strictly requires an ACTUAL server restart
        if defer_erasure_state_path is not None:
            defer_erasure_state_path.write_text(
                json.dumps({
                    "api_url": api_url,
                    "owner_email": owner_email,
                    "other_email": other_email,
                    "owner_token": owner_tok,
                    "other_token": other_tok,
                    "storage_path": storage_path,
                    "iv_payload": iv_payload,
                    "lp_payload": lp_payload,
                }),
                encoding="utf-8",
            )
            os.chmod(defer_erasure_state_path, 0o600) if os.name != "nt" else None
            report["replay_protection_post_restart"] = {
                "status": "pending_staging_restart",
                "verified": False,
                "pass": False,
                "note": "Restart the staging service now, then execute --phase post-restart --state-file ...",
            }
            report["account_erasure_deferred_for_post_restart"] = True
            report["passed"] = all(c["pass"] for c in report["checks"])
            report["post_restart_verified"] = False
            report["overall_complete"] = False
            return report

        post_restart_verified = False
        post_restart_detail = {"status": "open_requires_staging_restart", "verified": False}
        if restart_hook is not None:
            restart_meta = restart_hook() or {}
            if not restart_meta.get("restarted"):
                raise RuntimeError("restart_hook did not confirm an actual service instance restart")
            post_iv = client.post(f"{api_url}/api/v1/interviews/commit", headers=owner_hdrs, json=iv_payload)
            post_lp = client.post(f"{api_url}/api/v1/learning-paths/commit", headers=owner_hdrs, json=lp_payload)
            post_restart_verified = (
                post_iv.status_code == 409 and err_code(post_iv) == "operation_retired"
                and post_lp.status_code == 409 and err_code(post_lp) == "operation_retired"
            )
            post_restart_detail = {
                "status": "verified" if post_restart_verified else "failed",
                "verified": post_restart_verified,
                "post_iv": (post_iv.status_code, err_code(post_iv)),
                "post_lp": (post_lp.status_code, err_code(post_lp)),
                **restart_meta,
            }
        check("replay_protection_post_restart", post_restart_verified, post_restart_detail)

        # 7. Complete account erasure + second account preservation
        acc_del = client.request("DELETE", f"{api_url}/api/v1/account", headers=owner_hdrs, json={"confirmation": "DELETE MY ACCOUNT", "email": owner_email})
        deleted_tok_prof = client.get(f"{api_url}/api/v1/profile", headers=owner_hdrs)
        other_prof = client.get(f"{api_url}/api/v1/profile", headers=other_hdrs)
        extra_erasure = erasure_verifier(owner_email, storage_path) if erasure_verifier else {"checked_extra": False}
        check(
            "account_erasure_and_second_account_preserved",
            acc_del.status_code == 204 and deleted_tok_prof.status_code == 401 and other_prof.status_code == 200
            and extra_erasure.get("erased_ok", True),
            {"delete_status": acc_del.status_code, "deleted_token_status": deleted_tok_prof.status_code, "second_account_status": other_prof.status_code, **extra_erasure},
        )

    report["post_restart_verified"] = post_restart_verified
    report["passed"] = all(c["pass"] for c in report["checks"]) and post_restart_verified
    report["overall_complete"] = report["passed"]
    return report


def run_post_restart_phase(state_file: Path, *, allowlist_file: Path | None = None) -> dict:
    """Phase 2 of two-step live acceptance: verify replay stays retired after staging restart, then erase test accounts."""
    state = json.loads(state_file.read_text(encoding="utf-8"))
    api_url = state["api_url"]
    owner_hdrs = {"Authorization": f"Bearer {state['owner_token']}"}
    other_hdrs = {"Authorization": f"Bearer {state['other_token']}"}
    checks = []
    with httpx.Client(timeout=30.0, trust_env=False) as client:
        wait_http(f"{api_url}/api/v1/health/live", timeout=30.0)
        post_iv = client.post(f"{api_url}/api/v1/interviews/commit", headers=owner_hdrs, json=state["iv_payload"])
        post_lp = client.post(f"{api_url}/api/v1/learning-paths/commit", headers=owner_hdrs, json=state["lp_payload"])
        replay_ok = (
            post_iv.status_code == 409 and err_code(post_iv) == "operation_retired"
            and post_lp.status_code == 409 and err_code(post_lp) == "operation_retired"
        )
        checks.append({"name": "replay_protection_post_restart", "pass": replay_ok, "detail": {"post_iv": (post_iv.status_code, err_code(post_iv)), "post_lp": (post_lp.status_code, err_code(post_lp))}})

        if allowlist_file is not None:
            owner_prof_id = ((client.get(f"{api_url}/api/v1/profile", headers=owner_hdrs).json() or {}).get("user") or {}).get("id", "")
            other_prof_id = ((client.get(f"{api_url}/api/v1/profile", headers=other_hdrs).json() or {}).get("user") or {}).get("id", "")
            assert_account_in_allowlist(allowlist_file, state["owner_email"], owner_prof_id)
            assert_account_in_allowlist(allowlist_file, state["other_email"], other_prof_id)

        acc_del = client.request("DELETE", f"{api_url}/api/v1/account", headers=owner_hdrs, json={"confirmation": "DELETE MY ACCOUNT", "email": state["owner_email"]})
        deleted_tok_prof = client.get(f"{api_url}/api/v1/profile", headers=owner_hdrs)
        other_prof = client.get(f"{api_url}/api/v1/profile", headers=other_hdrs)
        acc2_del = client.request("DELETE", f"{api_url}/api/v1/account", headers=other_hdrs, json={"confirmation": "DELETE MY ACCOUNT", "email": state["other_email"]})
        erasure_ok = acc_del.status_code == 204 and deleted_tok_prof.status_code == 401 and other_prof.status_code == 200 and acc2_del.status_code == 204
        checks.append({"name": "account_erasure_and_second_account_preserved", "pass": erasure_ok})

    try:
        state_file.unlink()
    except OSError:
        pass
    return {"phase": "post-restart", "checks": checks, "post_restart_verified": replay_ok, "passed": all(c["pass"] for c in checks)}


def run_local_self_test() -> int:
    """Test hosted_acceptance.py self-contained against real PostgreSQL 18, FastAPI, real Uvicorn restart & controlled proxies."""
    import jwt as _jwt
    import psycopg
    import uvicorn
    from embedded_postgres import get_server
    from psycopg.rows import dict_row
    from psycopg.types.json import Jsonb

    sys.path.insert(0, str(ROOT / "backend"))
    from app.core.config import get_settings  # noqa: E402
    from app.core.logging import install_log_redaction  # noqa: E402
    from app.main import app  # noqa: E402

    install_log_redaction()
    import logging as _logging
    _logging.getLogger("httpx").setLevel(_logging.WARNING)
    _logging.getLogger("httpcore").setLevel(_logging.WARNING)

    # 1. Negative security/validation unit checks
    domain_blocked = False
    try:
        validate_real_email("fake@example.com", allow_synthetic=False)
    except ValueError:
        domain_blocked = True

    proj_mismatch_blocked = False
    try:
        validate_staging_targets(
            api_url="https://api-staging.onrender.com",
            fe_url="https://app-staging.vercel.app",
            supa_url="https://wrongref1234567890ab.supabase.co",
            expected_project_ref="rightref1234567890",
            live_mode=True,
        )
    except ValueError:
        proj_mismatch_blocked = True

    bearer_blocked = safe_download_headers("https://proj.supabase.co/storage/v1/object/sign/b/p?token=1", api_url="https://api.example.com", supa_url="https://proj.supabase.co", app_token="SECRET") == {}
    untrusted_blocked = False
    try:
        safe_download_headers("https://evil.attacker.invalid/steal", api_url="https://api.example.com", supa_url="https://proj.supabase.co", app_token="SECRET")
    except ValueError:
        untrusted_blocked = True

    OBJECTS: dict[str, bytes] = {}
    CONFIRMED: set[str] = set()
    USERS_AUTH: dict[str, str] = {}
    PG_SECRET = uuid4().hex * 2

    with ExitStack() as stack:
        tmp = Path(stack.enter_context(TemporaryDirectory(prefix="rc-host-")))
        pg = stack.enter_context(get_server(tmp / "postgres"))
        uri = pg.get_uri()
        db = stack.enter_context(psycopg.connect(uri, autocommit=True))
        db.execute(
            "create role anon; create role authenticated; create role service_role nologin bypassrls; "
            "create schema auth; create function auth.uid() returns uuid language sql stable as "
            "$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;"
        )
        for fname in mp.CHAIN:
            sql = (SCHEMA / fname).read_text(encoding="utf-8-sig")
            if fname == "supabase-schema.sql":
                sql = mp.strip_extensions(sql)
            db.execute(sql)

        col_types = {
            (t, c): d
            for t, c, d in db.execute(
                "select table_name, column_name, data_type from information_schema.columns where table_schema='public'"
            ).fetchall()
        }
        shim_conn = stack.enter_context(psycopg.connect(uri, autocommit=True, row_factory=dict_row))
        shim_lock = Lock()

        def _adapt(table: str, col: str, val):
            dt = col_types.get((table, col), "")
            if dt in ("jsonb", "json"):
                return Jsonb(val) if val is not None else None
            if isinstance(val, (dict, list)) and dt != "ARRAY":
                return Jsonb(val)
            return val

        def _where_clause(table: str, qparams: dict[str, list[str]]) -> tuple[str, list]:
            clauses, vals = [], []
            for col, raw_list in qparams.items():
                if col in {"select", "order", "limit", "offset", "on_conflict"}:
                    continue
                for raw in raw_list:
                    if "." not in raw:
                        continue
                    op, val = raw.split(".", 1)
                    qcol = f'"{col}"'
                    if op == "eq":
                        clauses.append(f"{qcol} = %s"); vals.append(val)
                    elif op == "neq":
                        clauses.append(f"{qcol} IS DISTINCT FROM %s"); vals.append(val)
                    elif op == "ilike":
                        clauses.append(f"{qcol}::text ILIKE %s"); vals.append(val.replace("*", "%"))
                    elif op == "lt":
                        clauses.append(f"{qcol} < %s"); vals.append(val)
                    elif op == "lte":
                        clauses.append(f"{qcol} <= %s"); vals.append(val)
                    elif op == "gt":
                        clauses.append(f"{qcol} > %s"); vals.append(val)
                    elif op == "gte":
                        clauses.append(f"{qcol} >= %s"); vals.append(val)
                    elif op == "is":
                        lv = val.lower()
                        if lv == "null":
                            clauses.append(f"{qcol} IS NULL")
                        elif lv == "true":
                            clauses.append(f"{qcol} IS TRUE")
                        elif lv == "false":
                            clauses.append(f"{qcol} IS FALSE")
                    elif op == "in":
                        inner = val.strip()
                        if inner.startswith("(") and inner.endswith(")"):
                            inner = inner[1:-1]
                        items = [x.strip().strip('"') for x in inner.split(",") if x.strip()]
                        clauses.append(f"{qcol}::text = ANY(%s)" if items else "1 = 0")
                        if items:
                            vals.append(items)
            return (" WHERE " + " AND ".join(clauses)) if clauses else "", vals

        class _SupaSimHandler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _send(self, code: int, body_bytes: bytes, ctype: str = "application/json", extra=None):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body_bytes)))
                for k, v in (extra or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body_bytes)

            def _send_json(self, code: int, payload, extra=None):
                self._send(code, json.dumps(payload, default=str).encode("utf-8"), extra=extra)

            def _handle(self):
                parsed = urlparse(self.path)
                path = parsed.path
                qparams = parse_qs(parsed.query)
                length = int(self.headers.get("Content-Length") or 0)
                raw_body = self.rfile.read(length) if length else b""

                # Auth routes
                if path == "/auth/v1/signup" and self.command == "POST":
                    b = json.loads(raw_body or b"{}")
                    em = str(b.get("email") or "").lower()
                    uid = str(uuid4())
                    USERS_AUTH[em] = uid
                    return self._send_json(200, {"id": uid, "email": em, "email_confirmed_at": None})
                if path == "/auth/v1/verify" and self.command == "POST":
                    b = json.loads(raw_body or b"{}")
                    em = str(b.get("token_hash") or "").replace("hash:", "")
                    CONFIRMED.add(em)
                    tok = _jwt.encode({"sub": USERS_AUTH[em], "email": em, "role": "authenticated", "exp": int(datetime.now(timezone.utc).timestamp()) + 300}, "local-test-secret", algorithm="HS256")
                    return self._send_json(200, {"access_token": tok})
                if path == "/auth/v1/user":
                    auth_h = self.headers.get("Authorization", "").replace("Bearer ", "")
                    claims = _jwt.decode(auth_h, options={"verify_signature": False})
                    return self._send_json(200, {"id": claims["sub"], "email": claims["email"], "email_confirmed_at": "2026-12-14T00:00:00Z"})
                if path.startswith("/auth/v1/admin/users"):
                    uid_part = path.split("/")[-1]
                    if self.command == "DELETE" and uid_part != "users":
                        for em, u in list(USERS_AUTH.items()):
                            if u == uid_part:
                                USERS_AUTH.pop(em, None)
                                CONFIRMED.discard(em)
                        return self._send_json(200, {})
                    if uid_part and uid_part != "users":
                        em = next((e for e, u in USERS_AUTH.items() if u == uid_part), "")
                        return self._send_json(200 if em else 404, {"id": uid_part, "email": em, "email_confirmed_at": "2026-12-14T00:00:00Z" if em in CONFIRMED else None})
                    q = (qparams.get("email") or [""])[0].lower()
                    return self._send_json(200, {"users": [{"id": USERS_AUTH.get(q), "email": q, "email_confirmed_at": "2026-12-14T00:00:00Z" if q in CONFIRMED else None}]})

                # Storage routes
                if path.startswith("/storage/v1/object/list/"):
                    bucket = path.split("/storage/v1/object/list/", 1)[-1]
                    prefix = (json.loads(raw_body or b"{}") or {}).get("prefix", "")
                    items = [{"name": k[len(bucket)+1:].split("/")[-1]} for k in OBJECTS if k.startswith(f"{bucket}/{prefix}")]
                    return self._send_json(200, items)
                if path.startswith("/storage/v1/object/sign/"):
                    rel = path.split("/storage/v1/", 1)[-1]
                    return self._send_json(200, {"signedURL": f"/{rel}?token=STUB"})
                if path.startswith("/storage/v1/object/"):
                    key = path.split("/storage/v1/object/", 1)[-1]
                    if self.command == "GET":
                        if "Authorization" not in self.headers:
                            return self._send_json(403, {"statusCode": 403, "error": "Unauthorized"})
                        data = OBJECTS.get(key)
                        if data is None:
                            return self._send_json(404, {"error": "not_found"})
                        return self._send(200, data, ctype="application/octet-stream")
                    if self.command == "POST":
                        OBJECTS[key] = raw_body
                        return self._send_json(200, {"Key": key})
                    if self.command == "DELETE":
                        OBJECTS.pop(key, None)
                        for p in (json.loads(raw_body or b"{}") or {}).get("prefixes", []):
                            OBJECTS.pop(f"{key}/{p}", None)
                        return self._send_json(200, {"message": "deleted"})

                # PostgREST routes
                rel = path.removeprefix("/rest/v1/").strip("/")
                body = json.loads(raw_body.decode("utf-8")) if raw_body else None
                prefer = self.headers.get("Prefer", "")
                with shim_lock:
                    try:
                        if rel.startswith("rpc/"):
                            fn = rel.split("/", 1)[1]
                            params = body if isinstance(body, dict) else {}
                            proc = shim_conn.execute(
                                "select p.proretset, p.proargnames, coalesce((select array_agg(pg_catalog.format_type(t, null) order by i) "
                                "from unnest(p.proargtypes) with ordinality as u(t, i)), array[]::text[]) as atypes "
                                "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=%s limit 1",
                                (fn,),
                            ).fetchone()
                            if not proc:
                                return self._send_json(404, {"code": "PGRST202", "message": f"Function {fn} not found"})
                            anames, atypes = list(proc["proargnames"] or []), list(proc["atypes"] or [])
                            tmap = {anames[i]: atypes[i] for i in range(min(len(anames), len(atypes)))}
                            aparts, avals = [], []
                            for k, v in params.items():
                                at = tmap.get(k, "")
                                if "json" in at:
                                    aparts.append(f"{k} => %s::jsonb"); avals.append(Jsonb(v) if v is not None else None)
                                elif at == "uuid":
                                    aparts.append(f"{k} => %s::uuid"); avals.append(v)
                                elif "timestamp" in at:
                                    aparts.append(f"{k} => %s::timestamptz"); avals.append(v)
                                else:
                                    aparts.append(f"{k} => %s"); avals.append(Jsonb(v) if isinstance(v, (dict, list)) else v)
                            sql = f'SELECT * FROM public."{fn}"({", ".join(aparts)})' if proc["proretset"] else f'SELECT public."{fn}"({", ".join(aparts)}) AS res'
                            rows = shim_conn.execute(sql, avals).fetchall()
                            return self._send_json(200, rows if proc["proretset"] else (rows[0]["res"] if rows else None))

                        table = rel
                        if self.command in ("GET", "HEAD"):
                            sel = (qparams.get("select") or ["*"])[0]
                            cols_sql = "*" if sel.strip() == "*" else ", ".join(f'"{c.strip()}"' for c in sel.split(",") if c.strip())
                            where_sql, wvals = _where_clause(table, qparams)
                            order_sql = ""
                            if "order" in qparams:
                                parts = [f'"{o.split(".")[0]}" {"DESC" if o.split(".")[1].lower() == "desc" else "ASC"}' for o in qparams["order"][0].split(",") if "." in o]
                                if parts:
                                    order_sql = " ORDER BY " + ", ".join(parts)
                            limit_sql = f" LIMIT {int(qparams['limit'][0])}" if "limit" in qparams else ""
                            rows = shim_conn.execute(f'SELECT {cols_sql} FROM public."{table}"{where_sql}{order_sql}{limit_sql}', wvals).fetchall()
                            extra = {"Content-Range": f"0-{max(len(rows)-1, 0)}/{len(rows)}"} if "count=exact" in prefer else None
                            return self._send_json(200, rows, extra)
                        if self.command == "POST":
                            items = body if isinstance(body, list) else [body]
                            conflict_cols = [c.strip() for c in qparams.get("on_conflict", [""])[0].split(",") if c.strip()]
                            out_rows = []
                            for item in items:
                                cols = list(item.keys())
                                csql = ", ".join(f'"{c}"' for c in cols)
                                psql = ", ".join(["%s"] * len(cols))
                                vals = [_adapt(table, c, item[c]) for c in cols]
                                up_sql = ""
                                if "resolution=merge-duplicates" in prefer and conflict_cols:
                                    cc = ", ".join(f'"{c}"' for c in conflict_cols)
                                    sets = ", ".join(f'"{c}" = EXCLUDED."{c}"' for c in cols if c not in conflict_cols)
                                    up_sql = f" ON CONFLICT ({cc}) DO UPDATE SET {sets}" if sets else f" ON CONFLICT ({cc}) DO NOTHING"
                                row = shim_conn.execute(f'INSERT INTO public."{table}" ({csql}) VALUES ({psql}){up_sql} RETURNING *', vals).fetchone()
                                if row is not None:
                                    out_rows.append(row)
                            return self._send_json(201, out_rows)
                        if self.command == "PATCH":
                            where_sql, wvals = _where_clause(table, qparams)
                            cols = list((body or {}).keys())
                            sets = ", ".join(f'"{c}" = %s' for c in cols)
                            rows = shim_conn.execute(f'UPDATE public."{table}" SET {sets}{where_sql} RETURNING *', [_adapt(table, c, body[c]) for c in cols] + wvals).fetchall()
                            return self._send_json(200, rows)
                        if self.command == "DELETE":
                            where_sql, wvals = _where_clause(table, qparams)
                            rows = shim_conn.execute(f'DELETE FROM public."{table}"{where_sql} RETURNING *', wvals).fetchall()
                            return self._send_json(200, rows)
                        return self._send_json(405, {"message": "method_not_supported"})
                    except psycopg.Error as exc:
                        code = getattr(exc, "sqlstate", None) or "P0001"
                        return self._send_json(400 if code != "23505" else 409, {"code": code, "message": str(exc)})

            do_GET = do_HEAD = do_POST = do_PATCH = do_DELETE = _handle

        supa_port = free_port()
        supa_srv = ThreadingHTTPServer(("127.0.0.1", supa_port), _SupaSimHandler)
        stack.callback(supa_srv.shutdown)
        Thread(target=supa_srv.serve_forever, daemon=True).start()
        supa_url = f"http://127.0.0.1:{supa_port}"

        api_port = free_port()
        api_url = f"http://127.0.0.1:{api_port}"
        auth_sec = uuid4().hex * 2
        svc_jwt = _jwt.encode({"role": "service_role"}, PG_SECRET, algorithm="HS256")

        def _make_settings():
            return get_settings().model_copy(update={
                "app_env": "development",
                "auth_secret": auth_sec,
                "public_api_base_url": api_url,
                "supabase_url": supa_url,
                "supabase_service_role_key": svc_jwt,
                "supabase_secret_key": "",
                "supabase_publishable_key": "",
                "groq_api_key": "",
                "nvidia_api_key": "",
                "fish_audio_api_key": "",
                "youtube_api_key": "",
                "ats_confirmed_sources_enabled": False,
                "interview_personalization_enabled": False,
                "interview_assessment_enabled": False,
            })

        server_state: dict = {"gen": 0, "srv": None, "thread": None}

        def start_uvicorn():
            app.dependency_overrides[get_settings] = _make_settings
            srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=api_port, log_level="error"))
            thr = Thread(target=srv.run, daemon=True)
            thr.start()
            wait_http(f"{api_url}/api/v1/health/live")
            server_state["srv"] = srv
            server_state["thread"] = thr
            server_state["gen"] += 1

        def stop_uvicorn():
            if server_state["srv"] is not None:
                server_state["srv"].should_exit = True
                server_state["thread"].join(5)
                server_state["srv"] = None

        start_uvicorn()
        stack.callback(stop_uvicorn)

        def real_restart_hook() -> dict:
            prev_gen = server_state["gen"]
            stop_uvicorn()
            start_uvicorn()
            return {"restarted": server_state["gen"] > prev_gen, "server_generation_before": prev_gen, "server_generation_after": server_state["gen"]}

        def verify_erasure(email: str, spath: str) -> dict:
            db_users = db.execute("select count(*) from public.users where lower(email)=%s", (email.lower(),)).fetchone()[0]
            ops_rows = db.execute("select count(*) from public.account_operations").fetchone()[0]
            storage_left = any(k.endswith(spath) for k in OBJECTS) if spath else False
            auth_left = email.lower() in USERS_AUTH
            return {"erased_ok": db_users == 0 and ops_rows == 0 and not storage_left and not auth_left, "db_users": db_users, "ops_rows": ops_rows, "storage_left": storage_left, "auth_left": auth_left}

        owner_em = "owner.selftest@example.com"
        other_em = "other.selftest@example.com"
        report = execute_suite(
            api_url=api_url,
            fe_url="",
            supa_url=supa_url,
            supa_key="selftest-anon",
            expected_project_ref="selftest-local-project",
            owner_email=owner_em,
            other_email=other_em,
            confirm_callback_owner=f"https://fe.example.com/auth/callback?token_hash=hash:{owner_em}&type=signup",
            confirm_callback_other=f"https://fe.example.com/auth/callback?token_hash=hash:{other_em}&type=signup",
            allow_synthetic_domains=True,
            live_mode=False,
            restart_hook=real_restart_hook,
            erasure_verifier=verify_erasure,
        )

        # Also test that running WITHOUT a restart leaves post_restart_verified == False!
        no_restart_state = tmp / "defer.json"
        deferred_rep = execute_suite(
            api_url=api_url,
            fe_url="",
            supa_url=supa_url,
            supa_key="selftest-anon",
            expected_project_ref="selftest-local-project",
            owner_email="norestart1@example.com",
            other_email="norestart2@example.com",
            confirm_callback_owner="https://fe.example.com/auth/callback?token_hash=hash:norestart1@example.com&type=signup",
            confirm_callback_other="https://fe.example.com/auth/callback?token_hash=hash:norestart2@example.com&type=signup",
            allow_synthetic_domains=True,
            live_mode=False,
            defer_erasure_state_path=no_restart_state,
        )
        unrestarted_stays_open = deferred_rep["post_restart_verified"] is False and deferred_rep["overall_complete"] is False

    allowlist_test_path = Path(tmp) / "allowlist.json"
    record_synthetic_allowlist(allowlist_test_path, "selftest-local-project", {
        "email": "synth.a@example.com",
        "user_id": "11111111-1111-1111-1111-111111111111",
        "synthetic_only": True,
    })
    non_allowlisted_blocked = False
    try:
        assert_account_in_allowlist(allowlist_test_path, "synth.a@example.com", "99999999-9999-9999-9999-999999999999")
    except RuntimeError:
        non_allowlisted_blocked = True

    report["security_guards"] = {
        "placeholder_domain_blocked_in_live_mode": domain_blocked,
        "supabase_project_ref_mismatch_blocked": proj_mismatch_blocked,
        "bearer_not_forwarded_to_supabase_signed_url": bearer_blocked,
        "untrusted_download_origin_blocked": untrusted_blocked,
        "unrestarted_live_run_cannot_mark_restart_passed": unrestarted_stays_open,
        "non_allowlisted_account_erasure_blocked": non_allowlisted_blocked,
    }
    report["passed"] = report["passed"] and all(report["security_guards"].values())
    print(json.dumps({
        "passed": report["passed"],
        "checks": len(report["checks"]),
        "post_restart_verified": report["post_restart_verified"],
        "security_guards": report["security_guards"],
    }, indent=2))
    return 0 if report["passed"] else 1


def main() -> int:
    ap = argparse.ArgumentParser(description="Career Copilot hosted staging acceptance harness.")
    ap.add_argument("--self-test", action="store_true", help="Run locally against disposable PostgreSQL and controlled simulator")
    ap.add_argument("--i-have-staging-authorization", action="store_true")
    ap.add_argument("--synthetic-only-hosted-mode", action="store_true", help="Explicit synthetic-only hosted acceptance mode with strict account allowlisting")
    ap.add_argument("--allowlist-file", default="", help="Private local allowlist JSON required in --synthetic-only-hosted-mode")
    ap.add_argument("--expected-project-ref", default=os.environ.get("STAGING_SUPABASE_PROJECT_REF", ""))
    ap.add_argument("--phase", choices=("initial", "post-restart"), default="initial")
    ap.add_argument("--state-file", default="")
    ap.add_argument("--confirm-callback-owner", default=os.environ.get("STAGING_CONFIRM_CALLBACK_OWNER", ""))
    ap.add_argument("--confirm-callback-other", default=os.environ.get("STAGING_CONFIRM_CALLBACK_OTHER", ""))
    args = ap.parse_args()

    if args.self_test:
        return run_local_self_test()

    if not (args.i_have_staging_authorization or args.synthetic_only_hosted_mode):
        print("BLOCKED: Pass --i-have-staging-authorization or --synthetic-only-hosted-mode.", file=sys.stderr)
        return 2

    allowlist_path: Path | None = None
    if args.synthetic_only_hosted_mode:
        if not args.allowlist_file.strip():
            print("BLOCKED: --allowlist-file is required in --synthetic-only-hosted-mode.", file=sys.stderr)
            return 2
        allowlist_path = Path(args.allowlist_file.strip())

    if args.phase == "post-restart":
        if not args.state_file:
            print("BLOCKED: --state-file is required for --phase post-restart.", file=sys.stderr)
            return 2
        res = run_post_restart_phase(Path(args.state_file), allowlist_file=allowlist_path)
        print(json.dumps(res, indent=2))
        return 0 if res["passed"] else 1

    required = ["STAGING_API_URL", "STAGING_FRONTEND_URL", "STAGING_SUPABASE_URL", "STAGING_SUPABASE_PUBLISHABLE_KEY", "STAGING_TEST_EMAIL", "STAGING_SECOND_EMAIL"]
    missing = [k for k in required if not os.environ.get(k, "").strip()]
    if not args.expected_project_ref.strip():
        missing.append("--expected-project-ref / STAGING_SUPABASE_PROJECT_REF")
    if missing:
        print(f"BLOCKED: Missing required configuration: {missing}", file=sys.stderr)
        return 2

    state_path = Path(args.state_file) if args.state_file else Path("staging-replay-state.private.json")
    report = execute_suite(
        api_url=os.environ["STAGING_API_URL"].rstrip("/"),
        fe_url=os.environ["STAGING_FRONTEND_URL"].rstrip("/"),
        supa_url=os.environ["STAGING_SUPABASE_URL"].rstrip("/"),
        supa_key=os.environ["STAGING_SUPABASE_PUBLISHABLE_KEY"].strip(),
        expected_project_ref=args.expected_project_ref.strip(),
        owner_email=os.environ["STAGING_TEST_EMAIL"].strip(),
        other_email=os.environ["STAGING_SECOND_EMAIL"].strip(),
        confirm_callback_owner=args.confirm_callback_owner,
        confirm_callback_other=args.confirm_callback_other,
        allow_synthetic_domains=False,
        live_mode=True,
        defer_erasure_state_path=state_path,
        allowlist_file=allowlist_path,
    )
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
