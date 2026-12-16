"""Final Consolidated Activation Canary: Resume Improvement & Groq Orpheus TTS.

Enforces server-side CanaryBudgetGuard:
- Max 4 combined external LLM & TTS requests
- Max 8,000 combined LLM tokens
- Max 300 TTS characters
- Max $0.015 USD financial exposure
"""

from __future__ import annotations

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
    for _ in range(45):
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


def _read_storage_json(sb_h: dict[str, str], obj_path: str) -> dict[str, Any]:
    r = httpx.get(
        f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/{obj_path}",
        headers=sb_h,
        timeout=15,
    )
    return r.json() if r.status_code == 200 else {}


def _create_user(sb_h: dict[str, str], pub_key: str, prefix: str) -> tuple[str, str, str, dict[str, str]]:
    rid = uuid.uuid4().hex[:8]
    email = f"{prefix}-{rid}@example.invalid"
    pw = f"FinalC!{uuid.uuid4().hex}9Z"
    uid = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": email, "password": pw, "email_confirm": True},
        timeout=30,
    ).json()["id"]
    tok = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": email, "password": pw},
        timeout=30,
    ).json()["access_token"]
    s1 = httpx.post(
        f"{BACKEND_URL}/api/v1/auth/supabase",
        headers={"Content-Type": "application/json"},
        json={"access_token": tok},
        timeout=30,
    )
    s1.raise_for_status()
    hdrs = {"Authorization": f"Bearer {s1.json().get('access_token') or tok}"}
    return uid, email, pw, hdrs


def _erase_user(sb_h: dict[str, str], uid: str, email: str, hdrs: dict[str, str]) -> dict[str, Any]:
    del_r = httpx.request(
        "DELETE",
        f"{BACKEND_URL}/api/v1/account",
        headers=hdrs,
        json={"confirmation": "DELETE MY ACCOUNT", "email": email},
        timeout=30,
    )
    auth_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{uid}", headers=sb_h, timeout=20).status_code
    session_after = httpx.get(f"{BACKEND_URL}/api/v1/auth/me", headers=hdrs, timeout=20).status_code
    rem = {}
    for tbl, col in (
        ("users", "id"),
        ("profiles", "id"),
        ("resumes", "user_id"),
        ("resume_versions", "user_id"),
        ("resume_improvement_runs", "user_id"),
        ("resume_suggestions", "user_id"),
        ("ats_analyses", "user_id"),
    ):
        resp = httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{uid}&select=id", headers=sb_h, timeout=20)
        rem[tbl] = len(resp.json()) if resp.status_code == 200 and isinstance(resp.json(), list) else -1
    return {
        "delete_account_status": del_r.status_code,
        "auth_user_after_status": auth_after,
        "session_after_status": session_after,
        "remaining_rows": rem,
    }


def main() -> None:
    r_h = _render_headers()
    env_map = _get_render_env(r_h)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}

    run_id = uuid.uuid4().hex[:8]
    epoch = f"final-closure-{run_id}"
    out_dir = REPO_ROOT / "audit-output/career-copilot-final-release"
    out_dir.mkdir(parents=True, exist_ok=True)

    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "epoch": epoch,
        "resume_improvement_canary": {},
        "tts_canary": {},
        "cleanup": {},
    }
    ri_passed = False
    tts_passed = False
    uid_a = email_a = ""
    hdrs_a: dict[str, str] = {}
    uid_b = email_b = ""
    hdrs_b: dict[str, str] = {}

    try:
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_RESUME_IMPROVEMENT_ENABLED": "true",
                "AI_VOICE_TTS_ENABLED": "true",
                "AI_CANARY_BUDGET_ENABLED": "true",
                "AI_CANARY_EPOCH": epoch,
                "AI_CANARY_MAX_REQUESTS": "4",
                "AI_CANARY_MAX_TOKENS": "8000",
                "AI_CANARY_MAX_TTS_CHARS": "300",
                "AI_CANARY_MAX_USD": "0.015",
            }
        )
        _put_render_env(r_h, canary_env)
        results["canary_deploy_id"] = _restart_render_and_wait(r_h)

        uid_a, email_a, _, hdrs_a = _create_user(sb_h, pub_key, "final-a")
        uid_b, email_b, _, hdrs_b = _create_user(sb_h, pub_key, "final-b")

        # ------------------------------------------------------------------
        # 1. Resume Improvement Canary (NO summary section)
        # ------------------------------------------------------------------
        now_iso = datetime.now(UTC).isoformat()
        resume_id = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        jd_id = str(uuid.uuid4())
        ats_id = str(uuid.uuid4())

        orig_structured = {
            "schema_version": "resume-extraction-v1",
            "sections": {
                "experience": [
                    "Acme Cloud · Backend Engineer",
                    "Responsible for building FastAPI microservices with PostgreSQL and Docker.",
                ],
                "projects": [
                    "Queue Processor",
                    "Worked on background worker pipelines using Redis.",
                ],
                "skills": [
                    "Git, Python, Docker, FastAPI, PostgreSQL, Redis"
                ],
            },
            "unclassified_blocks": [],
            "warnings": [],
        }

        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resumes",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={"id": resume_id, "user_id": uid_a, "title": "No Summary Synthetic Resume"},
            timeout=20,
        ).raise_for_status()
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resume_versions",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={
                "id": ver_id,
                "resume_id": resume_id,
                "user_id": uid_a,
                "version_number": 1,
                "original_filename": "nosummary.docx",
                "storage_path": f"{uid_a}/nosummary.docx",
                "structured_sections": orig_structured,
                "raw_text": "Acme Cloud Backend Engineer. Responsible for building FastAPI microservices with PostgreSQL and Docker. Worked on background worker pipelines using Redis. Git, Python, Docker, FastAPI, PostgreSQL, Redis.",
                "extraction_status": "confirmed",
                "candidate_confirmed_at": now_iso,
            },
            timeout=20,
        ).raise_for_status()
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/job_descriptions",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={
                "id": jd_id,
                "user_id": uid_a,
                "title": "Senior Backend Engineer",
                "raw_text": "Looking for Python, FastAPI, PostgreSQL, Docker, Redis, and Kubernetes.",
                "extraction_status": "confirmed",
                "candidate_confirmed_at": now_iso,
            },
            timeout=20,
        ).raise_for_status()
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/ats_analyses",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={
                "id": ats_id,
                "user_id": uid_a,
                "resume_version_id": ver_id,
                "job_description_id": jd_id,
                "overall_score": 74,
                "status": "completed",
            },
            timeout=20,
        ).raise_for_status()

        gen_r = httpx.post(
            f"{BACKEND_URL}/api/v1/resume-improvements",
            headers=hdrs_a,
            json={
                "resume_version_id": ver_id,
                "job_description_id": jd_id,
                "ats_analysis_id": ats_id,
                "section_keys": ["experience", "projects", "skills"],
            },
            timeout=60,
        )
        gen_r.raise_for_status()
        gen_body = gen_r.json()
        sugs = gen_body.get("suggestions") or []
        run_obj = gen_body.get("run") or {}

        cross_status = None
        dec_status = None
        apply_status = None
        new_ver_id = None
        comp_status = None
        orig_preserved = False
        ats_preserved = False

        if sugs:
            sug_id = sugs[0]["id"]
            # Cross-account isolation
            cross_r = httpx.patch(
                f"{BACKEND_URL}/api/v1/resume-suggestions/{sug_id}",
                headers=hdrs_b,
                json={"decision": "accepted"},
                timeout=20,
            )
            cross_status = cross_r.status_code

            # Owner accepts
            dec_r = httpx.patch(
                f"{BACKEND_URL}/api/v1/resume-suggestions/{sug_id}",
                headers=hdrs_a,
                json={"decision": "accepted"},
                timeout=20,
            )
            dec_status = dec_r.status_code

            # Apply as new_version
            ap_r = httpx.post(
                f"{BACKEND_URL}/api/v1/resume-improvements/{run_obj['id']}/apply",
                headers=hdrs_a,
                json={"apply_mode": "new_version"},
                timeout=30,
            )
            apply_status = ap_r.status_code
            if ap_r.status_code in {200, 201}:
                new_ver_id = (ap_r.json().get("resume_version") or {}).get("id")
                if new_ver_id:
                    comp_r = httpx.get(
                        f"{BACKEND_URL}/api/v1/resume-comparisons",
                        headers=hdrs_a,
                        params={"source_version_id": ver_id, "target_version_id": new_ver_id},
                        timeout=20,
                    )
                    comp_status = comp_r.status_code

            orig_row = httpx.get(
                f"{SUPABASE_URL}/rest/v1/resume_versions?id=eq.{ver_id}&select=structured_sections",
                headers=sb_h,
                timeout=20,
            ).json()[0]
            orig_preserved = orig_row.get("structured_sections") == orig_structured
            ats_row = httpx.get(
                f"{SUPABASE_URL}/rest/v1/ats_analyses?id=eq.{ats_id}&select=overall_score",
                headers=sb_h,
                timeout=20,
            ).json()[0]
            ats_preserved = ats_row.get("overall_score") == 74

        ri_passed = (
            len(sugs) >= 1
            and all(s.get("source_block_id") and s.get("source_text_hash") for s in sugs)
            and cross_status == 404
            and dec_status == 200
            and apply_status in {200, 201}
            and bool(new_ver_id)
            and new_ver_id != ver_id
            and comp_status == 200
            and orig_preserved
            and ats_preserved
        )
        results["resume_improvement_canary"] = {
            "passed": ri_passed,
            "suggestion_count": len(sugs),
            "validation_summary": run_obj.get("validation_summary"),
            "cross_account_decision_status": cross_status,
            "owner_decision_status": dec_status,
            "apply_status": apply_status,
            "new_version_id": new_ver_id,
            "comparison_status": comp_status,
            "original_version_preserved": orig_preserved,
            "historical_ats_score_preserved": ats_preserved,
            "sample_suggestion": sugs[0] if sugs else None,
        }

        # ------------------------------------------------------------------
        # 2. Groq Orpheus TTS Canary (<= 300 chars)
        # ------------------------------------------------------------------
        tts_text = "Explain how you design idempotent REST APIs."
        tts_r = httpx.post(
            f"{BACKEND_URL}/api/v1/interviews/tts",
            headers=hdrs_a,
            json={"text": tts_text, "kind": "question"},
            timeout=30,
        )
        wav_bytes = tts_r.content if tts_r.status_code == 200 else b""
        is_wav = len(wav_bytes) > 1000 and wav_bytes[:4] == b"RIFF" and wav_bytes[8:12] == b"WAVE"
        tts_provider = tts_r.headers.get("x-tts-provider")
        tts_passed = tts_r.status_code == 200 and is_wav and tts_provider == "groq_orpheus"
        tts_err = None
        if tts_r.status_code != 200:
            try:
                tts_err = tts_r.json()
            except Exception:
                tts_err = tts_r.text[:200]
        if is_wav:
            (out_dir / "canary-tts-sample.wav").write_bytes(wav_bytes)
        results["tts_canary"] = {
            "passed": tts_passed,
            "status_code": tts_r.status_code,
            "provider": tts_provider,
            "bytes": len(wav_bytes),
            "valid_wav_header": is_wav,
            "char_count": len(tts_text),
            "error": tts_err,
        }

        results["server_canary_budget"] = _read_storage_json(sb_h, f"_system/ai_canary_budget_{epoch}.json")

        final_env = dict(canary_env)
        final_env["AI_CANARY_BUDGET_ENABLED"] = "false"
        final_env["AI_CANARY_EPOCH"] = ""
        final_env["AI_RESUME_IMPROVEMENT_ENABLED"] = "true" if ri_passed else "false"
        final_env["AI_VOICE_TTS_ENABLED"] = "true" if tts_passed else "false"
        results["final_flags"] = {
            "AI_RESUME_IMPROVEMENT_ENABLED": final_env["AI_RESUME_IMPROVEMENT_ENABLED"],
            "AI_VOICE_TTS_ENABLED": final_env["AI_VOICE_TTS_ENABLED"],
        }
        _put_render_env(r_h, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(r_h)

    finally:
        if results.get("final_deploy_id") is None:
            rb = dict(env_map)
            rb["AI_CANARY_BUDGET_ENABLED"] = "false"
            rb["AI_CANARY_EPOCH"] = ""
            rb["AI_RESUME_IMPROVEMENT_ENABLED"] = "false"
            rb["AI_VOICE_TTS_ENABLED"] = "false"
            _put_render_env(r_h, rb)
            results["final_deploy_id"] = _restart_render_and_wait(r_h)

        if uid_a and hdrs_a:
            results["cleanup"]["user_a"] = _erase_user(sb_h, uid_a, email_a, hdrs_a)
        if uid_b and hdrs_b:
            results["cleanup"]["user_b"] = _erase_user(sb_h, uid_b, email_b, hdrs_b)
        (out_dir / "final-closure-canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "run_id": run_id,
                "ri_passed": ri_passed,
                "tts_passed": tts_passed,
                "server_canary_budget": results.get("server_canary_budget"),
                "final_flags": results.get("final_flags"),
                "final_deploy_id": results.get("final_deploy_id"),
                "cleanup": results.get("cleanup"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
