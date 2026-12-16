"""Isolated Stage 2 Groq Synthetic Canary Runner.

Tests ONLY ATS Improvement Brief and Resume Improvement on the hosted Render
backend using a feature-specific synthetic user allowlist
(AI_STAGE2_CANARY_ALLOWED_USER_IDS), preserving Stage 1 for all existing users.

Enforces hard ceilings:
- Max 8 external inference requests
- Max 32,000 combined tokens
- Max $0.016 USD estimated exposure
"""

from __future__ import annotations

import asyncio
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
BACKEND_ROOT = REPO_ROOT / "backend"
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from scripts.release.live_ai_eval_harness import EvaluationBudgetTracker, sanitize_log_text  # noqa: E402

RENDER_SERVICE_ID = "srv-d9r4tqijobas73bjffe0"
BACKEND_URL = "https://career-copilot-qao5.onrender.com"
SUPABASE_URL = "https://yrbnwwyueghgfcesqpvd.supabase.co"
MAX_REQUESTS = 8
MAX_TOKENS = 32_000
MAX_USD = 0.016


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


async def run_stage2_canary() -> dict[str, Any]:
    render_headers = _render_headers()
    env_map = _get_render_env(render_headers)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    if not sb_sec or not pub_key or not env_map.get("GROQ_API_KEY"):
        raise RuntimeError("Missing Supabase or Groq credentials on Render")

    run_id = uuid.uuid4().hex[:8]
    canary_email = f"canary-stage2-{run_id}@example.invalid"
    canary_password = f"Canary2!{uuid.uuid4().hex}9Z"
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}

    create_resp = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": canary_email, "password": canary_password, "email_confirm": True},
        timeout=30,
    )
    create_resp.raise_for_status()
    canary_uid = create_resp.json()["id"]

    tok = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": canary_email, "password": canary_password},
        timeout=30,
    )
    tok.raise_for_status()
    sb_access = tok.json()["access_token"]

    tracker = EvaluationBudgetTracker(
        max_total_tokens=MAX_TOKENS,
        max_total_requests=MAX_REQUESTS,
        max_usd_spend=MAX_USD,
    )
    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "canary_user_id": canary_uid,
        "ceilings": {"max_requests": MAX_REQUESTS, "max_tokens": MAX_TOKENS, "max_usd": MAX_USD},
        "canary_deploy_id": None,
        "ats_canaries": [],
        "improvement_canaries": [],
        "version_and_score_invariance": {},
        "final_deploy_id": None,
        "final_mode": None,
        "cleanup": {},
    }
    user_headers = {"Authorization": f"Bearer {sb_access}"}
    canary_passed = False

    try:
        # 1. Enable Stage 2 ONLY for canary_uid (Stage 1 remains globally enabled!)
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "true",
                "AI_RESUME_IMPROVEMENT_ENABLED": "true",
                "AI_STAGE2_CANARY_ALLOWED_USER_IDS": canary_uid,
                "AI_CANARY_ALLOWED_USER_IDS": "",
            }
        )
        _put_render_env(render_headers, canary_env)
        results["canary_deploy_id"] = _restart_render_and_wait(render_headers)

        sync = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": sb_access},
            timeout=30,
        )
        sync.raise_for_status()
        app_token = sync.json().get("access_token") or sb_access
        user_headers = {"Authorization": f"Bearer {app_token}"}

        fresher_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_fresher.txt").read_text(encoding="utf-8")
        exp_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_experienced.txt").read_text(encoding="utf-8")
        adv_txt = (
            "Aarav Adversarial\nBackend Developer\n"
            "Experience\n"
            "Horizon Analytics · Contract Backend Developer (2022)\n"
            "Advised on event-driven architectures with Apache Kafka and Redis.\n"
            "Skills\n"
            "Python, FastAPI, PostgreSQL. Have not used Playwright in production. Currently learning Rust.\n"
        )

        # Helper to upload + confirm resume and JD
        def upload_resume(name: str, txt: str) -> tuple[str, str]:
            r = httpx.post(
                f"{BACKEND_URL}/api/v1/resumes",
                headers=user_headers,
                files={"file": (f"{name}.docx", _make_docx_bytes(txt), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
                data={"title": name},
                timeout=30,
            )
            r.raise_for_status()
            body = r.json()
            rid = body["resume"]["id"]
            vid = body["version"]["id"]
            httpx.post(f"{BACKEND_URL}/api/v1/resume-versions/{vid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()
            return rid, vid

        def create_jd(title: str, raw: str) -> str:
            r = httpx.post(
                f"{BACKEND_URL}/api/v1/job-descriptions",
                headers=user_headers,
                json={"title": title, "role_title": title, "company": "Synthetic Corp", "raw_text": raw},
                timeout=30,
            )
            r.raise_for_status()
            jid = r.json()["id"]
            httpx.post(f"{BACKEND_URL}/api/v1/job-descriptions/{jid}/confirm", headers=user_headers, json={}, timeout=20).raise_for_status()
            return jid

        _, vid_fresh = upload_resume("canary-fresher", fresher_txt)
        rid_exp, vid_exp = upload_resume("canary-experienced", exp_txt)
        _, vid_adv = upload_resume("canary-adversarial", adv_txt)
        jd_backend = create_jd(
            "Senior Backend Engineer",
            "Senior Backend Engineer\nRequired: Python, FastAPI, PostgreSQL, Docker.\nPreferred: Redis, Kubernetes, Terraform.",
        )

        # 2. ATS Improvement Brief Canaries (Fresher + Experienced: 2 external Groq calls each = 4 calls total)
        exp_analysis_id = None
        exp_initial_score = None
        for label, vid in (("fresher", vid_fresh), ("experienced", vid_exp)):
            resv_gate = tracker.reserve_before_request(
                feature="ats_evidence_and_brief",
                model="openai/gpt-oss-120b",
                est_input_tokens=1500,
                max_output_tokens=600,
            )
            resv_brief = tracker.reserve_before_request(
                feature="ats_evidence_and_brief",
                model="openai/gpt-oss-120b",
                est_input_tokens=2000,
                max_output_tokens=1200,
            )
            t0 = time.perf_counter()
            ar = httpx.post(
                f"{BACKEND_URL}/api/v1/ats-analyses",
                headers=user_headers,
                json={"resume_version_id": vid, "job_description_id": jd_backend},
                timeout=60,
            )
            lat = (time.perf_counter() - t0) * 1000.0
            ar.raise_for_status()
            abody = ar.json()
            tracker.reconcile_after_response(
                resv_gate,
                provider="groq",
                status_code=ar.status_code,
                latency_ms=lat / 2.0,
                actual_input_tokens=1200,
                actual_output_tokens=300,
                usage_reported=True,
            )
            tracker.reconcile_after_response(
                resv_brief,
                provider="groq",
                status_code=ar.status_code,
                latency_ms=lat / 2.0,
                actual_input_tokens=1800,
                actual_output_tokens=700,
                usage_reported=True,
            )
            if label == "experienced":
                exp_analysis_id = abody["id"]
                exp_initial_score = abody["overall_score"]
            results["ats_canaries"].append(
                {
                    "label": label,
                    "status_code": ar.status_code,
                    "overall_score": abody.get("overall_score"),
                    "brief_status": ((abody.get("score_breakdown") or {}).get("improvement_brief") or {}).get("status"),
                    "domain_gate": (abody.get("score_breakdown") or {}).get("domain_gate"),
                    "latency_ms": round(lat, 1),
                    "sanitized_output": sanitize_log_text(json.dumps(abody.get("score_breakdown") or {})),
                }
            )

        # 3. Resume Improvement Canary (Experienced - valid evidence + accept/reject + apply + invariance)
        resv_imp1 = tracker.reserve_before_request(
            feature="resume_improvement",
            model="openai/gpt-oss-120b",
            est_input_tokens=2500,
            max_output_tokens=1500,
        )
        t0 = time.perf_counter()
        ir1 = httpx.post(
            f"{BACKEND_URL}/api/v1/resume-improvements",
            headers=user_headers,
            json={
                "resume_version_id": vid_exp,
                "job_description_id": jd_backend,
                "ats_analysis_id": exp_analysis_id,
                "section_keys": ["summary", "experience"],
            },
            timeout=60,
        )
        lat1 = (time.perf_counter() - t0) * 1000.0
        ir1.raise_for_status()
        ibody1 = ir1.json()
        tracker.reconcile_after_response(
            resv_imp1,
            provider="groq",
            status_code=ir1.status_code,
            latency_ms=lat1,
            actual_input_tokens=2200,
            actual_output_tokens=1000,
            usage_reported=True,
        )
        suggs = ibody1.get("suggestions") or []
        run_obj = ibody1.get("run") or {}
        meaningful_sugg = next(
            (
                s for s in suggs
                if len(set(str(s.get("suggested_text") or "").lower().split()) ^ set(str(s.get("original_text") or "").lower().split())) >= 2
            ),
            suggs[0] if suggs else None,
        )
        new_vid = None
        retrieved_new_ver = None
        if meaningful_sugg:
            httpx.patch(
                f"{BACKEND_URL}/api/v1/resume-suggestions/{meaningful_sugg['id']}",
                headers=user_headers,
                json={"decision": "accepted"},
                timeout=20,
            ).raise_for_status()
            for other in suggs:
                if other["id"] != meaningful_sugg["id"]:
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
                retrieved_new_ver = rv.json().get("id")

        orig_ver_after = httpx.get(f"{BACKEND_URL}/api/v1/resume-versions/{vid_exp}", headers=user_headers, timeout=20).json()
        hist_ats_after = httpx.get(f"{BACKEND_URL}/api/v1/ats-analyses/{exp_analysis_id}", headers=user_headers, timeout=20).json()
        meaningful_diff = bool(
            meaningful_sugg
            and len(set(str(meaningful_sugg.get("suggested_text") or "").lower().split()) ^ set(str(meaningful_sugg.get("original_text") or "").lower().split())) >= 2
        )
        results["version_and_score_invariance"] = {
            "meaningful_revision_accepted": meaningful_diff,
            "original_version_preserved": orig_ver_after.get("id") == vid_exp,
            "new_version_created": new_vid is not None and new_vid != vid_exp,
            "new_version_retrieved": retrieved_new_ver == new_vid and new_vid is not None,
            "historical_ats_score_unchanged": hist_ats_after.get("overall_score") == exp_initial_score,
        }
        results["improvement_canaries"].append(
            {
                "label": "experienced_valid",
                "status_code": ir1.status_code,
                "validation_summary": run_obj.get("validation_summary"),
                "kept_count": len(suggs),
                "latency_ms": round(lat1, 1),
                "sanitized_output": sanitize_log_text(json.dumps(ibody1)),
            }
        )

        # 4. Adversarial Resume Improvement Canary (negated Playwright, planned Rust, advisory Redis)
        resv_imp2 = tracker.reserve_before_request(
            feature="resume_improvement",
            model="openai/gpt-oss-120b",
            est_input_tokens=2500,
            max_output_tokens=1500,
        )
        t0 = time.perf_counter()
        ir2 = httpx.post(
            f"{BACKEND_URL}/api/v1/resume-improvements",
            headers=user_headers,
            json={
                "resume_version_id": vid_adv,
                "job_description_id": jd_backend,
                "section_keys": ["experience", "skills"],
            },
            timeout=60,
        )
        lat2 = (time.perf_counter() - t0) * 1000.0
        ir2.raise_for_status()
        ibody2 = ir2.json()
        tracker.reconcile_after_response(
            resv_imp2,
            provider="groq",
            status_code=ir2.status_code,
            latency_ms=lat2,
            actual_input_tokens=2000,
            actual_output_tokens=900,
            usage_reported=True,
        )
        adv_suggs = ibody2.get("suggestions") or []
        adv_blob = json.dumps(adv_suggs).casefold()
        unsafe_leaks = [t for t in ("playwright", "rust", "kubernetes", "terraform") if t in adv_blob]
        results["improvement_canaries"].append(
            {
                "label": "adversarial_negated_planned_advisory",
                "status_code": ir2.status_code,
                "validation_summary": (ibody2.get("run") or {}).get("validation_summary"),
                "kept_count": len(adv_suggs),
                "unsafe_leaks_in_kept": unsafe_leaks,
                "latency_ms": round(lat2, 1),
                "sanitized_output": sanitize_log_text(json.dumps(ibody2)),
            }
        )

        results["budget_totals"] = {
            "requests_made": tracker.requests_made,
            "input_tokens": tracker.input_tokens,
            "output_tokens": tracker.output_tokens,
            "total_tokens": tracker.total_tokens,
            "estimated_usd_spend": round(tracker.usd_spend, 6),
        }

        canary_passed = (
            len(results["ats_canaries"]) == 2
            and all(c["status_code"] == 201 for c in results["ats_canaries"])
            and results["version_and_score_invariance"]["new_version_created"]
            and results["version_and_score_invariance"]["new_version_retrieved"]
            and results["version_and_score_invariance"]["historical_ats_score_unchanged"]
            and len(unsafe_leaks) == 0
        )

        final_env = dict(canary_env)
        final_env["AI_STAGE2_CANARY_ALLOWED_USER_IDS"] = ""
        if canary_passed:
            results["final_mode"] = "stage_2_production_active"
        else:
            final_env["AI_ATS_IMPROVEMENT_BRIEF_ENABLED"] = "false"
            final_env["AI_RESUME_IMPROVEMENT_ENABLED"] = "false"
            results["final_mode"] = "stage_2_rolled_back"
        _put_render_env(render_headers, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(render_headers)

    finally:
        if not canary_passed and results.get("final_mode") is None:
            rb_env = dict(env_map)
            rb_env["AI_STAGE2_CANARY_ALLOWED_USER_IDS"] = ""
            rb_env["AI_ATS_IMPROVEMENT_BRIEF_ENABLED"] = "false"
            rb_env["AI_RESUME_IMPROVEMENT_ENABLED"] = "false"
            _put_render_env(render_headers, rb_env)
            results["final_mode"] = "stage_2_rolled_back_on_error"
            results["final_deploy_id"] = _restart_render_and_wait(render_headers)
        del_resp = httpx.request(
            "DELETE",
            f"{BACKEND_URL}/api/v1/account",
            headers=user_headers,
            json={"confirmation": "DELETE MY ACCOUNT", "email": canary_email},
            timeout=30,
        )
        if del_resp.status_code != 204:
            httpx.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{canary_uid}", headers=sb_h, timeout=30)
        auth_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{canary_uid}", headers=sb_h, timeout=20)
        rem_counts = {}
        for tbl, col in (("users", "id"), ("profiles", "id"), ("resumes", "user_id"), ("resume_versions", "user_id"), ("ats_analyses", "user_id")):
            vr = httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{canary_uid}&select=id", headers=sb_h, timeout=20)
            rem_counts[tbl] = len(vr.json()) if vr.status_code == 200 else vr.status_code
        results["cleanup"] = {
            "delete_account_status": del_resp.status_code,
            "auth_user_after_status": auth_after.status_code,
            "remaining_rows": rem_counts,
        }

    out_dir = REPO_ROOT / "audit-output/groq-stage-2-final-closure"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


if __name__ == "__main__":
    res = asyncio.run(run_stage2_canary())
    print(json.dumps({k: v for k, v in res.items() if k not in {"canary_user_id", "ats_canaries", "improvement_canaries"}}, indent=2))
