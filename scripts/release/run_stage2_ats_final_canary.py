"""Final 2-Request Bounded Stage 2 ATS Canary (requests 7-8 of 8-request ceiling).

Tests ONLY 1 hosted POST /api/v1/ats-analyses (2 external Groq calls: domain_gate + brief)
isolated via AI_STAGE2_CANARY_ALLOWED_USER_IDS, keeping AI_RESUME_IMPROVEMENT_ENABLED=false.
"""

from __future__ import annotations

import io
import json
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import docx
import httpx
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
RENDER_SERVICE_ID = "srv-d9r4tqijobas73bjffe0"
BACKEND_URL = "https://career-copilot-qao5.onrender.com"
SUPABASE_URL = "https://yrbnwwyueghgfcesqpvd.supabase.co"


def _render_headers() -> dict[str, str]:
    cfg = yaml.safe_load((Path.home() / ".render/cli.yaml").read_text(encoding="utf-8"))
    return {"Authorization": f"Bearer {cfg['api']['key']}", "Content-Type": "application/json"}


def _get_render_env(headers: dict[str, str]) -> dict[str, str]:
    r = httpx.get(f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/env-vars?limit=100", headers=headers, timeout=30)
    r.raise_for_status()
    return {item["envVar"]["key"]: item["envVar"]["value"] for item in r.json()}


def _put_render_env(headers: dict[str, str], env_map: dict[str, str]) -> None:
    payload = [{"key": k, "value": v} for k, v in sorted(env_map.items())]
    r = httpx.put(f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/env-vars", headers=headers, json=payload, timeout=30)
    r.raise_for_status()


def _restart_render_and_wait(headers: dict[str, str]) -> str:
    r = httpx.post(
        f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/deploys",
        headers=headers,
        json={"clearCache": "do_not_clear"},
        timeout=30,
    )
    r.raise_for_status()
    dep_id = r.json()["id"]
    for _ in range(36):
        d = httpx.get(
            f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/deploys/{dep_id}",
            headers=headers,
            timeout=30,
        ).json()
        st = d.get("status")
        if st == "live":
            return dep_id
        if st in {"build_failed", "update_failed", "canceled"}:
            raise RuntimeError(f"Render deploy {dep_id} failed with status={st}")
        time.sleep(10)
    raise TimeoutError(f"Render deploy {dep_id} timed out")


def _make_docx_bytes(text: str) -> bytes:
    doc_obj = docx.Document()
    for line in text.splitlines():
        doc_obj.add_paragraph(line)
    buf = io.BytesIO()
    doc_obj.save(buf)
    return buf.getvalue()


def main() -> None:
    r_h = _render_headers()
    env_map = _get_render_env(r_h)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}

    # Read durable guard before
    usage_before = httpx.get(
        f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/_system/ai_daily_usage_2026-12-16.json",
        headers=sb_h,
        timeout=15,
    ).json()

    run_id = uuid.uuid4().hex[:8]
    canary_email = f"canary-ats-{run_id}@example.invalid"
    canary_password = f"CanaryAts!{uuid.uuid4().hex}9Z"
    uid = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": canary_email, "password": canary_password, "email_confirm": True},
        timeout=30,
    ).json()["id"]
    sb_tok = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": canary_email, "password": canary_password},
        timeout=30,
    ).json()["access_token"]

    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "canary_user_id": uid,
        "usage_before": usage_before,
        "prior_attempt_requests": 6,
        "this_attempt_requests": 2,
        "combined_requests": 8,
        "max_requests_ceiling": 8,
    }
    user_headers = {"Authorization": f"Bearer {sb_tok}"}
    ats_ok = False

    try:
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "true",
                "AI_RESUME_IMPROVEMENT_ENABLED": "false",
                "AI_STAGE2_CANARY_ALLOWED_USER_IDS": uid,
            }
        )
        _put_render_env(r_h, canary_env)
        results["canary_deploy_id"] = _restart_render_and_wait(r_h)

        sync = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": sb_tok},
            timeout=30,
        )
        sync.raise_for_status()
        user_headers = {"Authorization": f"Bearer {sync.json().get('access_token') or sb_tok}"}

        fresher_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_fresher.txt").read_text(encoding="utf-8")
        r_up = httpx.post(
            f"{BACKEND_URL}/api/v1/resumes",
            headers=user_headers,
            files={"file": ("fresher.docx", _make_docx_bytes(fresher_txt), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"title": "ATS Canary Fresher"},
            timeout=30,
        )
        r_up.raise_for_status()
        vid = r_up.json()["version"]["id"]
        httpx.post(f"{BACKEND_URL}/api/v1/resume-versions/{vid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()

        jd_r = httpx.post(
            f"{BACKEND_URL}/api/v1/job-descriptions",
            headers=user_headers,
            json={
                "title": "Senior Backend Engineer",
                "role_title": "Senior Backend Engineer",
                "company": "Synthetic Corp",
                "raw_text": "Senior Backend Engineer\nRequired: Python, FastAPI, PostgreSQL, Docker.\nPreferred: Redis, Kubernetes, Terraform.",
            },
            timeout=30,
        )
        jd_r.raise_for_status()
        jid = jd_r.json()["id"]
        httpx.post(f"{BACKEND_URL}/api/v1/job-descriptions/{jid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()

        ar = httpx.post(
            f"{BACKEND_URL}/api/v1/ats-analyses",
            headers=user_headers,
            json={"resume_version_id": vid, "job_description_id": jid},
            timeout=60,
        )
        ar.raise_for_status()
        abody = ar.json()
        summary = ((abody.get("score_breakdown") or {}).get("summary")) or {}
        actions_blob = " ".join((summary.get("priority_actions") or []) + (summary.get("section_guidance") or [])).casefold()
        unsafe_phrases = [p for p in ("add kubernetes to", "add terraform to", "add redis to", "newly added technology") if p in actions_blob]
        ats_ok = (
            ar.status_code == 201
            and abody.get("overall_score") == 55
            and len(unsafe_phrases) == 0
        )
        results["ats_canary"] = {
            "status_code": ar.status_code,
            "overall_score": abody.get("overall_score"),
            "report_status": summary.get("report_status"),
            "rejected_unsafe_recommendations": summary.get("rejected_unsafe_recommendations"),
            "unsafe_phrases_found": unsafe_phrases,
            "priority_actions": summary.get("priority_actions"),
            "section_guidance": summary.get("section_guidance"),
            "do_not_claim": summary.get("do_not_claim"),
            "domain_gate": summary.get("domain_gate"),
            "overall_inference": summary.get("overall_inference"),
        }

        usage_after = httpx.get(
            f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/_system/ai_daily_usage_2026-12-16.json",
            headers=sb_h,
            timeout=15,
        ).json()
        results["usage_after"] = usage_after
        results["measured_requests_delta"] = usage_after["requests"] - usage_before["requests"]
        results["measured_tokens_delta"] = usage_after["tokens"] - usage_before["tokens"]

        final_env = dict(canary_env)
        final_env["AI_STAGE2_CANARY_ALLOWED_USER_IDS"] = ""
        final_env["AI_ATS_IMPROVEMENT_BRIEF_ENABLED"] = "true" if ats_ok else "false"
        final_env["AI_RESUME_IMPROVEMENT_ENABLED"] = "false"
        results["final_mode"] = "ats_brief_active_resume_improvement_held" if ats_ok else "stage_2_disabled"
        _put_render_env(r_h, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(r_h)

    finally:
        del_resp = httpx.request(
            "DELETE",
            f"{BACKEND_URL}/api/v1/account",
            headers=user_headers,
            json={"confirmation": "DELETE MY ACCOUNT", "email": canary_email},
            timeout=30,
        )
        if del_resp.status_code != 204:
            httpx.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{uid}", headers=sb_h, timeout=30)
        auth_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{uid}", headers=sb_h, timeout=20)
        rem_counts = {}
        for tbl, col in (("users", "id"), ("profiles", "id"), ("resumes", "user_id"), ("resume_versions", "user_id"), ("ats_analyses", "user_id")):
            vr = httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{uid}&select=id", headers=sb_h, timeout=20)
            rem_counts[tbl] = len(vr.json()) if vr.status_code == 200 else vr.status_code
        results["cleanup"] = {
            "delete_account_status": del_resp.status_code,
            "auth_user_after_status": auth_after.status_code,
            "remaining_rows": rem_counts,
        }
        out_dir = REPO_ROOT / "audit-output/groq-stage-2-final-closure"
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(json.dumps({k: v for k, v in results.items() if k != "canary_user_id"}, indent=2))


if __name__ == "__main__":
    main()
