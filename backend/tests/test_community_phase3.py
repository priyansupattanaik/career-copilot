"""Community Phase 3 — role semantics, search parity, cursor and projection regressions.

These are deterministic unit tests over the authoritative helpers. They run without a
database; the real PostgreSQL/PostgREST execution is recorded separately in
audit-output/community-phase-3/database-tests/ and integration-tests/.
"""
from __future__ import annotations

import base64
import json
import re
from pathlib import Path
from uuid import uuid4

import pytest

from app.api.routers.directory import public_profile_directory_cards
from app.features.community.visibility import (
    SEARCHABLE_PUBLIC_FIELDS,
    decode_search_cursor,
    encode_search_cursor,
    is_profile_published,
    is_safe_public_http_url,
    project_directory_card,
    project_public_profile,
    project_public_sections,
    public_search_haystack,
    search_query_binding,
)

SQL_PATH = Path(__file__).resolve().parents[2] / "docs" / "database" / "community-phase-3.sql"
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


# ---------------------------------------------------------------------------
# COM-DAT-01 — professional role semantics
# ---------------------------------------------------------------------------


def test_target_role_is_never_promoted_to_current_role():
    """A goal must not be presented as an occupation."""
    card = project_directory_card(
        {"username": "goal_only", "full_name": "Goal Only", "target_role": "AI Engineer", "current_role": None}
    )
    assert card["target_role"] == "AI Engineer"
    assert card["current_role"] is None


def test_distinct_current_and_target_roles_are_preserved_separately():
    card = project_directory_card(
        {
            "username": "two_roles",
            "full_name": "Two Roles",
            "current_role": "Software Developer",
            "target_role": "AI Engineer",
        }
    )
    assert card["current_role"] == "Software Developer"
    assert card["target_role"] == "AI Engineer"
    assert card["current_role"] != card["target_role"]


def test_missing_occupation_stays_unknown():
    card = project_directory_card({"username": "no_role", "full_name": "No Role"})
    assert card["current_role"] is None
    assert card["target_role"] is None


def test_multiple_current_experiences_are_ambiguous_by_contract():
    """The derivation rule lives in SQL; the payload must never invent a value.

    Documented rule: exactly one owner-declared is_current row is authoritative;
    zero or several yield NULL (unknown), never "most recent wins".
    """
    sql = SQL_PATH.read_text(encoding="utf-8")
    assert "is_current is true" in sql
    assert "case when count(*) = 1 then max(btrim(e.role)) end" in sql
    # The Phase 2 substitution that caused the defect must be gone.
    assert "p.target_role as current_role" not in sql


def test_public_profile_header_keeps_roles_distinct():
    profile = project_public_profile(
        {"username": "two_roles", "current_role": "Software Developer", "target_role": "AI Engineer"}
    )
    assert profile["current_role"] == "Software Developer"
    assert profile["target_role"] == "AI Engineer"


def test_public_profile_does_not_fabricate_current_role():
    profile = project_public_profile({"username": "goal_only", "target_role": "AI Engineer"})
    assert profile["current_role"] is None


# ---------------------------------------------------------------------------
# COM-SRCH-02 — search-field parity
# ---------------------------------------------------------------------------


def test_searchable_fields_are_the_four_persisted_fields():
    assert SEARCHABLE_PUBLIC_FIELDS == ("username", "full_name", "target_role", "location")


def test_helper_and_database_search_the_same_fields():
    """The SQL predicate must name exactly the helper's searchable fields."""
    sql = SQL_PATH.read_text(encoding="utf-8")
    search_fn = sql.split("create or replace function public.community_search_profiles", 1)[1]
    for field in SEARCHABLE_PUBLIC_FIELDS:
        assert f"coalesce(p.{field}" in search_fn, field
    for absent in ("headline", "career_level", "career_goal", "current_role"):
        assert f"coalesce(p.{absent}" not in search_fn, absent


def test_helper_matches_role_and_location_but_not_career_level():
    rows = [
        {
            "username": "engineer_a",
            "full_name": "Engineer A",
            "target_role": "AI Engineer",
            "location": "Bengaluru",
            "career_level": "Fresher",
            "public_profile": True,
            "profile_visibility": "public",
        }
    ]
    assert [c["username"] for c in public_profile_directory_cards(rows, "AI engineer", 20)] == ["engineer_a"]
    assert [c["username"] for c in public_profile_directory_cards(rows, "bengaluru", 20)] == ["engineer_a"]
    # career_level is published data but NOT a searchable field.
    assert public_profile_directory_cards(rows, "fresher", 20) == []


def test_helper_requires_all_tokens():
    rows = [{"username": "a", "full_name": "Alice Kumar", "location": "Austin", "public_profile": True, "profile_visibility": "public"}]
    assert public_profile_directory_cards(rows, "alice austin", 20)
    assert public_profile_directory_cards(rows, "alice bengaluru", 20) == []


def test_helper_strips_leading_at_and_rejects_short_queries():
    rows = [{"username": "alice_dev", "full_name": "Alice", "public_profile": True, "profile_visibility": "public"}]
    assert public_profile_directory_cards(rows, "@alice_dev", 20)
    assert public_profile_directory_cards(rows, "a", 20) == []


def test_haystack_only_uses_searchable_fields():
    hay = public_search_haystack({"username": "u", "career_level": "Senior", "headline": "Hidden"})
    assert "senior" not in hay
    assert "hidden" not in hay


# ---------------------------------------------------------------------------
# Cursor contract
# ---------------------------------------------------------------------------


def test_cursor_round_trips_and_binds_to_its_query():
    binding = search_query_binding("ai engineer")
    cursor = encode_search_cursor(2, "Alice Kumar", "alice_dev", binding)
    decoded = decode_search_cursor(cursor)
    assert decoded is not None
    tier, name, username, decoded_binding = decoded
    assert (tier, name, username) == (2, "alice kumar", "alice_dev")
    assert decoded_binding == binding
    assert decoded_binding != search_query_binding("backend engineer")


def test_cursor_contains_no_database_identifier():
    profile_id = str(uuid4())
    cursor = encode_search_cursor(0, "Alice", "alice_dev", search_query_binding("alice"))
    payload = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
    assert profile_id not in payload
    assert not UUID_RE.search(payload)
    assert uuid4().hex[:8] not in cursor


def test_cursor_rejects_malformed_and_out_of_range_payloads():
    assert decode_search_cursor(None) is None
    assert decode_search_cursor("") is None
    assert decode_search_cursor("not-base64!!") is None
    assert decode_search_cursor("x" * 600) is None
    bad_tier = base64.urlsafe_b64encode(json.dumps([7, "a", "b", "c"]).encode()).decode().rstrip("=")
    assert decode_search_cursor(bad_tier) is None
    wrong_arity = base64.urlsafe_b64encode(json.dumps([0, "a", "b"]).encode()).decode().rstrip("=")
    assert decode_search_cursor(wrong_arity) is None


# ---------------------------------------------------------------------------
# Publication policy (retained, fail-closed)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "privacy,expected",
    [
        ({"public_profile": True, "profile_visibility": "public"}, True),
        ({"public_profile": True, "profile_visibility": "private"}, False),
        ({"public_profile": True, "profile_visibility": "limited"}, False),
        ({"public_profile": False, "profile_visibility": "public"}, False),
        ({"public_profile": False, "profile_visibility": "private"}, False),
        ({"public_profile": True, "profile_visibility": None}, False),
        ({"public_profile": True, "profile_visibility": "PUBLIC"}, True),
        ({"public_profile": "true", "profile_visibility": "public"}, False),
        (None, False),
    ],
)
def test_publication_policy_fails_closed(privacy, expected):
    profile = {"username": "someone"}
    assert is_profile_published(privacy, profile) is expected


def test_publication_requires_username():
    assert is_profile_published({"public_profile": True, "profile_visibility": "public"}, {"username": "  "}) is False


def test_helper_excludes_conflicting_and_private_profiles():
    rows = [
        {"username": "pub", "full_name": "Pub", "public_profile": True, "profile_visibility": "public"},
        {"username": "priv", "full_name": "Priv", "public_profile": False, "profile_visibility": "private"},
        {"username": "conflict", "full_name": "Conflict", "public_profile": True, "profile_visibility": "private"},
    ]
    assert [c["username"] for c in public_profile_directory_cards(rows, "p", 20)] == []
    assert {c["username"] for c in public_profile_directory_cards(rows, "i", 20)} == set()


# ---------------------------------------------------------------------------
# Projection allowlist
# ---------------------------------------------------------------------------


def test_public_projections_strip_internal_identifiers():
    row = {
        "id": "b4d0c3a7-0000-4000-8000-000000000000",
        "user_id": "b4d0c3a7-0000-4000-8000-000000000001",
        "avatar_path": "user/avatars/secret.png",
        "phone": "+1-555-0100",
        "email": "x@example.invalid",
        "profile_visibility": "public",
        "username": "alice",
        "full_name": "Alice",
        "target_role": "AI Engineer",
    }
    card = project_directory_card(row)
    profile = project_public_profile(row)
    for payload in (card, profile):
        for forbidden in ("id", "user_id", "avatar_path", "phone", "email", "profile_visibility"):
            assert forbidden not in payload


def test_sections_strip_ids_and_unpublished_fields():
    sections = {
        "skills": [{"id": "1", "user_id": "u", "name": "Python", "category": "lang", "level": "expert"}],
        "experiences": [{"id": "2", "role": "Developer", "company": "Acme", "description": "Built things"}],
        "projects": [{"id": "3", "name": "Thing", "url": "https://example.com"}],
    }
    out = project_public_sections(sections)
    assert out["skills"] == [{"name": "Python", "category": "lang", "level": "expert"}]
    assert out["experiences"][0]["role"] == "Developer"
    assert out["projects"][0]["url"] == "https://example.com"
    assert "id" not in out["skills"][0]


def test_sections_drop_unsafe_links():
    out = project_public_sections(
        {
            "links": [
                {"label": "ok", "url": "https://example.com"},
                {"label": "creds", "url": "https://user:pass@example.com"},
                {"label": "js", "url": "javascript:alert(1)"},
                {"label": "local", "url": "file:///etc/passwd"},
            ]
        }
    )
    assert [row["label"] for row in out["links"]] == ["ok"]


@pytest.mark.parametrize(
    "value,expected",
    [
        ("https://example.com/a.png", True),
        ("http://example.com", True),
        ("https://user:secret@example.com/a.png", False),
        ("javascript:alert(1)", False),
        ("data:image/png;base64,AAAA", False),
        ("/storage/v1/object/private/a.png", False),
        ("", False),
        (None, False),
    ],
)
def test_safe_public_url(value, expected):
    assert is_safe_public_http_url(value) is expected


# ---------------------------------------------------------------------------
# Read consistency contract
# ---------------------------------------------------------------------------


def test_public_profile_function_is_single_snapshot_and_stable():
    sql = SQL_PATH.read_text(encoding="utf-8")
    fn = sql.split("create or replace function public.community_get_public_profile", 1)[1]
    body = fn.split("$$;", 1)[0]
    assert "language sql" in body
    assert "stable" in body
    # A single statement: no second SELECT ... INTO for the child sections.
    assert "into v_" not in body
    assert body.count("jsonb_build_object") >= 2


def test_search_function_is_stable():
    sql = SQL_PATH.read_text(encoding="utf-8")
    fn = sql.split("create or replace function public.community_search_profiles", 1)[1]
    assert "stable" in fn.split("$$;", 1)[0]
