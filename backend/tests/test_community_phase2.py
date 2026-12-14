"""Phase 2 Community Integrity unit tests: visibility policy, projection allowlists, rate limiting, search & cursor."""
import pytest

from app.api.routers.directory import public_profile_directory_cards
from app.core.errors import ApiError
from app.features.community.rate_limit import SlidingWindowRateLimiter
from app.features.community.visibility import (
    decode_search_cursor,
    encode_search_cursor,
    is_profile_published,
    is_safe_public_http_url,
    project_directory_card,
    project_public_profile,
    project_public_sections,
)


def test_publication_policy_fails_closed():
    profile = {"username": "alice_dev"}
    assert is_profile_published(None, profile) is False
    assert is_profile_published({"public_profile": False, "profile_visibility": "private"}, profile) is False
    assert is_profile_published({"public_profile": True, "profile_visibility": "private"}, profile) is False
    assert is_profile_published({"public_profile": False, "profile_visibility": "public"}, profile) is False
    assert is_profile_published({"public_profile": True, "profile_visibility": "limited"}, profile) is False
    assert is_profile_published({"public_profile": True, "profile_visibility": "public"}, {"username": ""}) is False
    assert is_profile_published({"public_profile": True, "profile_visibility": "public"}, profile) is True


def test_public_projections_strip_internal_ids_and_unsafe_urls():
    raw = {
        "id": "secret-uuid",
        "user_id": "secret-uuid",
        "username": "alice_dev",
        "full_name": "Alice Dev",
        "phone": "+1-555-0199",
        "email": "alice@example.invalid",
        "avatar_path": "avatars/secret.png",
        "target_role": "Backend Engineer",
        "bio": "Hello",
    }
    card = project_directory_card(raw)
    assert "id" not in card and "phone" not in card and "email" not in card and "avatar_path" not in card
    # Phase 3 (COM-DAT-01): a target role is no longer re-labelled as a current
    # occupation. This assertion previously pinned the defect; it now pins the
    # corrected contract.
    assert card["current_role"] is None
    assert card["target_role"] == "Backend Engineer"

    detail = project_public_profile(raw)
    assert "id" not in detail and "user_id" not in detail and "phone" not in detail and "email" not in detail

    sections = project_public_sections({
        "skills": [{"id": "s1", "user_id": "u1", "name": "Python", "category": "Lang", "level": "Advanced"}],
        "links": [
            {"id": "l1", "user_id": "u1", "label": "GitHub", "url": "https://github.com/alice"},
            {"id": "l2", "user_id": "u1", "label": "Bad", "url": "javascript:alert(1)"},
            {"id": "l3", "user_id": "u1", "label": "Creds", "url": "https://user:pass@example.com"},
        ],
    })
    assert sections["skills"] == [{"name": "Python", "category": "Lang", "level": "Advanced"}]
    assert sections["links"] == [{"label": "GitHub", "url": "https://github.com/alice"}]
    assert is_safe_public_http_url("https://example.com") is True
    assert is_safe_public_http_url("https://u:p@example.com") is False


def test_directory_search_excludes_private_and_supports_noncontiguous_tokens():
    rows = [
        {"username": "bob_priv", "full_name": "Bob Austin", "location": "Austin, TX", "public_profile": False, "profile_visibility": "private"},
        {"username": "alice_dev", "full_name": "Alice Smith", "location": "Austin, TX", "public_profile": True, "profile_visibility": "public"},
        {"username": "alice_austin", "full_name": "Other User", "location": "Remote", "public_profile": True, "profile_visibility": "public"},
    ]
    res = public_profile_directory_cards(rows, "Alice Austin", 20)
    usernames = [r["username"] for r in res]
    assert "bob_priv" not in usernames
    assert "alice_dev" in usernames and "alice_austin" in usernames
    exact = public_profile_directory_cards(rows, "@alice_austin", 20)
    assert exact[0]["username"] == "alice_austin"


def test_rate_limiter_and_cursor_roundtrip():
    rl = SlidingWindowRateLimiter()
    assert rl.check("search", "user-a", limit=2, window_seconds=60) == 1
    assert rl.check("search", "user-a", limit=2, window_seconds=60) == 0
    with pytest.raises(ApiError) as exc:
        rl.check("search", "user-a", limit=2, window_seconds=60)
    assert exc.value.status_code == 429
    # Cross-user isolation
    assert rl.check("search", "user-b", limit=2, window_seconds=60) == 1

    c = encode_search_cursor(2, "Alice", "alice_dev", "00000000-0000-0000-0000-000000000001")
    assert decode_search_cursor(c) == (2, "alice", "alice_dev", "00000000-0000-0000-0000-000000000001")
    assert decode_search_cursor("not-valid-base64!!!") is None
