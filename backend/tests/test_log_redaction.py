"""Regression tests verifying sensitive values are redacted from logs."""
import logging

from fastapi.testclient import TestClient

from app.core.logging import SensitiveLogFilter, redact_sensitive_text
from app.main import app


def test_redact_sensitive_text_masks_all_secret_classes():
    raw = (
        "GET /api/v1/files/candidate-documents/u1/resumes/r1/file?token=signed-secret-123&download=1 "
        "Authorization: Bearer header.payload.sig "
        "https://app.example.com/auth/callback?token_hash=hash999&access_token=sess888&type=recovery "
        "postgresql://postgres:SuperSecretPass@db.example.supabase.co:5432/postgres "
        "sb_secret_abc123XYZ nvapi-fakekey123 gsk_fakekey456 AIzaSyFakeKey789 sk-fish-fake000"
    )
    redacted = redact_sensitive_text(raw)
    for leaked in (
        "signed-secret-123",
        "header.payload.sig",
        "hash999",
        "sess888",
        "SuperSecretPass",
        "sb_secret_abc123XYZ",
        "nvapi-fakekey123",
        "gsk_fakekey456",
        "AIzaSyFakeKey789",
        "sk-fish-fake000",
    ):
        assert leaked not in redacted
    assert "download=1" in redacted
    assert "[REDACTED]" in redacted


def test_sensitive_log_filter_redacts_httpx_records(caplog):
    lg = logging.getLogger("httpx.test_redaction")
    lg.addFilter(SensitiveLogFilter())
    with caplog.at_level(logging.INFO, logger="httpx.test_redaction"):
        lg.info("HTTP Request: GET https://api.example.com/api/v1/files/avatar?token=avatar-tok-999 \"HTTP/1.1 200 OK\"")
    assert "avatar-tok-999" not in caplog.text
    assert "token=[REDACTED]" in caplog.text
    assert "HTTP/1.1 200 OK" in caplog.text


def test_api_middleware_preserves_route_status_and_redacts_query_token(capsys):
    client = TestClient(app)
    resp = client.get(
        "/api/v1/files/candidate-documents/nonexistent?token=signed-doc-secret-456",
        headers={"X-Request-ID": "req-redact-1234"},
    )
    assert resp.status_code in (401, 403, 404)
    captured = capsys.readouterr()
    assert "signed-doc-secret-456" not in captured.out
    assert "token=[REDACTED]" in captured.out
    assert "id=req-reda" in captured.out
