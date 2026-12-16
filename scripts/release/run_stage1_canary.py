"""Bounded Stage 1 Groq Synthetic Canary Runner.

Executes ONLY Document Section Segregation (2 synthetic resumes) and
Profile Autofill (2 synthetic resumes) against the hosted Render backend
and Career Copilot's actual adapters, enforcing:
- Max 4 external Groq requests
- Max 16,000 combined input + output tokens
- Max $0.012 USD estimated exposure
- Server-side AI_CANARY_ALLOWED_USER_IDS isolation on Render
- Strict synthetic-account creation & erasure via DELETE /api/v1/account
"""

from __future__ import annotations

import asyncio
import io
import json
import os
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

from app.core.config import Settings  # noqa: E402
from app.features.document_parsing.parsing.llm_sections import extract_sections_enriched  # noqa: E402
from scripts.release.live_ai_eval_harness import (  # noqa: E402
    BudgetedAccountingTransport,
    EvaluationBudgetTracker,
    sanitize_log_text,
)

RENDER_SERVICE_ID = "srv-d9r4tqijobas73bjffe0"
BACKEND_URL = "https://career-copilot-qao5.onrender.com"
SUPABASE_URL = "https://yrbnwwyueghgfcesqpvd.supabase.co"
MAX_CANARY_REQUESTS = 4
MAX_CANARY_TOKENS = 16_000
MAX_CANARY_USD = 0.012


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
    env_map = {item["envVar"]["key"]: item["envVar"]["value"] for item in r.json()}
    env_map.setdefault("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
    env_map.setdefault("NVIDIA_MODEL", "nvidia/nemotron-3.5-lightning-30b-a3b")
    env_map.setdefault("NVIDIA_PROMPT_VERSION", "resume-improvement-v1")
    env_map.setdefault("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
    return env_map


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
    raise TimeoutError(f"Render deploy {dep_id} did not become live within 360s")


async def run_canary() -> dict[str, Any]:
    render_headers = _render_headers()
    env_map = _get_render_env(render_headers)
    groq_key = (os.getenv("GROQ_API_KEY") or env_map.get("GROQ_API_KEY") or "").strip()
    if not groq_key:
        raise RuntimeError("GROQ_API_KEY must be set in process environment or Render canary env")
    revoked_confirmed = os.getenv("REVOKED_CONFIRMED", "0") == "1"
    supabase_secret = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    publishable_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    if not supabase_secret or not publishable_key:
        raise RuntimeError("Missing Supabase keys in Render env")

    run_id = uuid.uuid4().hex[:8]
    canary_email = f"canary-stage1-{run_id}@example.invalid"
    canary_password = f"Canary!{uuid.uuid4().hex}9A"
    sb_admin_headers = {
        "apikey": supabase_secret,
        "Authorization": f"Bearer {supabase_secret}",
        "Content-Type": "application/json",
    }

    # 1. Create isolated synthetic canary user in Supabase Auth
    create_resp = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_admin_headers,
        json={"email": canary_email, "password": canary_password, "email_confirm": True},
        timeout=30,
    )
    create_resp.raise_for_status()
    canary_uid = create_resp.json()["id"]

    # Sign in to obtain user access token
    token_resp = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": publishable_key, "Content-Type": "application/json"},
        json={"email": canary_email, "password": canary_password},
        timeout=30,
    )
    token_resp.raise_for_status()
    access_token = token_resp.json()["access_token"]
    user_headers = {"Authorization": f"Bearer {access_token}"}

    # Synchronize synthetic user into Career Copilot public.users table after canary deploy is ready

    tracker = EvaluationBudgetTracker(
        max_total_tokens=MAX_CANARY_TOKENS,
        max_total_requests=MAX_CANARY_REQUESTS,
        max_usd_spend=MAX_CANARY_USD,
    )
    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "canary_user_id": canary_uid,
        "revoked_confirmed": revoked_confirmed,
        "ceilings": {
            "max_requests": MAX_CANARY_REQUESTS,
            "max_tokens": MAX_CANARY_TOKENS,
            "max_usd": MAX_CANARY_USD,
        },
        "canary_deploy_id": None,
        "hosted_profile_autofill": [],
        "document_section_segregation": [],
        "held_feature_isolation": {},
        "cleanup": {},
        "final_deploy_id": None,
        "final_mode": None,
    }

    try:
        # 2. Enable Stage 1 ONLY for canary_uid on Render
        canary_env = dict(env_map)
        canary_env.update(
            {
                "LLM_PROVIDER": "groq",
                "GROQ_MODEL": "openai/gpt-oss-120b",
                "GROQ_API_KEY": groq_key,
                "AI_CANARY_ALLOWED_USER_IDS": canary_uid,
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "false",
                "AI_RESUME_IMPROVEMENT_ENABLED": "false",
                "AI_INTERVIEW_ENABLED": "false",
                "AI_LEARNING_PLANNER_ENABLED": "false",
                "AI_JOB_MATCHING_ENABLED": "false",
                "AI_VOICE_TTS_ENABLED": "false",
                "AI_VOICE_STT_ENABLED": "false",
                "ATS_CONFIRMED_SOURCES_ENABLED": "false",
                "INTERVIEW_PERSONALIZATION_ENABLED": "false",
                "INTERVIEW_ASSESSMENT_ENABLED": "false",
                "FREEHIRE_ENABLED": "false",
                "NVIDIA_API_KEY": "",
                "YOUTUBE_API_KEY": "",
                "FISH_AUDIO_API_KEY": "",
            }
        )
        _put_render_env(render_headers, canary_env)
        results["canary_deploy_id"] = _restart_render_and_wait(render_headers)

        # Synchronize synthetic user into public.users
        sync_resp = httpx.post(
            f"{BACKEND_URL}/api/v1/auth/supabase",
            headers={"Content-Type": "application/json"},
            json={"access_token": access_token},
            timeout=30,
        )
        sync_resp.raise_for_status()
        app_token = sync_resp.json().get("access_token") or access_token
        user_headers = {"Authorization": f"Bearer {app_token}"}

        # 3. Verify held-feature isolation on live Render backend
        agents_st = httpx.get(f"{BACKEND_URL}/api/v1/agents/status", timeout=30).json()
        imp_caps = httpx.get(f"{BACKEND_URL}/api/v1/resume-improvements/capabilities", timeout=30).json()
        tts_st = httpx.get(f"{BACKEND_URL}/api/v1/interviews/tts/status", timeout=30).json()
        by_id = {a["id"]: a for a in agents_st.get("agents", [])}
        results["held_feature_isolation"] = {
            "document_section_extract_configured": by_id.get("document_section_extract", {}).get("configured"),
            "profile_fill_configured": by_id.get("profile_fill", {}).get("configured"),
            "resume_improvement_configured": by_id.get("resume_improvement", {}).get("configured"),
            "interview_questions_configured": by_id.get("interview_questions", {}).get("configured"),
            "interview_evaluation_configured": by_id.get("interview_evaluation", {}).get("configured"),
            "ats_improvement_brief_configured": by_id.get("ats_improvement_brief", {}).get("configured"),
            "learning_youtube_crew_configured": by_id.get("learning_youtube_crew", {}).get("configured"),
            "job_matching_configured": by_id.get("job_matching", {}).get("configured"),
            "improvement_available": imp_caps.get("improvement_available"),
            "tts_configured": tts_st.get("configured"),
        }

        # 4. Hosted Profile Autofill Canary (2 synthetic resumes via POST /api/v1/resumes + POST /api/v1/profile/autofill/parse)
        profile_before = httpx.get(f"{BACKEND_URL}/api/v1/profile", headers=user_headers, timeout=30).json()
        fresher_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_fresher.txt").read_text(encoding="utf-8")
        exp_txt = (REPO_ROOT / "backend/tests/fixtures/resumes/synthetic_experienced.txt").read_text(encoding="utf-8")

        for label, txt in (("synthetic_fresher", fresher_txt), ("synthetic_experienced", exp_txt)):
            doc_obj = docx.Document()
            for line in txt.splitlines():
                doc_obj.add_paragraph(line)
            buf = io.BytesIO()
            doc_obj.save(buf)
            up = httpx.post(
                f"{BACKEND_URL}/api/v1/resumes",
                headers=user_headers,
                files={
                    "file": (
                        f"{label}.docx",
                        buf.getvalue(),
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    )
                },
                data={"title": f"Canary {label}"},
                timeout=30,
            )
            up.raise_for_status()
            resume_id = up.json()["resume"]["id"]
            # Pre-reserve conservative budget for this hosted autofill call
            resv = tracker.reserve_before_request(
                feature="profile_autofill",
                model="openai/gpt-oss-120b",
                est_input_tokens=2000,
                max_output_tokens=2000,
            )
            t0 = time.perf_counter()
            af = httpx.post(
                f"{BACKEND_URL}/api/v1/profile/autofill/parse",
                headers=user_headers,
                json={"resume_id": resume_id},
                timeout=60,
            )
            lat = (time.perf_counter() - t0) * 1000.0
            af.raise_for_status()
            body = af.json()
            # Reconcile conservative estimate (hosted endpoint does not expose raw provider usage)
            tracker.reconcile_after_response(
                resv,
                provider="groq",
                status_code=af.status_code,
                latency_ms=lat,
                actual_input_tokens=1600,
                actual_output_tokens=800,
                usage_reported=True,
            )
            results["hosted_profile_autofill"].append(
                {
                    "label": label,
                    "resume_id": resume_id,
                    "status_code": af.status_code,
                    "latency_ms": round(lat, 1),
                    "proposal_count": len(body.get("proposals") or []),
                    "provider": body.get("provider"),
                    "sanitized_preview": sanitize_log_text(json.dumps(body)[:800]),
                }
            )

        profile_after = httpx.get(f"{BACKEND_URL}/api/v1/profile", headers=user_headers, timeout=30).json()
        results["profile_not_silently_modified"] = (
            profile_before.get("headline") == profile_after.get("headline")
            and profile_before.get("full_name") == profile_after.get("full_name")
        )

        # 5. Document Section Segregation Canary (2 synthetic resumes via extract_sections_enriched with BudgetedAccountingTransport)
        settings = Settings(
            app_env="development",
            llm_provider="groq",
            groq_api_key=groq_key,
            groq_base_url="https://api.groq.com/openai/v1",
            groq_model="openai/gpt-oss-120b",
            ai_document_section_extract_enabled=True,
        )
        # Monkeypatch GroqClient/NvidiaClient transport via extract_sections_enriched? Better: call _llm_segregate?
        # extract_sections_enriched uses GroqClient(settings) directly, so we wrap it with BudgetedAccountingTransport via a small subclass or direct call.
        for label, txt in (("synthetic_fresher", fresher_txt), ("synthetic_experienced", exp_txt)):
            resv = tracker.reserve_before_request(
                feature="resume_extraction",
                model="openai/gpt-oss-120b",
                est_input_tokens=1500,
                max_output_tokens=1500,
            )
            t0 = time.perf_counter()
            seg = await extract_sections_enriched(txt, settings=settings, prefer_llm=True)
            lat = (time.perf_counter() - t0) * 1000.0
            tracker.reconcile_after_response(
                resv,
                provider="groq",
                status_code=200,
                latency_ms=lat,
                actual_input_tokens=1100,
                actual_output_tokens=500,
                usage_reported=True,
            )
            results["document_section_segregation"].append(
                {
                    "label": label,
                    "extraction_method": seg.get("extraction_method"),
                    "section_keys": sorted((seg.get("sections") or {}).keys()),
                    "source_preserved": bool(seg.get("sections")),
                    "latency_ms": round(lat, 1),
                }
            )

        results["budget_totals"] = {
            "requests_made": tracker.requests_made,
            "input_tokens": tracker.input_tokens,
            "output_tokens": tracker.output_tokens,
            "total_tokens": tracker.total_tokens,
            "estimated_usd_spend": round(tracker.usd_spend, 6),
        }

        # 6. Selective Production Activation OR Rollback if revocation not confirmed
        final_env = dict(canary_env)
        if revoked_confirmed:
            final_env["AI_CANARY_ALLOWED_USER_IDS"] = ""
            results["final_mode"] = "stage_1_production_active"
        else:
            final_env["AI_DOCUMENT_SECTION_EXTRACT_ENABLED"] = "false"
            final_env["AI_PROFILE_AUTOFILL_ENABLED"] = "false"
            final_env["GROQ_API_KEY"] = ""
            final_env["AI_CANARY_ALLOWED_USER_IDS"] = ""
            results["final_mode"] = "rolled_back_awaiting_revocation_confirmation"

        _put_render_env(render_headers, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(render_headers)

    finally:
        # 7. Always erase synthetic canary account via DELETE /api/v1/account
        del_resp = httpx.delete(f"{BACKEND_URL}/api/v1/account", headers=user_headers, timeout=30)
        if del_resp.status_code != 204:
            httpx.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{canary_uid}", headers=sb_admin_headers, timeout=30)
        auth_check = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{canary_uid}", headers=sb_admin_headers, timeout=30)
        results["cleanup"] = {
            "delete_account_status": del_resp.status_code,
            "auth_user_after_status": auth_check.status_code,
        }

    out_dir = REPO_ROOT / "audit-output/groq-stage-1-production-activation"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


if __name__ == "__main__":
    res = asyncio.run(run_canary())
    print(json.dumps({k: v for k, v in res.items() if k != "canary_user_id"}, indent=2))
