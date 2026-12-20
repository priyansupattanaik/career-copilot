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


def test_contact_update_rotates_session_and_login_identifiers(registration, monkeypatch):
    from app.features.auth import service

    settings, db, identity, payload = registration
    monkeypatch.setattr(service, "database_client", lambda _: db)
    token = auth.auth_sign_up({**payload, "phone": "+12025550123"}, settings)["access_token"]
    user = service._user_from_token(token, settings)
    updates = []
    monkeypatch.setattr(auth, "_sync_auth_contact", lambda _, uid, patch: updates.append((uid, patch)))
    changes = {"email": "Next@example.org", "phone": "+1 (202) 555-0145", "current_password": payload["password"]}
    result = auth.update_contact(changes, user, settings)
    assert updates == [(identity["id"], {"email": "next@example.org", "phone": "+12025550145"})]
    with pytest.raises(ApiError) as expired:
        service._user_from_token(token, settings)
    assert expired.value.code == "session_revoked"
    current = service._user_from_token(result["access_token"], settings)
    assert current.phone == db.get_table("profiles")[0]["phone"] == "+12025550145"
    for identifier in (current.email, current.phone, payload["username"]):
        data = auth.auth_sign_in({"identifier": identifier, "password": payload["password"]}, settings)
        assert data["user"]["id"] == str(user.id)
    for identifier in (payload["email"], "+12025550123"):
        with pytest.raises(ApiError) as denied:
            auth.auth_sign_in({"identifier": identifier, "password": payload["password"]}, settings)
        assert denied.value.status_code == 401


def test_contact_change_rejects_conflicts_and_restores_on_provider_failure(registration, monkeypatch):
    from app.features.auth import service

    settings, db, _, payload = registration
    monkeypatch.setattr(service, "database_client", lambda _: db)
    token = auth.auth_sign_up({**payload, "phone": "+12025550123"}, settings)["access_token"]
    user = service._user_from_token(token, settings)
    db.get_table("users").append({"id": str(uuid4()), "email": "taken@example.org", "phone": "+12025550111"})
    for patch, code in [
        ({"current_password": "wrong", "email": "new@example.org"}, 403),
        ({"email": "broken"}, 400),
        ({"phone": "not a number"}, 400),
        ({"email": "TAKEN@example.org"}, 409),
        ({"phone": "+1 202 555 0111"}, 409),
        ({"phone": "+12025550145", "email": "new@example.org"}, 503),
    ]:
        with pytest.raises(ApiError) as failure:
            auth.update_contact({"current_password": payload["password"], **patch}, user, settings)
        assert failure.value.status_code == code
        assert service._user_from_token(token, settings) == user
        assert db.get_table("profiles")[0]["phone"] == user.phone


def test_recreated_email_never_reuses_old_session(registration, monkeypatch):
    from app.features.auth import service

    settings, db, identity, payload = registration
    monkeypatch.setattr(service, "database_client", lambda _: db)
    first = auth.auth_sign_up(payload, settings)
    for table in ("users", "profiles", "notification_preferences", "privacy_preferences", "candidate_preferences"):
        db.set_table(table, [])
    identity["id"] = str(uuid4())
    second = auth.auth_sign_up(payload, settings)
    assert first["user"]["id"] != second["user"]["id"]
    with pytest.raises(ApiError) as invalid:
        service._user_from_token(first["access_token"], settings)
    assert invalid.value.code == "invalid_user_identity"
