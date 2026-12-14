from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api.schemas import NotificationSettings, ProfilePatch
from app.api.support import (
    _prepare_candidate_payload,
    notification_patch_values,
    profile_patch_values,
    validate_safe_http_url,
)
from app.core.errors import ApiError
from app.database.client import (
    TABLE_COLUMNS,
    _READ_ALIASES,
    _WRITE_ALIASES,
    _apply_write_aliases,
    _sanitize_payload_for_table,
)
from app.features.auth import account_deletion


@pytest.mark.parametrize(
    "bad_url",
    [
        "javascript:alert(1)",
        "JAVASCRIPT:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "file:///etc/passwd",
        "https://user:pass@example.com",
        "https://example.com/path with space",
        "http://",
        "",
        "%6Aavascript:alert(1)",
        "java%73cript:alert(1)",
        "https://user%40example.com/path",
    ],
)
def test_unsafe_profile_link_urls_rejected(bad_url: str) -> None:
    with pytest.raises(ApiError) as exc_info:
        validate_safe_http_url(bad_url)
    assert exc_info.value.status_code == 400
    with pytest.raises(ApiError):
        _prepare_candidate_payload("links", {"link_type": "website", "url": bad_url}, require_core=True)


def test_project_url_precedence_persists_one_destination() -> None:
    canonical = _prepare_candidate_payload(
        "projects",
        {
            "title": "Ledger",
            "url": " https://example.com/ledger ",
            "live_url": "https://example.com/live",
            "github_url": "https://github.com/example/ledger",
        },
        require_core=True,
    )
    assert canonical["url"] == "https://example.com/ledger"
    assert "live_url" not in canonical
    assert "github_url" not in canonical
    stored = _sanitize_payload_for_table("candidate_projects", _apply_write_aliases("candidate_projects", canonical))
    assert stored["name"] == "Ledger"
    assert stored["url"] == "https://example.com/ledger"
    assert "live_url" not in stored
    assert "github_url" not in stored

    live_alias = _prepare_candidate_payload(
        "projects",
        {"title": "Live", "github_url": "https://github.com/example/live", "demo_url": "https://example.com/demo"},
        require_core=True,
    )
    assert live_alias["url"] == "https://example.com/demo"
    github_alias = _prepare_candidate_payload(
        "projects",
        {"title": "Hub", "githubUrl": "https://github.com/example/hub"},
        require_core=True,
    )
    assert github_alias["url"] == "https://github.com/example/hub"


def test_project_url_omit_clear_and_rejection() -> None:
    omitted = _prepare_candidate_payload("projects", {"description": "Keep the stored link"}, require_core=False)
    assert "url" not in omitted
    cleared = _prepare_candidate_payload("projects", {"url": ""}, require_core=False)
    assert cleared["url"] is None
    cleared_alias = _prepare_candidate_payload("projects", {"live_url": None}, require_core=False)
    assert cleared_alias["url"] is None
    explicit_empty_beats_alias = _prepare_candidate_payload(
        "projects",
        {"url": "  ", "github_url": "https://github.com/example/kept"},
        require_core=False,
    )
    assert explicit_empty_beats_alias["url"] is None
    for bad_url in (
        "javascript:alert(1)",
        "java%73cript:alert(1)",
        "https://user:pass@example.com/repo",
        "https://example.com/bad\npath",
        "file:///tmp/project",
    ):
        with pytest.raises(ApiError) as exc_info:
            _prepare_candidate_payload("projects", {"title": "Bad", "url": bad_url}, require_core=True)
        assert exc_info.value.status_code == 400
        assert exc_info.value.code == "invalid_project_url"
    with pytest.raises(ApiError):
        _prepare_candidate_payload(
            "projects",
            {"title": "Mixed", "url": "https://example.com/ok", "github_url": "data:text/html,hi"},
            require_core=True,
        )


def test_credential_url_uses_the_same_safe_http_contract() -> None:
    prepared = _prepare_candidate_payload(
        "certifications",
        {"name": "Cert", "credential_url": " https://example.com/credential "},
        require_core=False,
    )
    assert prepared["credential_url"] == "https://example.com/credential"
    cleared = _prepare_candidate_payload("certifications", {"credential_url": ""}, require_core=False)
    assert cleared["credential_url"] is None
    with pytest.raises(ApiError) as exc_info:
        _prepare_candidate_payload(
            "certifications",
            {"credential_url": "javascript:alert(1)"},
            require_core=False,
        )
    assert exc_info.value.code == "invalid_credential_url"


def test_valid_profile_link_urls_accepted() -> None:
    prepared = _prepare_candidate_payload(
        "links",
        {"link_type": "github", "url": "  https://github.com/octocat  "},
        require_core=True,
    )
    assert prepared["url"] == "https://github.com/octocat"


def test_profile_patch_keeps_explicit_clear_and_omits_absent_fields() -> None:
    values = profile_patch_values(ProfilePatch(headline="", current_role="Staff Engineer"))
    assert values["headline"] is None
    assert values["current_role"] == "Staff Engineer"
    assert "target_role" not in values
    assert "onboarding_completed" not in ProfilePatch.model_fields


def test_notification_patch_does_not_fill_omitted_fields() -> None:
    patch = notification_patch_values(NotificationSettings(email_frequency="daily"))
    assert patch == {"email_frequency": "daily"}
    assert "job_alerts" not in patch
    assert "learning_reminders" not in patch


def test_profile_and_notification_table_columns_reconciled() -> None:
    assert {"current_role", "target_role", "headline", "career_level", "career_goal"} <= TABLE_COLUMNS["profiles"]
    assert {"job_alerts", "learning_reminders", "product_updates", "email_frequency"} <= TABLE_COLUMNS["notification_preferences"]
    assert "profiles" not in _READ_ALIASES
    assert "profiles" not in _WRITE_ALIASES
    assert "interview_plans" in TABLE_COLUMNS


def test_table_exists_fails_closed_when_rpc_confirms_physical_table_under_pgrst205() -> None:
    class _CodedError(Exception):
        def __init__(self, msg: str, code: str) -> None:
            super().__init__(msg)
            self.code = code

    class _FakeTable:
        def select(self, *_a, **_kw):
            return self

        def limit(self, *_a, **_kw):
            return self

        def execute(self):
            raise _CodedError("stale schema cache", "PGRST205")

    class _FakeClient:
        def __init__(self, rpc_result: bool) -> None:
            self.rpc_result = rpc_result

        def table(self, _name: str):
            return _FakeTable()

        def rpc(self, fn: str, params: dict):
            assert fn == "settings_check_optional_table_exists"
            assert params["p_table"] == "job_discovery_preferences"
            return self.rpc_result

    with pytest.raises(ApiError) as exc_info:
        account_deletion._table_exists(_FakeClient(True), "job_discovery_preferences")
    assert exc_info.value.status_code == 500
    assert account_deletion._table_exists(_FakeClient(False), "job_discovery_preferences") is False
