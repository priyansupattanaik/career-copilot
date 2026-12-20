from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID

import pytest

from app.core.config import Settings
from app.core.errors import ApiError
from app.features.auth import account_deletion
from app.features.auth.service import CurrentUser


class _CodedError(Exception):
    def __init__(self, message: str, *, code: str | None = None, status_code: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code


class _ResponseError(Exception):
    def __init__(self, message: str, *, status_code: int, payload: dict) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response = SimpleNamespace(status_code=status_code, json=lambda: payload)


def _user() -> CurrentUser:
    return CurrentUser(
        id=UUID("11111111-1111-1111-1111-111111111111"),
        email="user@example.com",
        access_token="test-token",
        full_name="Test User",
    )


def test_missing_table_error_rejects_broad_strings_and_non_table_codes() -> None:
    assert not account_deletion._missing_table_error(_CodedError("404 not found", status_code=404), table="ats_source_revisions")
    assert not account_deletion._missing_table_error(_CodedError("column foo does not exist", code="42703"), table="ats_source_revisions")
    assert not account_deletion._missing_table_error(_CodedError("function bar does not exist", code="42883"), table="ats_source_revisions")
    assert not account_deletion._missing_table_error(_CodedError("permission denied", code="42501"), table="ats_source_revisions")
    assert not account_deletion._missing_table_error(_CodedError("relation does not exist"), table="ats_source_revisions")
    assert not account_deletion._missing_table_error(_CodedError("schema cache table reload"), table="ats_source_revisions")


def test_missing_table_error_never_skips_required_tables() -> None:
    err_42p01 = _CodedError("undefined_table", code="42P01")
    err_pgrst205 = _CodedError("PGRST205", code="PGRST205")
    assert not account_deletion._missing_table_error(err_42p01, table="resumes")
    assert not account_deletion._missing_table_error(err_pgrst205, table="learning_paths")
    assert account_deletion._missing_table_error(err_42p01, table="ats_source_revisions")
    assert not account_deletion._missing_table_error(err_pgrst205, table="job_discovery_preferences")


def test_missing_table_error_reads_nested_response_code() -> None:
    wrapper = Exception("postgrest error")
    wrapper.__cause__ = _ResponseError("not found", status_code=404, payload={"code": "PGRST205"})
    assert not account_deletion._missing_table_error(wrapper, table="job_discovery_preferences")
    assert not account_deletion._missing_table_error(wrapper, table="profiles")

    wrapped_api_err = ApiError(
        503,
        "database_unavailable",
        'Supabase query failed: HTTP 404 ({"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table \'public.job_discovery_preferences\' in the schema cache"})',
    )
    assert not account_deletion._missing_table_error(wrapped_api_err, table="job_discovery_preferences")
    assert not account_deletion._missing_table_error(wrapped_api_err, table="resumes")


def test_table_exists_fails_closed_for_required_table_and_non_table_errors() -> None:
    class _FakeTable:
        def __init__(self, exc: Exception | None) -> None:
            self._exc = exc

        def select(self, *_args, **_kwargs):
            return self

        def limit(self, *_args, **_kwargs):
            return self

        def execute(self):
            if self._exc is not None:
                raise self._exc
            return SimpleNamespace(data=[])

    class _FakeClient:
        def __init__(self, mapping: dict[str, Exception | None]) -> None:
            self.mapping = mapping

        def table(self, name: str):
            return _FakeTable(self.mapping.get(name))

    client = _FakeClient({
        "ats_source_revisions": _CodedError("absent", code="PGRST205"),
        "resumes": _CodedError("absent", code="PGRST205"),
        "job_discovery_preferences": _CodedError("bad column", code="42703"),
    })
    with pytest.raises(ApiError):
        account_deletion._table_exists(client, "ats_source_revisions")
    with pytest.raises(_CodedError):
        account_deletion._table_exists(client, "resumes")
    with pytest.raises(_CodedError):
        account_deletion._table_exists(client, "job_discovery_preferences")


def test_count_eq_queries_target_column_not_hardcoded_id() -> None:
    selected: list[str] = []

    class _FakeQuery:
        def select(self, cols: str, **_kwargs):
            selected.append(cols)
            return self

        def eq(self, *_args):
            return self

        def execute(self):
            return SimpleNamespace(count=0, data=[])

    class _FakeClient:
        def table(self, _name: str):
            return _FakeQuery()

    assert account_deletion._count_eq(_FakeClient(), "job_discovery_preferences", "user_id", "u1") == 0
    assert selected == ["user_id"]


def test_purge_user_storage_fails_closed_when_relist_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = {"count": 0}

    def _fake_list(_admin_client, _bucket: str, _prefix: str) -> list[str]:
        calls["count"] += 1
        if calls["count"] == 1:
            return ["11111111-1111-1111-1111-111111111111/resume.pdf"]
        raise RuntimeError("storage relist timeout")

    monkeypatch.setattr(account_deletion, "_list_prefix_recursive", _fake_list)

    class _FakeBucket:
        def remove(self, _chunk: list[str]) -> None:
            return None

    fake_admin = SimpleNamespace(storage=SimpleNamespace(from_=lambda _bucket: _FakeBucket()))
    settings = Settings(
        document_bucket="candidate-documents",
        avatar_bucket="candidate-avatars",
    )
    with pytest.raises(ApiError) as exc_info:
        account_deletion.purge_user_storage(fake_admin, settings, _user(), {})
    assert exc_info.value.status_code == 500
    assert exc_info.value.code == "account_deletion_incomplete"


def test_auth_deletion_requires_verified_absence(monkeypatch):
    import httpx

    settings = SimpleNamespace(resolved_supabase_url="https://example.invalid", supabase_server_key="test")
    monkeypatch.setattr(httpx, "delete", lambda *a, **kw: httpx.Response(204))
    for status, body in [(200, {"id": "still-present"}), (404, {}), (503, {})]:
        monkeypatch.setattr(httpx, "get", lambda *a, **kw: httpx.Response(status, json=body))
        with pytest.raises(RuntimeError):
            account_deletion.delete_supabase_auth_user(settings, str(_user().id))
    monkeypatch.setattr(httpx, "get", lambda *a, **kw: httpx.Response(404, json={"error_code": "user_not_found"}))
    assert account_deletion.delete_supabase_auth_user(settings, str(_user().id))


def test_unlinked_email_match_stops_deletion_even_on_second_page(monkeypatch):
    import httpx

    settings = SimpleNamespace(resolved_supabase_url="https://example.invalid", supabase_server_key="test")

    def list_page(url, *, params, **kwargs):
        rows = [{"email": "other@example.org"}] * 100 if params["page"] == 1 else [{"email": "owner@example.org"}]
        return httpx.Response(200, request=httpx.Request("GET", url), json={"users": rows})

    monkeypatch.setattr(httpx, "get", list_page)
    with pytest.raises(ApiError) as conflict:
        account_deletion.lookup_supabase_auth_ids(settings, supabase_uid="", email="owner@example.org")
    assert conflict.value.code == "unlinked_identity"
