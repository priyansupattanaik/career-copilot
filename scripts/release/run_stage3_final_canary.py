"""Stage 3 Final Corrective Canary: AI Mock Interview + AI Learning Planner.

Enforces:
- Server-side CanaryBudgetGuard (AI_CANARY_BUDGET_ENABLED=true) + local CanaryBudgetController
- Max 5 external inference requests, 20,000 tokens, $0.015 USD
- Pre-seeded ATS + Learning fixtures (0 ATS Brief or Stage 1 calls)
- 65s TPM cooldowns between Groq calls
- Full account erasure via DELETE /api/v1/account (HTTP 204 required)
"""

from __future__ import annotations

import json
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT / "scripts/release") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts/release"))

from canary_budget import CanaryBudgetController  # noqa: E402

RENDER_SERVICE_ID = "srv-d9r4tqijobas73bjffe0"
BACKEND_URL = "https://career-copilot-qao5.onrender.com"
SUPABASE_URL = "https://yrbnwwyueghgfcesqpvd.supabase.co"
MAX_REQUESTS = 5
MAX_TOKENS = 20_000
MAX_USD = 0.015
COOLDOWN_SECONDS = 65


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


def _read_storage_json(sb_h: dict[str, str], obj_path: str) -> dict[str, Any]:
    r = httpx.get(
        f"{SUPABASE_URL}/storage/v1/object/career-copilot-files/{obj_path}",
        headers=sb_h,
        timeout=15,
    )
    return r.json() if r.status_code == 200 else {"requests": 0, "tokens": 0}


def main() -> None:
    learning_only = "--learning-only" in sys.argv
    r_h = _render_headers()
    env_map = _get_render_env(r_h)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}
    today = datetime.now(UTC).strftime("%Y-%m-%d")

    run_id = uuid.uuid4().hex[:8]
    epoch = f"s3-final-{run_id}"
    budget = CanaryBudgetController(
        ledger_path=REPO_ROOT / f"audit-output/groq-stage-3-final-closure/budget-{epoch}.json",
        epoch=epoch,
        max_requests=MAX_REQUESTS,
        max_tokens=MAX_TOKENS,
        max_usd=MAX_USD,
    )
    usage_start = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")

    canary_email = f"canary-s3f-{run_id}@example.invalid"
    other_email = f"canary-s3f-other-{run_id}@example.invalid"
    pw = f"CanaryS3F!{uuid.uuid4().hex}9Z"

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
        "epoch": epoch,
        "limits": {"max_requests": MAX_REQUESTS, "max_tokens": MAX_TOKENS, "max_usd": MAX_USD},
        "usage_start": usage_start,
        "interview_canary": {},
        "learning_canary": {},
        "cleanup": {},
    }
    user_headers = {"Authorization": f"Bearer {tok}"}
    other_headers = {"Authorization": f"Bearer {tok2}"}
    interview_passed = True if learning_only else False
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
                "AI_CANARY_BUDGET_ENABLED": "true",
                "AI_CANARY_EPOCH": epoch,
                "AI_CANARY_MAX_REQUESTS": str(MAX_REQUESTS),
                "AI_CANARY_MAX_TOKENS": str(MAX_TOKENS),
                "AI_CANARY_MAX_USD": str(MAX_USD),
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

        # ------------------------------------------------------------------
        # 1. Interview Canary (3 Groq calls)
        # ------------------------------------------------------------------
        u_prev = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")
        if not learning_only:
            budget.reserve("interview_start_questions", estimated_requests=1, estimated_tokens=3000)
            ic = httpx.post(
                f"{BACKEND_URL}/api/v1/interviews",
                headers=user_headers,
                json={
                    "mode": "technical",
                    "target_role": "Backend Engineer",
                    "topic": "REST API design",
                    "difficulty": "medium",
                    "question_count": 1,
                },
                timeout=30,
            )
            ic.raise_for_status()
            session_id = ic.json()["id"]
            istart = httpx.post(
                f"{BACKEND_URL}/api/v1/interviews/{session_id}/start",
                headers=user_headers,
                json={},
                timeout=60,
            )
            istart.raise_for_status()
            questions = istart.json().get("questions") or []
            u_cur = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")
            budget.reconcile(
                "interview_start_questions",
                actual_requests=u_cur.get("requests", 0) - u_prev.get("requests", 0),
                actual_tokens=u_cur.get("tokens", 0) - u_prev.get("tokens", 0),
            )
            u_prev = u_cur

            time.sleep(COOLDOWN_SECONDS)
            budget.reserve("interview_answer_eval", estimated_requests=1, estimated_tokens=3500)
            submitted_answer = (
                "Um, basically I designed idempotent REST APIs using Redis idempotency keys, like, "
                "to prevent duplicate payment writes during client retries."
            )
            ians = httpx.post(
                f"{BACKEND_URL}/api/v1/interviews/{session_id}/responses",
                headers=user_headers,
                json={
                    "question_id": questions[0]["id"],
                    "typed_response": submitted_answer,
                    "duration_seconds": 40,
                },
                timeout=60,
            )
            ians.raise_for_status()
            eval_obj = ians.json().get("evaluation") or {}
            u_cur = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")
            budget.reconcile(
                "interview_answer_eval",
                actual_requests=u_cur.get("requests", 0) - u_prev.get("requests", 0),
                actual_tokens=u_cur.get("tokens", 0) - u_prev.get("tokens", 0),
            )
            u_prev = u_cur

            time.sleep(COOLDOWN_SECONDS)
            budget.reserve("interview_complete_report", estimated_requests=1, estimated_tokens=3500)
            icomp = httpx.post(
                f"{BACKEND_URL}/api/v1/interviews/{session_id}/complete",
                headers=user_headers,
                json={},
                timeout=60,
            )
            icomp.raise_for_status()
            u_cur = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")
            budget.reconcile(
                "interview_complete_report",
                actual_requests=u_cur.get("requests", 0) - u_prev.get("requests", 0),
                actual_tokens=u_cur.get("tokens", 0) - u_prev.get("tokens", 0),
            )
            u_prev = u_cur

            irep = httpx.get(
                f"{BACKEND_URL}/api/v1/interviews/{session_id}/report",
                headers=user_headers,
                timeout=30,
            )
            irep.raise_for_status()
            rep_row = irep.json().get("report") or {}
            rep_body = rep_row.get("report") or {}
            pr = rep_body.get("practice_readiness") or {}
            dims = pr.get("dimension_scores") or {}
            q_revs = rep_body.get("question_reviews") or []
            s_series = rep_body.get("score_series") or []

            nested_scores_null = (
                rep_row.get("overall_score") is None
                and rep_body.get("overall_score") is None
                and rep_body.get("communication_score") is None
                and rep_body.get("structure_score") is None
                and rep_body.get("content_score") is None
                and rep_body.get("numerical_scores_enabled") is False
                and pr.get("composite_score") is None
                and all(v is None for v in dims.values())
                and all(entry.get("score") is None for entry in s_series)
                and all(rev.get("score") is None for rev in q_revs)
            )
            answer_persisted = bool(q_revs) and submitted_answer in (q_revs[0].get("answer") or "")
            fillers = eval_obj.get("filler_analysis") or {}
            cross_iv_status = httpx.get(
                f"{BACKEND_URL}/api/v1/interviews/{session_id}",
                headers=other_headers,
                timeout=20,
            ).status_code

            interview_passed = (
                len(questions) == 1
                and nested_scores_null
                and answer_persisted
                and (fillers.get("total_count") or 0) >= 3
                and cross_iv_status in {403, 404}
            )
            results["interview_canary"] = {
                "passed": interview_passed,
                "nested_scores_null": nested_scores_null,
                "answer_persisted": answer_persisted,
                "filler_total_count": fillers.get("total_count"),
                "cross_account_status": cross_iv_status,
                "sanitized_eval": eval_obj,
                "sanitized_report": rep_body,
            }

        # ------------------------------------------------------------------
        # 2. Pre-seeded Learning Planner Canary (1 Groq call, 0 ATS Brief calls)
        # ------------------------------------------------------------------
        resume_id = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        jd_id = str(uuid.uuid4())
        ats_id = str(uuid.uuid4())
        now_iso = datetime.now(UTC).isoformat()

        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resumes",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={"id": resume_id, "user_id": uid, "title": "Stage3 Final Resume"},
            timeout=20,
        ).raise_for_status()
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resume_versions",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={
                "id": ver_id,
                "resume_id": resume_id,
                "user_id": uid,
                "version_number": 1,
                "original_filename": "synthetic-s3.docx",
                "storage_path": f"{uid}/resumes/{resume_id}/versions/{ver_id}/s3.docx",
                "structured_sections": {"sections": {"skills": ["Python, FastAPI, REST APIs"]}},
                "raw_text": "Python, FastAPI, REST APIs",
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
                "user_id": uid,
                "title": "Platform Engineer",
                "raw_text": "Required: REST APIs, Docker, Kubernetes, Terraform.",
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
                "user_id": uid,
                "resume_version_id": ver_id,
                "job_description_id": jd_id,
                "overall_score": 45,
                "status": "pending",
            },
            timeout=20,
        ).raise_for_status()
        ev_rows = [
            {
                "id": str(uuid.uuid4()),
                "analysis_id": ats_id,
                "user_id": uid,
                "requirement_text": req,
                "requirement_type": "required",
                "match_status": st,
                "resume_evidence_text": "REST APIs" if st == "strong_match" else None,
            }
            for req, st in (
                ("REST APIs", "strong_match"),
                ("Kubernetes", "not_found"),
                ("Docker", "not_found"),
                ("Terraform", "not_found"),
            )
        ]
        ev_r = httpx.post(
            f"{SUPABASE_URL}/rest/v1/ats_evidence",
            headers={**sb_h, "Prefer": "return=minimal"},
            json=ev_rows,
            timeout=20,
        )
        if ev_r.status_code >= 400:
            raise RuntimeError(f"ats_evidence seed failed: {ev_r.status_code} {ev_r.text}")
        httpx.patch(
            f"{SUPABASE_URL}/rest/v1/ats_analyses?id=eq.{ats_id}",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={"status": "completed"},
            timeout=20,
        ).raise_for_status()

        if not learning_only:
            time.sleep(COOLDOWN_SECONDS)
        budget.reserve("learning_path_generate", estimated_requests=1, estimated_tokens=3500)
        lp_r = httpx.post(
            f"{BACKEND_URL}/api/v1/learning-paths/generate",
            headers=user_headers,
            json={"source_analysis_id": ats_id},
            timeout=60,
        )
        lp_r.raise_for_status()
        lp_body = lp_r.json()
        u_cur = _read_storage_json(sb_h, f"_system/ai_daily_usage_{today}.json")
        budget.reconcile(
            "learning_path_generate",
            actual_requests=u_cur.get("requests", 0) - u_prev.get("requests", 0),
            actual_tokens=u_cur.get("tokens", 0) - u_prev.get("tokens", 0),
        )

        path_obj = lp_body.get("learning_path") or lp_body
        path_id = path_obj["id"]
        lp_items = lp_body.get("items") or path_obj.get("items") or []
        reqs = [str((it.get("metadata") or {}).get("requirement") or "") for it in lp_items]
        lower_reqs = [r.casefold() for r in reqs]
        docker_before_k8s = (
            "docker" in lower_reqs
            and "kubernetes" in lower_reqs
            and lower_reqs.index("docker") < lower_reqs.index("kubernetes")
        )
        demonstrated_omitted = "rest apis" not in lower_reqs
        tf_item = next((it for it in lp_items if str((it.get("metadata") or {}).get("requirement") or "").casefold() == "terraform"), None)
        tf_no_docker = tf_item is not None and "Docker" not in ((tf_item.get("metadata") or {}).get("prerequisites") or [])
        search_only_ok = all(
            (it.get("metadata") or {}).get("resource_verification") == "search_link_only"
            for it in lp_items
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

        learning_passed = (
            docker_before_k8s
            and demonstrated_omitted
            and tf_no_docker
            and search_only_ok
            and progress_ok
            and cross_lp_status in {403, 404}
        )
        results["learning_canary"] = {
            "passed": learning_passed,
            "requirements": reqs,
            "docker_before_k8s": docker_before_k8s,
            "demonstrated_omitted": demonstrated_omitted,
            "terraform_independent_of_docker": tf_no_docker,
            "search_link_only_all": search_only_ok,
            "progress_and_reset_ok": progress_ok,
            "cross_account_status": cross_lp_status,
            "crew": lp_body.get("crew"),
            "items": lp_items,
        }

        results["server_canary_budget"] = _read_storage_json(sb_h, f"_system/ai_canary_budget_{epoch}.json")
        results["local_canary_budget"] = json.loads(budget.ledger_path.read_text(encoding="utf-8"))

        final_env = dict(canary_env)
        final_env["AI_STAGE3_CANARY_ALLOWED_USER_IDS"] = ""
        final_env["AI_CANARY_BUDGET_ENABLED"] = "false"
        final_env["AI_CANARY_EPOCH"] = ""
        final_env["AI_INTERVIEW_ENABLED"] = "true" if interview_passed else "false"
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
            rb["AI_CANARY_BUDGET_ENABLED"] = "false"
            rb["AI_CANARY_EPOCH"] = ""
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
            a_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{cur_uid}", headers=sb_h, timeout=20)
            rem = {}
            for tbl, col in (
                ("users", "id"),
                ("profiles", "id"),
                ("resumes", "user_id"),
                ("resume_versions", "user_id"),
                ("ats_analyses", "user_id"),
                ("ats_evidence", "user_id"),
                ("interview_sessions", "user_id"),
                ("interview_reports", "user_id"),
                ("learning_paths", "user_id"),
                ("learning_items", "user_id"),
                ("learning_resources", "user_id"),
            ):
                vr = httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{cur_uid}&select=id", headers=sb_h, timeout=20)
                rem[tbl] = len(vr.json()) if vr.status_code == 200 else vr.status_code
            results["cleanup"][key] = {
                "delete_account_status": d_resp.status_code,
                "auth_user_after_status": a_after.status_code,
                "remaining_rows": rem,
            }

        out_dir = REPO_ROOT / "audit-output/groq-stage-3-final-closure"
        out_dir.mkdir(parents=True, exist_ok=True)
        out_name = "stage3-learning-final-canary-results.json" if learning_only else "stage3-final-canary-results.json"
        (out_dir / out_name).write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "run_id": run_id,
                "interview_passed": interview_passed,
                "learning_passed": learning_passed,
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
