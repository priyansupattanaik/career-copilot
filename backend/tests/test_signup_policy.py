from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.api.routers import auth
from app.core.errors import ApiError
from app.database.client import MemoryDatabaseClient


@pytest.fixture
def registration(monkeypatch):
    settings = SimpleNamespace(app_env="test", auth_secret="test-only-key-" * 4,
                               resolved_supabase_url="", supabase_server_key="")
    database = MemoryDatabaseClient(settings)
    identity = {"id": str(uuid4()), "email": "fixture@example.invalid", "email_confirmed_at": "2026-01-01"}
    monkeypatch.setattr(auth, "database_client", lambda _: database)
    monkeypatch.setattr(auth, "_supabase_user", lambda token, _: identity if token == "signup" else {})
    payload = {"email": identity["email"], "password": "fixture-password", "username": "fixture_test",
               "access_token": "signup", "supabase_uid": str(uuid4())}
    return settings, database, identity, payload


def test_signup_provisions_and_returns_session(registration):
    settings, database, identity, payload = registration
    response = auth.auth_sign_up(payload, settings)
    assert response["email_confirmation_required"] is False
    assert response["access_token"]
    assert database.table("users").select("*").execute().data[0]["supabase_uid"] == identity["id"]
    for table in ("profiles", "notification_preferences", "privacy_preferences", "candidate_preferences"):
        assert len(database.table(table).select("*").execute().data) == 1
    with pytest.raises(ApiError) as duplicate:
        auth.auth_sign_up(payload, settings)
    assert duplicate.value.status_code == 409
    with pytest.raises(ApiError) as denied:
        auth.auth_sign_in({"identifier": payload["email"], "password": "wrong"}, settings)
    assert denied.value.status_code == 401
    assert auth.auth_sign_in(payload, settings)["access_token"]


@pytest.mark.parametrize("field,value,status", [
    ("access_token", "expired", 403),
    ("email", "different@example.invalid", 403),
    ("password", "short", 400),
])
def test_reject_invalid_signup(registration, field, value, status):
    settings, database, _, payload = registration
    with pytest.raises(ApiError) as failure:
        auth.auth_sign_up({**payload, field: value}, settings)
    assert failure.value.status_code == status
    assert not database.table("users").select("*").execute().data


def test_auto_confirm_does_not_claim_existing_local_account(registration):
    settings, database, _, payload = registration
    database.set_table("users", [{"id": str(uuid4()), "email": payload["email"]}])
    with pytest.raises(ApiError) as failure:
        auth.auth_supabase(payload, settings)
    assert failure.value.code == "unlinked_account"


def test_expired_session_is_rejected(registration):
    from app.features.auth import service

    settings, _, _, _ = registration
    expired = service.jwt.encode({"sub": str(uuid4()), "iat": 1, "exp": 2},
                                 settings.auth_secret, algorithm=service.JWT_ALGORITHM)
    with pytest.raises(ApiError) as failure:
        service._user_from_token(expired, settings)
    assert failure.value.code == "token_expired"


def test_incomplete_profile_rolls_back(registration, monkeypatch):
    settings, database, _, payload = registration
    table = database.table

    def simulate_empty_profile(name):
        if name == "profiles":
            query = table(name)
            monkeypatch.setattr(query, "insert", lambda _: SimpleNamespace(execute=lambda: SimpleNamespace(data=[])))
            return query
        return table(name)

    monkeypatch.setattr(database, "table", simulate_empty_profile)
    with pytest.raises(ApiError) as failure:
        auth.auth_sign_up(payload, settings)
    assert failure.value.code == "account_creation_incomplete"
    assert not database.table("users").select("*").execute().data


def test_http_registration_and_session_revocation(registration, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core.errors import api_error_handler
    from app.features.auth import service

    settings, database, _, payload = registration
    settings.is_production = False
    monkeypatch.setattr(service, "database_client", lambda _: database)
    api = FastAPI()
    api.include_router(auth.router)
    api.add_exception_handler(ApiError, api_error_handler)
    api.dependency_overrides[auth.get_settings] = lambda: settings
    with TestClient(api) as client:
        response = client.post("/auth/sign-up", json=payload)
        assert response.status_code == 201
        headers = {"Authorization": "Bearer " + response.json()["access_token"]}
        assert client.post("/auth/session", headers=headers).status_code == 200
        assert client.post("/auth/sign-out", headers=headers).status_code == 204
        assert client.post("/auth/session", headers=headers).status_code == 401
        assert client.post("/auth/sign-out").status_code == 204
        assert client.post("/auth/session").status_code == 401
        login = client.post("/auth/sign-in", json={"identifier": payload["username"], "password": payload["password"]})
        assert login.status_code == 200
        assert client.post("/auth/sign-out", headers=headers).status_code == 204
        token = login.json()["access_token"]
        session = client.post("/auth/session", headers={"Authorization": f"Bearer {token}"})
        assert session.status_code == 200
        assert session.json()["user"]["id"] == response.json()["user"]["id"]
