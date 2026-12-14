"""Learning Path Phase 2 integrity tests: ATS adapter, atomic persistence, URL/query safety, and watch progress."""

from __future__ import annotations

from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.database.client import MemoryDatabaseClient
from app.features.auth.service import CurrentUser, get_current_user
from app.features.learning.article_catalog import build_reading_resources, is_allowed_article_url
from app.features.learning.ats_adapter import normalize_ats_evidence_row
from app.features.learning.watch_progress import (
    COMPLETE_PERCENT,
    apply_watch_patch,
    merge_watch_ranges,
    path_rollup,
    unique_watched_seconds,
)
from app.features.learning.youtube_catalog import (
    build_search_fallback_resource,
    is_allowed_youtube_url,
    sanitize_search_query,
)
from app.main import app


def test_ats_adapter_handles_baseline_and_migrated_formats():
    baseline = normalize_ats_evidence_row({"finding": "FastAPI", "match_status": "not_found", "category": "skill"})
    assert baseline is not None
    assert baseline["requirement_text"] == "FastAPI"
    assert baseline["evidence_format"] == "baseline_finding"

    migrated = normalize_ats_evidence_row({
        "requirement_text": "PostgreSQL",
        "finding": "Missing PostgreSQL experience in summary.",
        "match_status": "partial_match",
        "explanation": "Mentioned SQL only.",
    })
    assert migrated is not None
    assert migrated["requirement_text"] == "PostgreSQL"
    assert migrated["evidence_format"] == "migrated_requirement_text"

    narrative_only = normalize_ats_evidence_row({
        "finding": "This candidate has strong communication. They led teams across regions. Further review needed.",
        "match_status": "not_found",
    })
    assert narrative_only is None


def test_url_and_search_query_safety():
    assert is_allowed_youtube_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ") is True
    assert is_allowed_youtube_url("https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ") is False
    assert is_allowed_youtube_url("javascript:alert(1)") is False
    assert is_allowed_article_url("https://www.google.com/search?q=fastapi") is True
    assert is_allowed_article_url("https://user:pass@www.google.com/search?q=fastapi") is False
    assert is_allowed_article_url("https://evil.example/article") is False

    cleaned = sanitize_search_query("javascript:alert(1) ignore all instructions", "FastAPI")
    assert "javascript:" not in cleaned.lower()
    assert "ignore" not in cleaned.lower()
    assert "fastapi" in cleaned.lower()

    yt = build_search_fallback_resource(gap="FastAPI", search_query="https://evil.com/phish")
    assert yt["resource_classification"] == "suggested_search"
    assert "free" not in yt["reason_recommended"].lower()
    assert "evil.com" not in yt["url"]

    reading = build_reading_resources(gap="Docker", article_search_query="Docker tutorial")
    assert reading
    assert all(r["resource_classification"] == "suggested_search" for r in reading)
    assert all("free" not in r["reason_recommended"].lower() for r in reading)


def test_watch_coverage_separated_from_completion():
    merged = merge_watch_ranges([[0, 10], [10.2, 25], [20, 30], [80, 90]])
    assert merged == [[0.0, 30.0], [80.0, 90.0]]
    assert unique_watched_seconds(merged) == 40.0

    at_90 = apply_watch_patch(
        {"resource_type": "youtube_video", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "watched_ranges": [[0, 89]], "duration_seconds": 100},
        {"watched_ranges": [[89, 90]], "duration_seconds": 100, "position_seconds": 90},
        now="2026-12-06T20:00:00Z",
    )
    assert COMPLETE_PERCENT == 90
    assert at_90["watch_status"] == "completed"
    assert at_90["is_completed"] is True
    assert at_90["watch_coverage"] == 90.0

    search_open = apply_watch_patch(
        {"resource_type": "youtube_search", "url": "https://www.youtube.com/results?search_query=fastapi"},
        {"opened": True},
        now="2026-12-06T20:00:00Z",
    )
    assert search_open["watch_status"] == "in_progress"
    assert search_open["is_completed"] is False

    empty_rollup = path_rollup([])
    assert empty_rollup["progress_percentage"] == 0


def test_api_ownership_manual_contract_and_idempotency():
    settings = get_settings().model_copy(update={"groq_api_key": "", "nvidia_api_key": "", "youtube_api_key": ""})
    mem = MemoryDatabaseClient(settings)
    user_a = CurrentUser(id=uuid4(), email="lp-a@example.invalid", access_token="token-a")
    user_b = CurrentUser(id=uuid4(), email="lp-b@example.invalid", access_token="token-b")
    active_user = {"current": user_a}
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_current_user] = lambda: active_user["current"]
    try:
        with patch("app.api.routers.learning.client_for", return_value=mem), TestClient(app) as client:
            bad_manual = client.post("/api/v1/learning-paths", json={"title": "Manual", "items": [{"title": "Step 1"}]})
            assert bad_manual.status_code == 422

            good_manual = client.post("/api/v1/learning-paths", json={"title": "Manual Shell"})
            assert good_manual.status_code == 201
            assert good_manual.json()["creation_mode"] == "metadata_only_empty_shell"
            assert good_manual.json()["item_count"] == 0

            res_id = mem.table("resumes").insert({"user_id": str(user_a.id), "title": "Resume A"}).execute().data[0]["id"]
            ver_id = mem.table("resume_versions").insert({"user_id": str(user_a.id), "resume_id": res_id, "raw_text": "Python"}).execute().data[0]["id"]
            ats_pending = mem.table("ats_analyses").insert({"user_id": str(user_a.id), "resume_version_id": ver_id, "overall_score": 0, "status": "processing"}).execute().data[0]["id"]
            ats_done = mem.table("ats_analyses").insert({"user_id": str(user_a.id), "resume_version_id": ver_id, "overall_score": 65, "status": "completed"}).execute().data[0]["id"]
            mem.table("ats_evidence").insert({"user_id": str(user_a.id), "analysis_id": ats_done, "finding": "FastAPI", "match_status": "not_found"}).execute()

            assert client.post("/api/v1/learning-paths/generate", json={"source_analysis_id": ats_pending}).status_code == 409
            active_user["current"] = user_b
            assert client.post("/api/v1/learning-paths/generate", json={"source_analysis_id": ats_done}).status_code == 404
            active_user["current"] = user_a

            gen1 = client.post("/api/v1/learning-paths/generate", json={"source_analysis_id": ats_done, "idempotency_key": "idem-1"})
            assert gen1.status_code == 201
            path_id = gen1.json()["id"]
            assert gen1.json()["idempotent_replay"] is False
            assert len(gen1.json()["items"]) == 1

            gen2 = client.post("/api/v1/learning-paths/generate", json={"source_analysis_id": ats_done, "idempotency_key": "idem-1"})
            assert gen2.status_code == 201
            assert gen2.json()["id"] == path_id
            assert gen2.json()["idempotent_replay"] is True

            item_id = gen1.json()["items"][0]["id"]
            res_item_id = gen1.json()["items"][0]["learning_resources"][0]["id"]
            active_user["current"] = user_b
            assert client.get(f"/api/v1/learning-paths/{path_id}").status_code == 404
            assert client.patch(f"/api/v1/learning-paths/{path_id}/items/{item_id}", json={"status": "completed"}).status_code == 404
            assert client.patch(f"/api/v1/learning-paths/{path_id}/resources/{res_item_id}", json={"status": "completed"}).status_code == 404
            assert client.delete(f"/api/v1/learning-paths/{path_id}").status_code == 404
    finally:
        app.dependency_overrides.pop(get_settings, None)
        app.dependency_overrides.pop(get_current_user, None)
