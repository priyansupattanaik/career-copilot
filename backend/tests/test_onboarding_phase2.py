"""Onboarding Phase 2: confirmation lookup and new-account notification defaults."""

from __future__ import annotations

import httpx
import pytest

from app.api.routers import auth
from app.api.support import ensure_preference_row, notification_preferences_for_new_account


class _Settings:
    def __init__(self, url: str = "http://identity.test", key: str = "service-key") -> None:
        self.resolved_supabase_url = url
        self.supabase_server_key = key


class _Response:
    def __init__(self, status: int, payload: object | None = None, broken: bool = False) -> None:
        self.status_code = status
        self._payload = payload
        self._broken = broken

    def json(self) -> object:
        if self._broken:
            raise ValueError("malformed")
        return self._payload


def test_confirmed_identity_allows_confirmation() -> None:
    def get(url: str, **_kwargs: object) -> _Response:
        assert url.endswith("/auth/v1/admin/users/11111111-1111-1111-1111-111111111111")
        return _Response(200, {"email": "confirmed@example.invalid", "email_confirmed_at": "2026-01-01T00:00:00Z"})

    monkey_get(get)
    assert auth._supabase_email_is_confirmed(
        _Settings(),
        email="confirmed@example.invalid",
        supabase_uid="11111111-1111-1111-1111-111111111111",
    )


def test_unconfirmed_identity_is_rejected() -> None:
    monkey_get(lambda *_args, **_kwargs: _Response(200, {"email": "new@example.invalid"}))
    assert (
        auth._supabase_email_is_confirmed(
            _Settings(),
            email="new@example.invalid",
            supabase_uid="11111111-1111-1111-1111-111111111111",
        )
        is False
    )


def test_missing_hosted_identity_is_not_confirmed() -> None:
    monkey_get(lambda *_args, **_kwargs: _Response(200, {"users": []}))
    assert auth._supabase_email_is_confirmed(_Settings(), email="missing@example.invalid", supabase_uid="") is False


@pytest.mark.parametrize("status", [404, 401, 403])
def test_admin_lookup_failure_is_not_confirmation(status: int) -> None:
    monkey_get(lambda *_args, **_kwargs: _Response(status, {}))
    assert auth._supabase_email_is_confirmed(_Settings(), email="lookup@example.invalid", supabase_uid="") is False


def test_admin_timeout_is_not_confirmation(monkeypatch: pytest.MonkeyPatch) -> None:
    def explode(*_args: object, **_kwargs: object) -> None:
        raise httpx.TimeoutException("timed out")

    monkeypatch.setattr(auth.httpx, "get", explode)
    assert auth._supabase_email_is_confirmed(_Settings(), email="slow@example.invalid", supabase_uid="") is False


def test_malformed_admin_payload_is_not_confirmation() -> None:
    monkey_get(lambda *_args, **_kwargs: _Response(200, broken=True))
    assert auth._supabase_email_is_confirmed(_Settings(), email="bad@example.invalid", supabase_uid="") is False


def test_unconfigured_hosted_auth_does_not_consult_gotrue() -> None:
    assert auth._supabase_email_is_confirmed(_Settings(url="", key=""), email="local@example.invalid", supabase_uid="") is True


def test_production_without_identity_configuration_fails_closed() -> None:
    settings = _Settings(url="", key="")
    settings.app_env = "production"
    assert auth._supabase_email_is_confirmed(settings, email="local@example.invalid", supabase_uid="") is False


def test_confirmed_identity_must_match_the_requested_email() -> None:
    monkey_get(
        lambda *_args, **_kwargs: _Response(
            200,
            {"email": "other@example.invalid", "email_confirmed_at": "2026-01-01T00:00:00Z"},
        )
    )
    assert (
        auth._supabase_email_is_confirmed(
            _Settings(),
            email="confirmed@example.invalid",
            supabase_uid="11111111-1111-1111-1111-111111111111",
        )
        is False
    )


def test_new_account_notification_row_is_opt_out() -> None:
    row = notification_preferences_for_new_account("user-1")
    assert row == {
        "user_id": "user-1",
        "email_alerts": False,
        "job_recommendations": False,
        "interview_reminders": False,
        "job_alerts": False,
        "learning_reminders": False,
        "product_updates": False,
        "email_frequency": "never",
    }


def test_missing_notification_row_is_created_opt_out_without_rewriting_existing() -> None:
    class _Query:
        def __init__(self, rows: list[dict]) -> None:
            self.rows = rows
            self.written: dict | None = None

        def select(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def eq(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def limit(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def upsert(self, row: dict) -> _Query:
            self.written = row
            self.rows = [row]
            return self

        def execute(self) -> object:
            return type("Result", (), {"data": list(self.rows)})()

    class _Client:
        def __init__(self, query: _Query) -> None:
            self.query = query

        def table(self, _name: str) -> _Query:
            return self.query

    existing = _Query([{"user_id": "kept", "email_alerts": True, "email_frequency": "weekly"}])
    assert ensure_preference_row(_Client(existing), "notification_preferences", "kept")["email_alerts"] is True
    assert existing.written is None

    created = _Query([])
    row = ensure_preference_row(_Client(created), "notification_preferences", "new")
    assert row["email_alerts"] is False
    assert row["job_recommendations"] is False
    assert row["interview_reminders"] is False
    assert row["email_frequency"] == "never"
    assert created.written == row


def test_preference_row_created_concurrently_is_read_after_empty_upsert() -> None:
    class _Query:
        def __init__(self) -> None:
            self.calls = 0

        def select(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def eq(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def limit(self, *_args: object, **_kwargs: object) -> _Query:
            return self

        def upsert(self, _row: dict) -> _Query:
            return self

        def execute(self) -> object:
            self.calls += 1
            if self.calls == 3:
                # The concurrent insert is visible on the re-read after the empty upsert.
                return type("Result", (), {"data": [{"user_id": "new", "work_modes": ["remote"]}]})()
            return type("Result", (), {"data": []})()

    class _Client:
        def __init__(self) -> None:
            self.query = _Query()

        def table(self, _name: str) -> _Query:
            return self.query

    row = ensure_preference_row(_Client(), "candidate_preferences", "new")
    assert row == {"user_id": "new", "work_modes": ["remote"]}


def monkey_get(func) -> None:
    auth.httpx.get = func  # type: ignore[method-assign]


@pytest.fixture(autouse=True)
def restore_httpx_get() -> None:
    original = auth.httpx.get
    yield
    auth.httpx.get = original
