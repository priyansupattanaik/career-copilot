"""Stage 4 Production Activation Canary: Job Matching, Groq Orpheus TTS, Groq Whisper STT, Optional YouTube.

Enforces server-side CanaryBudgetGuard across all integrations:
- AI Job Matching: <= 1 LLM request, 4,000 tokens ($0.002)
- Groq Orpheus TTS: <= 4 requests, 600 chars ($0.0132)
- Groq Whisper STT: <= 2 requests, 30 billable seconds ($0.00034)
- YouTube Data API: <= 2 requests, 200 quota units (free quota, only if fresh key supplied)
- Combined ceiling: <= $0.016 USD
"""

from __future__ import annotations

import json
import re
import tempfile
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
    return r.json() if r.status_code == 200 else {}


def _word_error_rate(ref: str, hyp: str) -> float:
    r_words = re.findall(r"[a-z0-9]+", ref.casefold())
    h_words = re.findall(r"[a-z0-9]+", hyp.casefold())
    if not r_words:
        return 0.0 if not h_words else 1.0
    dp = list(range(len(h_words) + 1))
    for i, rw in enumerate(r_words, 1):
        prev = dp[0]
        dp[0] = i
        for j, hw in enumerate(h_words, 1):
            cur = dp[j]
            dp[j] = prev if rw == hw else 1 + min(prev, dp[j], dp[j - 1])
            prev = cur
    return round(dp[-1] / len(r_words), 3)


def _word_overlap_ratio(ref: str, hyp: str) -> float:
    r_toks = set(re.findall(r"[a-z0-9]+", ref.casefold()))
    h_toks = set(re.findall(r"[a-z0-9]+", hyp.casefold()))
    if not r_toks:
        return 0.0
    return round(len(r_toks & h_toks) / len(r_toks), 3)


def main() -> None:
    r_h = _render_headers()
    env_map = _get_render_env(r_h)
    sb_sec = env_map.get("SUPABASE_SECRET_KEY") or env_map.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    pub_key = env_map.get("SUPABASE_PUBLISHABLE_KEY") or ""
    sb_h = {"apikey": sb_sec, "Authorization": f"Bearer {sb_sec}", "Content-Type": "application/json"}

    yt_file = Path(tempfile.gettempdir()) / "cc_yt_key.txt"
    fresh_yt_key = yt_file.read_text(encoding="utf-8").strip() if yt_file.is_file() else ""
    if not fresh_yt_key:
        fresh_yt_key = (env_map.get("YOUTUBE_API_KEY") or "").strip()

    run_id = uuid.uuid4().hex[:8]
    epoch = f"s4-final-{run_id}"
    canary_email = f"canary-s4-{run_id}@example.invalid"
    pw = f"CanaryS4!{uuid.uuid4().hex}9Z"

    uid = httpx.post(
        f"{SUPABASE_URL}/auth/v1/admin/users",
        headers=sb_h,
        json={"email": canary_email, "password": pw, "email_confirm": True},
        timeout=30,
    ).json()["id"]
    tok = httpx.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": pub_key, "Content-Type": "application/json"},
        json={"email": canary_email, "password": pw},
        timeout=30,
    ).json()["access_token"]

    results: dict[str, Any] = {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "run_id": run_id,
        "epoch": epoch,
        "youtube_key_supplied": bool(fresh_yt_key),
        "job_matching_canary": {},
        "tts_canary": {},
        "stt_canary": {},
        "youtube_canary": {"status": "skipped_no_fresh_key"} if not fresh_yt_key else {},
        "cleanup": {},
    }
    user_headers = {"Authorization": f"Bearer {tok}"}
    jm_passed = False
    tts_passed = False
    stt_passed = False
    yt_passed = False

    try:
        canary_env = dict(env_map)
        canary_env.update(
            {
                "AI_DOCUMENT_SECTION_EXTRACT_ENABLED": "true",
                "AI_PROFILE_AUTOFILL_ENABLED": "true",
                "AI_ATS_IMPROVEMENT_BRIEF_ENABLED": "true",
                "AI_INTERVIEW_ENABLED": "true",
                "AI_LEARNING_PLANNER_ENABLED": "true",
                "AI_RESUME_IMPROVEMENT_ENABLED": "false",
                "AI_JOB_MATCHING_ENABLED": "true",
                "AI_VOICE_TTS_ENABLED": "true",
                "AI_VOICE_STT_ENABLED": "true",
                "FREEHIRE_ENABLED": "false",
                "AI_CANARY_BUDGET_ENABLED": "true",
                "AI_CANARY_EPOCH": epoch,
                "AI_CANARY_MAX_REQUESTS": "4",
                "AI_CANARY_MAX_TOKENS": "8000",
                "AI_CANARY_MAX_USD": "0.016",
                "AI_CANARY_MAX_TTS_CHARS": "600",
                "AI_CANARY_MAX_STT_SECONDS": "30",
                "AI_CANARY_MAX_YOUTUBE_QUOTA_UNITS": "200",
            }
        )
        if fresh_yt_key:
            canary_env["YOUTUBE_API_KEY"] = fresh_yt_key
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

        # ------------------------------------------------------------------
        # 1. AI Job Matching Canary (pre-seeded confirmed resume_version)
        # ------------------------------------------------------------------
        resume_id = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        now_iso = datetime.now(UTC).isoformat()
        httpx.post(
            f"{SUPABASE_URL}/rest/v1/resumes",
            headers={**sb_h, "Prefer": "return=minimal"},
            json={"id": resume_id, "user_id": uid, "title": "Stage4 Synthetic Resume"},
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
                "original_filename": "s4.docx",
                "storage_path": f"{uid}/s4.docx",
                "structured_sections": {"sections": {"skills": ["Python, FastAPI, PostgreSQL, Docker"]}},
                "raw_text": "Python, FastAPI, PostgreSQL, Docker backend engineer.",
                "extraction_status": "confirmed",
                "candidate_confirmed_at": now_iso,
            },
            timeout=20,
        ).raise_for_status()

        jm_r = httpx.post(
            f"{BACKEND_URL}/api/v1/job-recommendations/generate",
            headers=user_headers,
            json={"resume_version_id": ver_id, "limit": 3, "offset": 0},
            timeout=60,
        )
        jm_r.raise_for_status()
        jm_body = jm_r.json()
        recs = jm_body.get("recommendations") or []
        first_rec = recs[0] if recs else {}
        ai_ev = first_rec.get("ai_evaluation") or {}
        det_preserved = (
            bool(recs)
            and ai_ev.get("score") is not None
            and ai_ev.get("deterministic_match_score") == first_rec.get("match_score")
            and ai_ev.get("eligibility_status") in {"unknown", "confirmed"}
        )
        # Verify saved-job history preservation
        saved_ok = False
        if recs:
            jid = first_rec["job_id"]
            sv = httpx.post(f"{BACKEND_URL}/api/v1/saved-jobs/{jid}", headers=user_headers, json={}, timeout=20)
            sv_list = httpx.get(f"{BACKEND_URL}/api/v1/saved-jobs", headers=user_headers, timeout=20)
            saved_items = sv_list.json() if isinstance(sv_list.json(), list) else (sv_list.json().get("items") or sv_list.json().get("jobs") or [])
            saved_ok = sv.status_code in {200, 201} and any(str(x.get("job_id")) == str(jid) for x in saved_items)

        jm_passed = (
            (jm_body.get("agent") or {}).get("mode") == "ai_assisted"
            and (jm_body.get("agent") or {}).get("provider") == "groq"
            and det_preserved
            and saved_ok
        )
        results["job_matching_canary"] = {
            "passed": jm_passed,
            "agent": jm_body.get("agent"),
            "recommendation_count": len(recs),
            "deterministic_preserved": det_preserved,
            "saved_job_preserved": saved_ok,
            "sample": first_rec,
        }

        # ------------------------------------------------------------------
        # 2. Groq Orpheus TTS Canary
        # ------------------------------------------------------------------
        tts_ref_text = "Tell me about designing idempotent REST APIs with Redis and PostgreSQL."
        tts_r = httpx.post(
            f"{BACKEND_URL}/api/v1/interviews/tts",
            headers=user_headers,
            json={"text": tts_ref_text, "kind": "question"},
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
        results["tts_canary"] = {
            "passed": tts_passed,
            "status_code": tts_r.status_code,
            "provider": tts_provider,
            "bytes": len(wav_bytes),
            "valid_wav_header": is_wav,
            "char_count": len(tts_ref_text),
            "error": tts_err,
        }
        out_dir = REPO_ROOT / "audit-output/groq-stage-4-final-closure"
        out_dir.mkdir(parents=True, exist_ok=True)
        if is_wav:
            (out_dir / "canary-tts-sample.wav").write_bytes(wav_bytes)

        # ------------------------------------------------------------------
        # 3. Groq Whisper STT Canary (INDEPENDENT offline WAV fixture)
        # ------------------------------------------------------------------
        stt_fixture = REPO_ROOT / "backend/tests/fixtures/audio/synthetic_stt_sample.wav"
        stt_ref_text = "I designed idempotent REST APIs using Redis and PostgreSQL."
        stt_wav_bytes = stt_fixture.read_bytes()
        stt_r = httpx.post(
            f"{BACKEND_URL}/api/v1/interviews/transcribe",
            headers=user_headers,
            files={"audio": ("synthetic_stt_sample.wav", stt_wav_bytes, "audio/wav")},
            timeout=45,
        )
        stt_body = stt_r.json() if stt_r.status_code == 200 else {"error": stt_r.text[:200]}
        transcript = str(stt_body.get("transcript") or "")
        wer = _word_error_rate(stt_ref_text, transcript)
        overlap = _word_overlap_ratio(stt_ref_text, transcript)
        tech_terms = ["idempotent", "rest", "apis", "redis", "postgresql"]
        hyp_lower = transcript.casefold()
        preserved_terms = [t for t in tech_terms if t in hyp_lower]
        missing_terms = [t for t in tech_terms if t not in hyp_lower]
        stt_passed = stt_r.status_code == 200 and bool(transcript) and wer <= 0.35 and len(preserved_terms) >= 4
        results["stt_canary"] = {
            "passed": stt_passed,
            "status_code": stt_r.status_code,
            "fixture": str(stt_fixture.relative_to(REPO_ROOT)),
            "fixture_bytes": len(stt_wav_bytes),
            "reference_text": stt_ref_text,
            "transcript": transcript,
            "wer": wer,
            "word_overlap_ratio": overlap,
            "preserved_technical_terms": preserved_terms,
            "missing_technical_terms": missing_terms,
            "provider_response": stt_body,
        }

        # ------------------------------------------------------------------
        # 4. Optional YouTube Canary (only if fresh key supplied)
        # ------------------------------------------------------------------
        if fresh_yt_key:
            jd_id = str(uuid.uuid4())
            ats_id = str(uuid.uuid4())
            httpx.post(
                f"{SUPABASE_URL}/rest/v1/job_descriptions",
                headers={**sb_h, "Prefer": "return=minimal"},
                json={"id": jd_id, "user_id": uid, "title": "Platform Eng", "raw_text": "Docker", "extraction_status": "confirmed", "candidate_confirmed_at": now_iso},
                timeout=20,
            ).raise_for_status()
            httpx.post(
                f"{SUPABASE_URL}/rest/v1/ats_analyses",
                headers={**sb_h, "Prefer": "return=minimal"},
                json={"id": ats_id, "user_id": uid, "resume_version_id": ver_id, "job_description_id": jd_id, "overall_score": 60, "status": "pending"},
                timeout=20,
            ).raise_for_status()
            httpx.post(
                f"{SUPABASE_URL}/rest/v1/ats_evidence",
                headers={**sb_h, "Prefer": "return=minimal"},
                json=[{"id": str(uuid.uuid4()), "analysis_id": ats_id, "user_id": uid, "requirement_text": "Kubernetes", "requirement_type": "required", "match_status": "not_found"}],
                timeout=20,
            ).raise_for_status()
            httpx.patch(
                f"{SUPABASE_URL}/rest/v1/ats_analyses?id=eq.{ats_id}",
                headers={**sb_h, "Prefer": "return=minimal"},
                json={"status": "completed"},
                timeout=20,
            ).raise_for_status()
            time.sleep(65)
            lp_r = httpx.post(
                f"{BACKEND_URL}/api/v1/learning-paths/generate",
                headers=user_headers,
                json={"source_analysis_id": ats_id},
                timeout=60,
            )
            lp_r.raise_for_status()
            lp_body = lp_r.json()
            yt_steps = ((lp_body.get("crew") or {}).get("payload") or {}).get("youtube_api_video_steps", 0)
            yt_passed = yt_steps >= 1
            results["youtube_canary"] = {"passed": yt_passed, "youtube_api_video_steps": yt_steps, "items": lp_body.get("items")}

        results["server_canary_budget"] = _read_storage_json(sb_h, f"_system/ai_canary_budget_{epoch}.json")

        final_env = dict(canary_env)
        final_env["AI_CANARY_BUDGET_ENABLED"] = "false"
        final_env["AI_CANARY_EPOCH"] = ""
        final_env["AI_JOB_MATCHING_ENABLED"] = "true" if jm_passed else "false"
        final_env["AI_VOICE_TTS_ENABLED"] = "true" if tts_passed else "false"
        final_env["AI_VOICE_STT_ENABLED"] = "true" if stt_passed else "false"
        if not yt_passed:
            final_env["YOUTUBE_API_KEY"] = ""
        results["final_flags"] = {
            "AI_JOB_MATCHING_ENABLED": final_env["AI_JOB_MATCHING_ENABLED"],
            "AI_VOICE_TTS_ENABLED": final_env["AI_VOICE_TTS_ENABLED"],
            "AI_VOICE_STT_ENABLED": final_env["AI_VOICE_STT_ENABLED"],
            "YOUTUBE_ACTIVE": bool(yt_passed),
        }
        _put_render_env(r_h, final_env)
        results["final_deploy_id"] = _restart_render_and_wait(r_h)

    finally:
        if yt_file.is_file():
            yt_file.unlink(missing_ok=True)
        if results.get("final_deploy_id") is None:
            rb = dict(env_map)
            rb["AI_CANARY_BUDGET_ENABLED"] = "false"
            rb["AI_CANARY_EPOCH"] = ""
            rb["AI_JOB_MATCHING_ENABLED"] = "false"
            rb["AI_VOICE_TTS_ENABLED"] = "false"
            rb["AI_VOICE_STT_ENABLED"] = "false"
            rb["YOUTUBE_API_KEY"] = ""
            _put_render_env(r_h, rb)
            results["final_deploy_id"] = _restart_render_and_wait(r_h)

        # Seed representative interview_sessions & ats_analyses/learning_paths if not already seeded
        try:
            if not fresh_yt_key:
                jd_id = str(uuid.uuid4())
                ats_id = str(uuid.uuid4())
                httpx.post(
                    f"{SUPABASE_URL}/rest/v1/job_descriptions",
                    headers={**sb_h, "Prefer": "return=minimal"},
                    json={"id": jd_id, "user_id": uid, "title": "Platform Eng", "raw_text": "Docker", "extraction_status": "confirmed", "candidate_confirmed_at": now_iso},
                    timeout=20,
                ).raise_for_status()
                httpx.post(
                    f"{SUPABASE_URL}/rest/v1/ats_analyses",
                    headers={**sb_h, "Prefer": "return=minimal"},
                    json={"id": ats_id, "user_id": uid, "resume_version_id": ver_id, "job_description_id": jd_id, "overall_score": 60, "status": "completed"},
                    timeout=20,
                ).raise_for_status()
                httpx.post(
                    f"{SUPABASE_URL}/rest/v1/ats_evidence",
                    headers={**sb_h, "Prefer": "return=minimal"},
                    json=[{"id": str(uuid.uuid4()), "analysis_id": ats_id, "user_id": uid, "requirement_text": "Kubernetes", "requirement_type": "required", "match_status": "not_found"}],
                    timeout=20,
                ).raise_for_status()
                httpx.post(
                    f"{SUPABASE_URL}/rest/v1/learning_paths",
                    headers={**sb_h, "Prefer": "return=minimal"},
                    json={"id": str(uuid.uuid4()), "user_id": uid, "title": "Stage4 Synthetic LP", "target_skill": "Kubernetes", "source_analysis_id": ats_id},
                    timeout=20,
                ).raise_for_status()
            httpx.post(
                f"{SUPABASE_URL}/rest/v1/interview_sessions",
                headers={**sb_h, "Prefer": "return=minimal"},
                json={"id": str(uuid.uuid4()), "user_id": uid, "mode": "technical", "target_role": "Backend Engineer", "status": "completed"},
                timeout=20,
            ).raise_for_status()
        except Exception as seed_exc:
            results["seed_cleanup_warning"] = str(seed_exc)

        del_r = httpx.request(
            "DELETE",
            f"{BACKEND_URL}/api/v1/account",
            headers=user_headers,
            json={"confirmation": "DELETE MY ACCOUNT", "email": canary_email},
            timeout=30,
        )
        auth_after = httpx.get(f"{SUPABASE_URL}/auth/v1/admin/users/{uid}", headers=sb_h, timeout=20).status_code
        session_after = httpx.get(f"{BACKEND_URL}/api/v1/auth/me", headers=user_headers, timeout=20).status_code
        storage_after_r = httpx.post(
            f"{SUPABASE_URL}/storage/v1/object/list/career-copilot-files",
            headers=sb_h,
            json={"prefix": f"{uid}/", "limit": 100},
            timeout=20,
        )
        storage_after_count = len(storage_after_r.json()) if storage_after_r.status_code == 200 and isinstance(storage_after_r.json(), list) else -1
        rem = {
            tbl: len(httpx.get(f"{SUPABASE_URL}/rest/v1/{tbl}?{col}=eq.{uid}&select=id", headers=sb_h).json())
            for tbl, col in (
                ("users", "id"),
                ("profiles", "id"),
                ("resumes", "user_id"),
                ("resume_versions", "user_id"),
                ("job_descriptions", "user_id"),
                ("ats_analyses", "user_id"),
                ("ats_evidence", "user_id"),
                ("interview_sessions", "user_id"),
                ("learning_paths", "user_id"),
                ("job_recommendations", "user_id"),
                ("saved_jobs", "user_id"),
            )
        }
        results["cleanup"] = {
            "delete_account_status": del_r.status_code,
            "delete_account_body": del_r.text[:200] if del_r.status_code != 204 else None,
            "auth_user_after_status": auth_after,
            "session_after_status": session_after,
            "storage_objects_after": storage_after_count,
            "remaining_rows": rem,
        }
        out_dir = REPO_ROOT / "audit-output/groq-stage-4-final-closure"
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "stage4-canary-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "run_id": run_id,
                "jm_passed": jm_passed,
                "tts_passed": tts_passed,
                "stt_passed": stt_passed,
                "yt_passed": yt_passed,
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
