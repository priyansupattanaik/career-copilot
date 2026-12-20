"""Phase 4.1: production startup enforcement and safe readiness.

These tests start the real FastAPI application through its lifespan. They do not
call the configuration helper directly, because the defect under test was that
the helper never ran during startup.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app


def _base() -> Settings:
    return get_settings()


def _production(**overrides) -> Settings:
    values = {
        "app_env": "production",
        "auth_secret": "x" * 48,
        "supabase_url": "https://example.supabase.co",
        "supabase_service_role_key": "service-role-value",
        "supabase_secret_key": "",
        "supabase_jwks_url": "",
        "public_api_base_url": "https://api.example.com",
        "frontend_origins": ["https://careercopilotai.vercel.app"],
        "supabase_storage_bucket": "career-copilot-files",
        "document_bucket": "candidate-documents",
        "avatar_bucket": "candidate-avatars",
        "ats_confirmed_sources_enabled": False,
        "interview_personalization_enabled": False,
        "interview_assessment_enabled": False,
    }
    values.update(overrides)
    return _base().model_copy(update=values)


@pytest.fixture()
def started(monkeypatch):
    """Swap both lifespan settings and FastAPI dependency settings cleanly."""
    import app.main as main

    original_override = app.dependency_overrides.get(get_settings)

    def _start(settings: Settings):
        monkeypatch.setattr(main, "settings", settings)
        app.dependency_overrides[get_settings] = lambda: settings
        return TestClient(app)

    yield _start

    if original_override is None:
        app.dependency_overrides.pop(get_settings, None)
    else:
        app.dependency_overrides[get_settings] = original_override


def test_development_configuration_still_starts(started):
    client = started(_base().model_copy(update={"app_env": "development"}))
    with client:
        assert client.get("/api/v1/health/live").status_code == 200


def test_valid_production_configuration_starts(started):
    client = started(_production())
    with client:
        response = client.get("/api/v1/health/live")
        assert response.status_code == 200
        assert "example.supabase.co" not in response.text


def test_weak_auth_secret_prevents_production_startup(started):
    client = started(_production(auth_secret="short"))
    with pytest.raises(RuntimeError, match="AUTH_SECRET"):
        with client:
            pass


def test_missing_auth_secret_prevents_production_startup(started):
    client = started(_production(auth_secret=""))
    with pytest.raises(RuntimeError, match="AUTH_SECRET"):
        with client:
            pass


def test_missing_supabase_identity_prevents_production_startup(started):
    client = started(_production(supabase_url="", supabase_service_role_key=""))
    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        with client:
            pass


def test_invalid_supabase_url_prevents_production_startup(started):
    client = started(_production(supabase_url="http://insecure.supabase.co"))
    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        with client:
            pass


def test_missing_storage_configuration_prevents_production_startup(started):
    client = started(_production(document_bucket="", avatar_bucket=""))
    with pytest.raises(RuntimeError, match="Storage bucket"):
        with client:
            pass


def test_invalid_storage_bucket_prevents_production_startup(started):
    client = started(_production(supabase_storage_bucket="bad bucket/name"))
    with pytest.raises(RuntimeError, match="Storage bucket"):
        with client:
            pass


def test_http_origin_is_rejected_in_production(started):
    client = started(_production(frontend_origins=["http://localhost:3000"]))
    with pytest.raises(RuntimeError, match="https"):
        with client:
            pass


def test_invalid_trusted_origin_is_rejected_in_production(started):
    client = started(_production(frontend_origins=["*"]))
    with pytest.raises(RuntimeError, match="FRONTEND_ORIGINS"):
        with client:
            pass


def test_invalid_public_api_url_is_rejected_in_production(started):
    client = started(_production(public_api_base_url="http://api.example.com"))
    with pytest.raises(RuntimeError, match="PUBLIC_API_BASE_URL"):
        with client:
            pass


def test_blank_public_api_url_is_rejected_in_production(started):
    client = started(_production(public_api_base_url=""))
    with pytest.raises(RuntimeError, match="PUBLIC_API_BASE_URL"):
        with client:
            pass


def test_deployment_templates_include_every_required_setting_and_safe_defaults():
    import re
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    render_text = (root / "deployment" / "render.yaml").read_text(encoding="utf-8")
    env_text = (root / "deployment" / "backend.production.env.example").read_text(encoding="utf-8")

    render_keys = set(re.findall(r"^\s*-\s*key:\s*([A-Z0-9_]+)", render_text, flags=re.M))
    env_map: dict[str, str] = {}
    for line in env_text.splitlines():
        s = line.strip()
        if s and not s.startswith("#") and "=" in s:
            k, v = s.split("=", 1)
            env_map[k.strip()] = v.strip()

    required_fields = {
        name.upper()
        for name, field in Settings.model_fields.items()
        if field.is_required()
    }
    assert required_fields <= render_keys
    assert required_fields <= set(env_map)
    for prod_only in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_STORAGE_BUCKET"):
        assert prod_only in render_keys
        assert prod_only in env_map

    # Reconciled evaluated models and isolated staging defaults
    assert env_map["LLM_PROVIDER"] == "nvidia"
    assert env_map["NVIDIA_MODEL"] == "nvidia/nemotron-3.5-lightning-30b-a3b"
    assert env_map["NVIDIA_PROMPT_VERSION"] == "resume-improvement-v1"
    assert env_map["GROQ_MODEL"] == "openai/gpt-oss-120b"
    assert env_map["FREEHIRE_ENABLED"] == "false"
    assert env_map["NVIDIA_API_KEY"] == ""
    assert env_map["GROQ_API_KEY"] == ""
    assert env_map["ATS_CONFIRMED_SOURCES_ENABLED"] == "false"
    assert env_map["INTERVIEW_PERSONALIZATION_ENABLED"] == "false"
    assert env_map["INTERVIEW_ASSESSMENT_ENABLED"] == "false"
    assert env_map["STRICT_CORS_ORIGINS"] == "true"
    assert "*" not in env_map["FORWARDED_ALLOW_IPS"]
    assert "FORWARDED_ALLOW_IPS" in render_keys


def test_strict_cors_origins_isolates_staging_from_production_origins():
    staging = _production(
        frontend_origins=["https://staging-app.example.com"],
        strict_cors_origins=True,
    )
    assert staging.cors_allow_origins == ["https://staging-app.example.com"]
    assert staging.cors_allow_origin_regex is None


def test_proxy_headers_ignores_spoofed_client_forwarded_for():
    from uvicorn.middleware.proxy_headers import _TrustedHosts

    trusted = _TrustedHosts("127.0.0.1,10.0.0.0/8,100.64.0.0/10,172.16.0.0/12,192.168.0.0/16")
    # Spoofed client header prepended before Render ingress hop (100.64.x.x)
    if hasattr(trusted, "get_trusted_client_host"):
        assert trusted.get_trusted_client_host("1.2.3.4, 198.51.100.24, 100.64.5.1") == "198.51.100.24"
    else:
        assert trusted.get_trusted_client_address("1.2.3.4, 198.51.100.24, 100.64.5.1") == ("198.51.100.24", 0)
    assert "198.51.100.24" not in trusted


def test_optional_ai_credentials_may_be_absent(started):
    client = started(_production(groq_api_key="", nvidia_api_key="", fish_audio_api_key=""))
    with client:
        assert client.get("/api/v1/health/live").status_code == 200


def test_production_demo_authentication_stays_disabled(started):
    """No demo bypass may exist while the production process runs."""
    import app.main as main

    client = started(_production())
    with client:
        assert not hasattr(main, "demo_auth_enabled")
        assert client.get("/api/v1/profile").status_code in (401, 403)


def test_readiness_reports_database_state_without_infrastructure_detail(started, monkeypatch):
    from app.api.routers import health as health_router

    client = started(
        _base().model_copy(
            update={
                "supabase_url": "https://example.supabase.co",
                "supabase_service_role_key": "service-role-test",
            }
        )
    )
    with client:
        monkeypatch.setattr(
            health_router,
            "database_probe",
            lambda settings, timeout_seconds=3.0: {"status": "reachable", "database_status": "ok"},
        )
        ready = client.get("/api/v1/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready", "live": True, "database": "ready"}
        assert "supabase" not in ready.text.lower()

        monkeypatch.setattr(
            health_router,
            "database_probe",
            lambda settings, timeout_seconds=3.0: {
                "status": "unreachable",
                "database_error": "connection refused at 10.0.0.5",
            },
        )
        not_ready = client.get("/api/v1/health/ready")
        assert not_ready.status_code == 503
        assert not_ready.json() == {"status": "not_ready", "live": True, "database": "unavailable"}
        assert "10.0.0.5" not in not_ready.text
        # Liveness stays independent of the database.
        assert client.get("/api/v1/health/live").status_code == 200
        # The unversioned probe answers the same way.
        assert client.get("/health/ready").status_code == 503


def test_readiness_fails_closed_when_database_is_not_configured(started):
    client = started(
        _base().model_copy(
            update={"supabase_url": "", "supabase_secret_key": "", "supabase_service_role_key": ""}
        )
    )
    with client:
        response = client.get("/api/v1/health/ready")
        assert response.status_code == 503
        assert response.json()["database"] == "not_configured"
