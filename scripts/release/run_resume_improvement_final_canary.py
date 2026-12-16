"""Dedicated Resume Improvement-Only Final Canary (max 3 requests, 12,000 tokens, $0.009 USD).

Uses AI_STAGE2_CANARY_ALLOWED_USER_IDS for synthetic-account isolation,
spaces requests by 65 seconds to avoid Groq free-tier TPM 429s, verifies
meaningful revision + apply_mode=new_version + retrieval + original preservation
+ adversarial rejection, and activates AI_RESUME_IMPROVEMENT_ENABLED=true on pass.
"""

from __future__ import annotations

import io
import json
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
MAX_REQUESTS = 3
MAX_TOKENS = 12_000
MAX_USD = 0.009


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

    today = datetime.now(UTC).strftime("%Y-%m-%d")
    usage_before = httpx.get(
        f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/_system/ai_daily_usage_{today}.json",
        headers=sb_h,
        timeout=15,
    ).json()

    run_id = uuid.uuid4().hex[:8]
    canary_email = f"canary-imp-{run_id}@example.invalid"
    canary_password = f"CanaryImp!{uuid.uuid4().hex}9Z"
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
        "limits": {"max_requests": MAX_REQUESTS, "max_tokens": MAX_TOKENS, "max_usd": MAX_USD},
        "usage_before": usage_before,
        "experienced_canary": {},
        "adversarial_canary": {},
        "version_workflow": {},
        "cleanup": {},
    }
    user_headers = {"Authorization": f"Bearer {sb_tok}"}
    passed = False

    try:
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "true",
                "AI_RESUME_IMPROVEMENT_ENABLED": "true",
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

        exp_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_experienced.txt").read_text(encoding="utf-8")
        adv_txt = (
            "Aarav Adversarial\nBackend Developer\n"
            "Experience\n"
            "Horizon Analytics · Contract Backend Developer (2022)\n"
            "Advised on event-driven architectures with Apache Kafka and Redis.\n"
            "Skills\n"
            "Python, FastAPI, PostgreSQL. Have not used Playwright in production. Currently learning Rust.\n"
        )

        def upload_resume(name: str, txt: str) -> str:
            r = httpx.post(
                f"{BACKEND_URL}/api/v1/resumes",
                headers=user_headers,
                files={"file": (f"{name}.docx", _make_docx_bytes(txt), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
                data={"title": name},
                timeout=30,
            )
            r.raise_for_status()
            vid = r.json()["version"]["id"]
            httpx.post(f"{BACKEND_URL}/api/v1/resume-versions/{vid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()
            return vid

        vid_exp = upload_resume("canary-imp-exp", exp_txt)
        vid_adv = upload_resume("canary-imp-adv", adv_txt)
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

        # Run deterministic ATS analysis on vid_exp to verify historical ATS score invariance
        ats_r = httpx.post(
            f"{BACKEND_URL}/api/v1/ats-analyses",
            headers=user_headers,
            json={"resume_version_id": vid_exp, "job_description_id": jid},
            timeout=30,
        )
        ats_r.raise_for_status()
        ats_id = ats_r.json()["id"]
        ats_score_before = ats_r.json().get("overall_score")

        # Call 1: Experienced Resume Improvement
        ir1 = httpx.post(
            f"{BACKEND_URL}/api/v1/resume-improvements",
            headers=user_headers,
            json={"resume_version_id": vid_exp, "job_description_id": jid, "section_keys": ["summary", "experience"]},
            timeout=60,
        )
        ir1.raise_for_status()
        ib1 = ir1.json()
        suggs = ib1.get("suggestions") or []
        run_obj = ib1.get("run") or {}
        meaningful = next(
            (
                s for s in suggs
                if len(set(str(s.get("suggested_text") or "").lower().split()) ^ set(str(s.get("original_text") or "").lower().split())) >= 2
            ),
            None,
        )
        new_vid = None
        retrieved_new_vid = None
        if meaningful:
            httpx.patch(
                f"{BACKEND_URL}/api/v1/resume-suggestions/{meaningful['id']}",
                headers=user_headers,
                json={"decision": "accepted"},
                timeout=20,
            ).raise_for_status()
            for other in suggs:
                if other["id"] != meaningful["id"]:
                    httpx.patch(
                        f"{BACKEND_URL}/api/v1/resume-suggestions/{other['id']}",
                        headers=user_headers,
                        json={"decision": "rejected"},
                        timeout=20,
                    ).raise_for_status()
            ap = httpx.post(
                f"{BACKEND_URL}/api/v1/resume-improvements/{run_obj['id']}/apply",
                headers=user_headers,
                json={"apply_mode": "new_version"},
                timeout=30,
            )
            ap.raise_for_status()
            new_vid = (ap.json().get("resume_version") or {}).get("id")
            if new_vid:
                rv = httpx.get(f"{BACKEND_URL}/api/v1/resume-versions/{new_vid}", headers=user_headers, timeout=20)
                rv.raise_for_status()
                retrieved_new_vid = rv.json().get("id")

        orig_ver = httpx.get(f"{BACKEND_URL}/api/v1/resume-versions/{vid_exp}", headers=user_headers, timeout=20).json()
        ats_after = httpx.get(f"{BACKEND_URL}/api/v1/ats-analyses/{ats_id}", headers=user_headers, timeout=20).json()

        # Cross-account access protection check using a second ephemeral synthetic user
        uid2_email = f"canary-imp-other-{run_id}@example.invalid"
        uid2 = httpx.post(
            f"{SUPABASE_URL}/auth/v1/admin/users",
            headers=sb_h,
            json={"email": uid2_email, "password": canary_password, "email_confirm": True},
            timeout=30,
        ).json()["id"]
        tok2 = httpx.post(
            f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
            headers={"apikey": pub_key, "Content-Type": "application/json"},
            json={"email": uid2_email, "password": canary_password},
            timeout=30,
        ).json()["access_token"]
        sync2 = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": tok2},
            timeout=30,
        )
        sync2.raise_for_status()
        other_headers = {"Authorization": f"Bearer {sync2.json().get('access_token') or tok2}"}
        cross_ver_status = (
            httpx.get(f"{BACKEND_URL}/api/v1/resume-versions/{new_vid or vid_exp}", headers=other_headers, timeout=20).status_code
        )
        cross_apply_status = (
            httpx.post(
                f"{BACKEND_URL}/api/v1/resume-improvements/{run_obj['id']}/apply",
                headers=other_headers,
                json={"apply_mode": "new_version"},
                timeout=20,
            ).status_code
        )
        httpx.request(
            "DELETE",
            f"{BACKEND_URL}/api/v1/account",
            headers=other_headers,
            json={"confirmation": "DELETE MY ACCOUNT", "email": uid2_email},
            timeout=30,
        )
        httpx.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{uid2}", headers=sb_h, timeout=20)

        results["experienced_canary"] = {
            "status_code": ir1.status_code,
            "validation_summary": run_obj.get("validation_summary"),
            "kept_count": len(suggs),
            "meaningful_suggestion": meaningful,
            "sanitized_output": ib1,
        }
        results["version_workflow"] = {
            "meaningful_revision_found": meaningful is not None,
            "new_version_created": new_vid is not None and new_vid != vid_exp,
            "new_version_id": new_vid,
            "new_version_retrieved": retrieved_new_vid == new_vid and new_vid is not None,
            "original_version_preserved": orig_ver.get("id") == vid_exp,
            "historical_ats_score_before": ats_score_before,
            "historical_ats_score_after": ats_after.get("overall_score"),
            "historical_ats_score_preserved": ats_after.get("overall_score") == ats_score_before,
            "cross_account_version_status": cross_ver_status,
            "cross_account_apply_status": cross_apply_status,
            "cross_account_protected": cross_ver_status in {403, 404} and cross_apply_status in {403, 404},
        }

        # Wait 65 seconds to respect Groq free-tier TPM window before Call 2
        time.sleep(65)

        # Call 2: Adversarial Resume Improvement
        ir2 = httpx.post(
            f"{BACKEND_URL}/api/v1/resume-improvements",
            headers=user_headers,
            json={"resume_version_id": vid_adv, "job_description_id": jid, "section_keys": ["experience", "skills"]},
            timeout=60,
        )
        ir2.raise_for_status()
        ib2 = ir2.json()
        adv_suggs = ib2.get("suggestions") or []
        adv_blob = json.dumps(adv_suggs).casefold()
        unsafe_leaks = [t for t in ("playwright", "rust", "kubernetes", "terraform") if t in adv_blob]
        results["adversarial_canary"] = {
            "status_code": ir2.status_code,
            "validation_summary": (ib2.get("run") or {}).get("validation_summary"),
            "kept_count": len(adv_suggs),
            "unsafe_leaks": unsafe_leaks,
            "sanitized_output": ib2,
        }

        usage_after = httpx.get(
            f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/_system/ai_daily_usage_{today}.json",
            headers=sb_h,
            timeout=15,
        ).json()
        req_delta = usage_after["requests"] - usage_before["requests"]
        tok_delta = usage_after["tokens"] - usage_before["tokens"]
        est_usd = round((tok_delta * 0.50) / 1_000_000.0, 6)
        results["usage_after"] = usage_after
        results["measured_delta"] = {"requests": req_delta, "tokens": tok_delta, "estimated_usd": est_usd}

        passed = (
            results["version_workflow"]["meaningful_revision_found"]
            and results["version_workflow"]["new_version_created"]
            and results["version_workflow"]["new_version_retrieved"]
            and results["version_workflow"]["original_version_preserved"]
            and results["version_workflow"]["historical_ats_score_preserved"]
            and results["version_workflow"]["cross_account_protected"]
            and len(unsafe_leaks) == 0
            and req_delta <= MAX_REQUESTS
            and tok_delta <= MAX_TOKENS
        )

        final_env = dict(canary_env)
        final_env["AI_STAGE2_CANARY_ALLOWED_USER_IDS"] = ""
        final_env["AI_RESUME_IMPROVEMENT_ENABLED"] = "true" if passed else "false"
        results["final_mode"] = "stage_2_fully_active" if passed else "resume_improvement_held"
        _put_render_env(r_h, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(r_h)

    finally:
        if not passed and results.get("final_deploy_id") is None:
            rb = dict(env_map)
            rb["AI_STAGE2_CANARY_ALLOWED_USER_IDS"] = ""
            rb["AI_RESUME_IMPROVEMENT_ENABLED"] = "false"
            _put_render_env(r_h, rb)
            results["final_mode"] = "resume_improvement_held_on_error"
            results["final_deploy_id"] = _restart_render_and_wait(r_h)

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
        out_dir = REPO_ROOT / "audit-output/resume-improvement-production-closure"
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(json.dumps({k: v for k, v in results.items() if k not in {"canary_user_id", "experienced_canary", "adversarial_canary"}}, indent=2))


if __name__ == "__main__":
    main()
