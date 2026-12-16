"""Bounded Stage 3 Learning Planner Canary (remaining 1-request budget after Interview 3-request pass)."""

from __future__ import annotations

import hashlib
import json
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
RENDER_SERVICE_ID = "srv-d9r4tqijobas73bjffe0"
BACKEND_URL = "https://career-copilot-qao5.onrender.com"
SUPABASE_URL = "https://yrbnwwyueghgfcesqpvd.supabase.co"
MAX_REQUESTS = 1
MAX_TOKENS = 12_061
MAX_USD = 0.006031


def _render_headers() -> dict[str, str]:
    cfg = yaml.safe_load((Path.home() / ".render/cli.yaml").read_text(encoding="utf-8"))
    return {"Authorization": f"Bearer {cfg['api']['key']}", "Content-Type": "application/json"}


def _get_render_env(headers: dict[str, str]) -> dict[str, str]:
    r = httpx.get(
        f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/env-vars?limit=100",
        headers=headers,
        timeout=30,
    )
    r.raise_for_status()
    return {item["envVar"]["key"]: item["envVar"]["value"] for item in r.json()}


def _put_render_env(headers: dict[str, str], env_map: dict[str, str]) -> None:
    payload = [{"key": k, "value": v} for k, v in sorted(env_map.items())]
    r = httpx.put(
        f"https://api.render.com/v1/services/{RENDER_SERVICE_ID}/env-vars",
        headers=headers,
        json=payload,
        timeout=30,
    )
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


def _read_usage(sb_h: dict[str, str], today: str) -> dict[str, Any]:
    r = httpx.get(
        f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/_system/ai_daily_usage_{today}.json",
        headers=sb_h,
        timeout=15,
    )
    return r.json() if r.status_code == 200 else {"date": today, "requests": 0, "tokens": 0}


def main() -> None:
    r_h = _render_headers()
    env_map = _get_render_env(r_h)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    usage_start = _read_usage(sb_h, today)

    run_id = uuid.uuid4().hex[:8]
    canary_email = f"canary-s3lp-{run_id}@example.invalid"
    other_email = f"canary-s3lp-other-{run_id}@example.invalid"
    pw = f"CanaryLp!{uuid.uuid4().hex}9Z"

    uid = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": canary_email, "password": pw, "email_confirm": True},
        timeout=30,
    ).json()["id"]
    uid2 = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": other_email, "password": pw, "email_confirm": True},
        timeout=30,
    ).json()["id"]
    tok = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": canary_email, "password": pw},
        timeout=30,
    ).json()["access_token"]
    tok2 = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": other_email, "password": pw},
        timeout=30,
    ).json()["access_token"]

    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "limits": {"max_requests": MAX_REQUESTS, "max_tokens": MAX_TOKENS, "max_usd": MAX_USD},
        "usage_start": usage_start,
        "learning_canary": {},
        "cleanup": {},
    }
    user_headers = {"Authorization": f"Bearer {tok}"}
    other_headers = {"Authorization": f"Bearer {tok2}"}
    learning_passed = False

    try:
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "true",
                "AI_RESUME_IMPROVEMENT_ENABLED": "false",
                "AI_INTERVIEW_ENABLED": "true",
                "AI_LEARNING_PLANNER_ENABLED": "true",
                "INTERVIEW_PERSONALIZATION_ENABLED": "false",
                "INTERVIEW_ASSESSMENT_ENABLED": "false",
                "AI_VOICE_TTS_ENABLED": "false",
                "AI_VOICE_STT_ENABLED": "false",
                "AI_STAGE3_CANARY_ALLOWED_USER_IDS": uid,
            }
        )
        _put_render_env(r_h, canary_env)
        results["canary_deploy_id"] = _restart_render_and_wait(r_h)

        s1 = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": tok},
            timeout=30,
        )
        s1.raise_for_status()
        user_headers = {"Authorization": f"Bearer {s1.json().get('access_token') or tok}"}
        s2 = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": tok2},
            timeout=30,
        )
        s2.raise_for_status()
        other_headers = {"Authorization": f"Bearer {s2.json().get('access_token') or tok2}"}

        resume_id = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        plain = "Backend developer with Python and FastAPI experience.\nSkills: Python, FastAPI, PostgreSQL"
        structured = {
            "schema_version": "resume-extraction-v1",
            "sections": {
                "summary": ["Backend developer with Python and FastAPI experience."],
                "skills": ["Python, FastAPI, PostgreSQL"],
            },
            "unclassified_blocks": [],
            "warnings": [],
        }
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resumes",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={"id": resume_id, "user_id": uid, "title": "Stage3 Synthetic Resume"},
            timeout=20,
        ).raise_for_status()
        rv_r = httpx.post(
            f"{SUPABASE_URL}/rest/v1/resume_versions",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={
                "id": ver_id,
                "resume_id": resume_id,
                "user_id": uid,
                "version_number": 1,
                "original_filename": "synthetic-stage3.docx",
                "storage_path": f"{uid}/resumes/{resume_id}/versions/{ver_id}/synthetic.docx",
                "structured_sections": structured,
                "raw_text": plain,
                "extraction_status": "confirmed",
                "candidate_confirmed_at": datetime.now(UTC).isoformat(),
            },
            timeout=20,
        )
        if rv_r.status_code >= 400:
            raise RuntimeError(f"resume_versions insert failed: {rv_r.status_code} {rv_r.text}")

        jd_r = httpx.post(
            f"{BACKEND_URL}/api/v1/job-descriptions",
            headers=user_headers,
            json={
                "title": "Platform Engineer",
                "role_title": "Platform Engineer",
                "company": "Synthetic Cloud",
                "raw_text": "Platform Engineer\nRequired: Python, FastAPI, Docker, Kubernetes, Terraform.",
            },
            timeout=30,
        )
        jd_r.raise_for_status()
        jid = jd_r.json()["id"]
        httpx.post(f"{BACKEND_URL}/api/v1/job-descriptions/{jid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()

        ats_r = httpx.post(
            f"{BACKEND_URL}/api/v1/ats-analyses",
            headers=user_headers,
            json={"resume_version_id": ver_id, "job_description_id": jid},
            timeout=30,
        )
        ats_r.raise_for_status()
        ats_id = ats_r.json()["id"]

        lp_r = httpx.post(
            f"{BACKEND_URL}/api/v1/learning-paths/generate",
            headers=user_headers,
            json={"source_analysis_id": ats_id},
            timeout=60,
        )
        lp_r.raise_for_status()
        lp_body = lp_r.json()

        usage_end = _read_usage(sb_h, today)
        req_d = usage_end.get("requests", 0) - usage_start.get("requests", 0)
        tok_d = usage_end.get("tokens", 0) - usage_start.get("tokens", 0)
        usd_d = round((tok_d * 0.50) / 1_000_000.0, 6)
        results["usage_end"] = usage_end
        results["measured_delta"] = {"requests": req_d, "tokens": tok_d, "estimated_usd": usd_d}

        path_obj = lp_body.get("learning_path") or lp_body
        path_id = path_obj["id"]
        lp_items = lp_body.get("items") or path_obj.get("items") or []
        reqs_in_plan = [str((it.get("metadata") or {}).get("requirement") or "") for it in lp_items]
        search_only_ok = all(
            (it.get("metadata") or {}).get("resource_verification") == "search_link_only"
            for it in lp_items
        )
        lower_reqs = [r.casefold() for r in reqs_in_plan]
        prereq_order_ok = (
            lower_reqs.index("docker") < lower_reqs.index("kubernetes")
            if ("docker" in lower_reqs and "kubernetes" in lower_reqs)
            else True
        )

        first_item_id = lp_items[0]["id"]
        p_done = httpx.patch(
            f"{BACKEND_URL}/api/v1/learning-paths/{path_id}/items/{first_item_id}",
            headers=user_headers,
            json={"status": "completed", "practice_completed": True},
            timeout=20,
        )
        p_done.raise_for_status()
        p_reset = httpx.patch(
            f"{BACKEND_URL}/api/v1/learning-paths/{path_id}/items/{first_item_id}",
            headers=user_headers,
            json={"status": "pending", "practice_completed": False},
            timeout=20,
        )
        p_reset.raise_for_status()
        progress_ok = p_done.json().get("status") == "completed" and p_reset.json().get("status") == "pending"

        cross_lp_status = httpx.get(
            f"{BACKEND_URL}/api/v1/learning-paths/{path_id}",
            headers=other_headers,
            timeout=20,
        ).status_code

        budget_ok = req_d <= MAX_REQUESTS and tok_d <= MAX_TOKENS and usd_d <= MAX_USD
        learning_passed = (
            len(lp_items) >= 2
            and search_only_ok
            and prereq_order_ok
            and progress_ok
            and cross_lp_status in {403, 404}
            and budget_ok
        )
        results["learning_canary"] = {
            "passed": learning_passed,
            "path_id": path_id,
            "item_count": len(lp_items),
            "requirements": reqs_in_plan,
            "search_link_only_all": search_only_ok,
            "prerequisite_order_ok": prereq_order_ok,
            "progress_and_reset_ok": progress_ok,
            "cross_account_status": cross_lp_status,
            "crew": lp_body.get("crew"),
            "items": lp_items,
        }

        final_env = dict(canary_env)
        final_env["AI_STAGE3_CANARY_ALLOWED_USER_IDS"] = ""
        final_env["AI_INTERVIEW_ENABLED"] = "true"
        final_env["AI_LEARNING_PLANNER_ENABLED"] = "true" if learning_passed else "false"
        results["final_flags"] = {
            "AI_INTERVIEW_ENABLED": final_env["AI_INTERVIEW_ENABLED"],
            "AI_LEARNING_PLANNER_ENABLED": final_env["AI_LEARNING_PLANNER_ENABLED"],
        }
        _put_render_env(r_h, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(r_h)

    finally:
        if results.get("final_deploy_id") is None:
            rb = dict(env_map)
            rb["AI_STAGE3_CANARY_ALLOWED_USER_IDS"] = ""
            rb["AI_INTERVIEW_ENABLED"] = "true"
            rb["AI_LEARNING_PLANNER_ENABLED"] = "false"
            _put_render_env(r_h, rb)
            results["final_deploy_id"] = _restart_render_and_wait(r_h)

        for cur_headers, cur_email, cur_uid, key in (
            (user_headers, canary_email, uid, "primary"),
            (other_headers, other_email, uid2, "secondary"),
        ):
            d_resp = httpx.request(
                "DELETE",
                f"{BACKEND_URL}/api/v1/account",
                headers=cur_headers,
                json={"confirmation": "DELETE MY ACCOUNT", "email": cur_email},
                timeout=30,
            )
            if d_resp.status_code != 204:
                httpx.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{cur_uid}", headers=sb_h, timeout=30)
            a_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{cur_uid}", headers=sb_h, timeout=20)
            rem = {}
            for tbl, col in (
                ("users", "id"),
                ("profiles", "id"),
                ("resumes", "user_id"),
                ("resume_versions", "user_id"),
                ("ats_analyses", "user_id"),
                ("learning_paths", "user_id"),
            ):
                vr = httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{cur_uid}&select=id", headers=sb_h, timeout=20)
                rem[tbl] = len(vr.json()) if vr.status_code == 200 else vr.status_code
            results["cleanup"][key] = {
                "delete_account_status": d_resp.status_code,
                "auth_user_after_status": a_after.status_code,
                "remaining_rows": rem,
            }

        out_dir = REPO_ROOT / "audit-output/groq-stage-3-production-activation"
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "stage3-learning-canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "run_id": run_id,
                "learning_passed": learning_passed,
                "measured_delta": results.get("measured_delta"),
                "final_flags": results.get("final_flags"),
                "final_deploy_id": results.get("final_deploy_id"),
                "cleanup": results.get("cleanup"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
