from datetime import UTC, datetime, timedelta
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import jwt
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routers import interviews
from app.api.routers.bootstrap import _align_interview_score_link, _interview_progress
from app.api.schemas import InterviewCreate
from app.core.config import get_settings
from app.core.errors import ApiError, api_error_handler
from app.database.client import MemoryDatabaseClient
from app.features.auth import service as auth
from app.features.interview import transcribe, tts
from app.features.interview.agent.evaluator import evaluate_answer_offline
from app.features.interview.commit import commit_live_interview


def test_legacy_scorer_reference():
    path = Path(__file__).with_name("fixtures") / "interview-legacy-answers.json"
    fixture = json.loads(path.read_text(encoding="utf-8"))
    scores = [
        evaluate_answer_offline(text, fixture["question"], duration_seconds=fixture["duration_seconds"])["score"]
        for _, text in fixture["cases"]
    ]
    assert scores == [
        75, 28, 44, 74, 40, 28, 28, 35, 63, 63, 75, 48,
    ]


def test_commit_supports_unicode_and_unanswered_without_a_performance_score():
    captured = []
    client = SimpleNamespace(rpc=lambda name, args: captured.append((name, args)) or {"session": {"id": str(uuid4())}})
    args = dict(
        operation_id=uuid4(),
        session_fields={"mode": "technical", "question_count": 2, "camera_enabled": True},
        questions_in=[
            {"question_key": "one", "position": 1, "question": "How did you trace the request?"},
            {"question_key": "two", "position": 2, "question": "What did you measure?"},
        ],
        responses_in=[{"question_key": "one", "position": 1, "typed_response": "\u65e5\u672c\u8a9e caf\u00e9.", "gaze_metrics": {"eye_contact_score": 1}}],
        now="2026-12-06T00:00:00Z",
    )
    user = SimpleNamespace(id=uuid4())
    commit_live_interview(client, user, **args)
    args["responses_in"][0]["gaze_metrics"]["eye_contact_score"] = 99
    commit_live_interview(client, user, **args)
    name, data = captured[0]
    assert name == "commit_interview_evidence"
    assert data["p_fingerprint"] == captured[1][1]["p_fingerprint"]
    assert "camera_enabled" not in data["p_session"]
    assert "gaze_metrics" not in data["p_answers"][0]
    assert "overall_score" not in data["p_report"]
    assert data["p_report"]["assessment_status"] == "unavailable"
    review_a, review_b = data["p_report"]["question_reviews"]
    assert review_a["word_count"] == 2
    assert review_a["question_id"] == data["p_answers"][0]["question_id"]
    assert review_b["word_count"] is None and review_b["answer_status"] == "not_answered"
    args["responses_in"][0]["typed_response"] = "   "
    with pytest.raises(ApiError, match="Enter an answer"):
        commit_live_interview(client, user, **args)
    assert len(captured) == 2


def test_dashboard_excludes_unassessed_reports_and_preserves_legacy_zero():
    database = MemoryDatabaseClient(SimpleNamespace(app_env="test"))
    owner_id = str(uuid4())
    database.set_table("interview_sessions", [
        {"id": "old", "user_id": owner_id, "status": "completed"},
        {"id": "new", "user_id": owner_id, "status": "completed"},
    ])
    database.set_table("interview_reports", [
        {"id": "a", "session_id": "old", "user_id": owner_id, "overall_score": 0, "report": {}},
        {"id": "b", "session_id": "new", "user_id": owner_id, "overall_score": None, "report": {"assessment_status": "unavailable"}},
    ])
    metrics = _interview_progress(database, SimpleNamespace(id=owner_id))
    assert metrics["sessions_completed"] == 2
    assert metrics["sessions_with_scores"] == 1
    assert metrics["latest_overall"] == 0
    assert [row["session_id"] for row in metrics["history"]] == ["old"]
    actions = {"last_interview": {"id": "new"}}
    assert _align_interview_score_link(actions, metrics)["last_interview"]["id"] == "old"
    assert _align_interview_score_link(actions, {"latest_overall": None}) == actions


@pytest.fixture
def provider_api(monkeypatch):
    settings = SimpleNamespace(
        app_env="test", auth_secret="synthetic-local-interview-fixture-only", interviewer_tts_configured=True,
        groq_configured=True, groq_tts_configured=True, nvidia_tts_configured=False,
        groq_api_key="synthetic-fixture", groq_base_url="http://127.0.0.1:9",
        fish_audio_configured=False, groq_tts_model="synthetic-model", groq_tts_voice="synthetic-voice",
    )
    db = MemoryDatabaseClient(settings)
    owner = uuid4()
    db.set_table("users", [{"id": str(owner), "email": "synthetic@example.test", "token_version": 0}])
    monkeypatch.setattr(auth, "database_client", lambda _: db)
    app = FastAPI()
    app.include_router(interviews.router)
    app.add_exception_handler(ApiError, api_error_handler)
    app.dependency_overrides[get_settings] = lambda: settings
    calls = []
    def fake_tts(*_):
        calls.append("tts")
        raise RuntimeError("private provider diagnostic")
    def fake_stt(*_, **__):
        calls.append("stt")
        return "synthetic transcript"
    monkeypatch.setattr(tts, "synthesize_speech", fake_tts)
    monkeypatch.setattr(transcribe, "transcribe_audio", fake_stt)
    now = datetime.now(UTC)
    expired = jwt.encode({
        "sub": str(owner), "iat": now - timedelta(hours=1), "exp": now - timedelta(minutes=10),
    }, settings.auth_secret, algorithm="HS256")
    return TestClient(app), calls, auth.create_access_token(owner, "synthetic@example.test", settings), expired


def test_provider_routes_reject_missing_invalid_and_expired_sessions(provider_api):
    client, calls, _, expired = provider_api
    for headers in ({}, {"Authorization": "Bearer invalid"}, {"Authorization": "Bearer " + expired}):
        assert client.get("/interviews/tts/status", headers=headers).status_code == 401
        assert client.post("/interviews/tts", json={"text": "Synthetic"}, headers=headers).status_code == 401
        assert client.post("/interviews/transcribe", files={"audio": ("test.webm", b"x" * 64, "audio/webm")}, headers=headers).status_code == 401
    assert calls == []


def test_provider_responses_and_errors_use_fixtures(provider_api):
    client, calls, token, _ = provider_api
    headers = {"Authorization": "Bearer " + token}
    assert client.get("/interviews/tts/status", headers=headers).json()["configured"] is True
    assert client.post("/interviews/tts", json={"text": " "}, headers=headers).status_code == 400
    response = client.post("/interviews/tts", json={"text": "Synthetic"}, headers=headers)
    assert response.status_code == 503 and "private provider diagnostic" not in response.text
    assert client.post("/interviews/transcribe", files={"audio": ("test.txt", b"x" * 64, "text/plain")}, headers=headers).status_code == 415
    response = client.post("/interviews/transcribe", files={"audio": ("test.webm", b"x" * 64, "audio/webm")}, headers=headers)
    assert response.status_code == 200 and response.json()["transcript"] == "synthetic transcript"
    assert calls == ["tts", "stt"]
    assert not InterviewCreate(mode="mixed").camera_enabled
    assert not InterviewCreate(mode="mixed").microphone_enabled
