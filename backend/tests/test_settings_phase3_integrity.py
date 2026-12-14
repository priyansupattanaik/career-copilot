"""Settings Phase 3 integrity tests.

Covers the three targeted data-integrity corrections:

* SET-PREF-02 — an unrelated career-preference save must not clear a legacy
  ``salary_max``; an explicit null still clears it.
* Privacy saves must preserve omitted stored preferences and must never change
  publication state as a side effect of an unrelated control.
* SET-PRF-04 — avatar uploads must be genuinely decodable images, not just a
  matching magic-number header.
"""
from __future__ import annotations

import io

import pytest
from PIL import Image

from app.api.schemas import PreferencesUpdate, PrivacySettings
from app.api.support import preference_patch_values, privacy_patch_values
from app.core.errors import ApiError
from app.features.profile.avatars import validate_avatar_upload

MAX_BYTES = 3 * 1024 * 1024


def _encode(fmt: str, size: tuple[int, int] = (64, 64)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, (24, 60, 80)).save(buffer, format=fmt)
    return buffer.getvalue()


# —— SET-PREF-02: legacy salary ceiling preservation —————————————————————————


def test_unrelated_preference_save_preserves_salary_max() -> None:
    payload = PreferencesUpdate(target_roles=["Staff Engineer"], work_modes=["remote"])
    patch = preference_patch_values(payload)
    assert "salary_max" not in patch, "omitted salary_max must not be written"
    assert patch["target_roles"] == ["Staff Engineer"]
    assert patch["work_modes"] == ["remote"]


def test_explicit_null_salary_max_clears_it() -> None:
    payload = PreferencesUpdate.model_validate({"salary_min": None, "salary_max": None})
    assert "salary_max" in payload.model_fields_set
    patch = preference_patch_values(payload)
    assert patch["salary_max"] is None


def test_explicit_salary_max_value_is_written() -> None:
    payload = PreferencesUpdate.model_validate({"target_roles": ["Analyst"], "salary_max": 140000})
    patch = preference_patch_values(payload)
    assert patch["salary_max"] == 140000


def test_negative_salary_max_rejected() -> None:
    with pytest.raises(ValueError):
        PreferencesUpdate.model_validate({"salary_max": -1})


# —— Privacy: preservation and fail-closed publication ——————————————————————


STORED_PUBLISHED = {
    "profile_visibility": "public",
    "public_profile": True,
    "camera_permission": "ask",
    "microphone_permission": "ask",
    "recording_retention_days": 0,
    "resume_processing_consent": False,
    "job_recommendation_consent": False,
    "analytics_sharing": False,
}


def test_unrelated_privacy_save_preserves_publication() -> None:
    payload = PrivacySettings.model_validate({"camera_permission": "disabled"})
    patch = privacy_patch_values(payload, STORED_PUBLISHED)
    assert patch == {"camera_permission": "disabled"}
    assert "public_profile" not in patch
    assert "profile_visibility" not in patch


def test_private_selection_forces_public_profile_off() -> None:
    payload = PrivacySettings.model_validate({"profile_visibility": "private"})
    patch = privacy_patch_values(payload, STORED_PUBLISHED)
    assert patch["profile_visibility"] == "private"
    assert patch["public_profile"] is False


def test_public_with_explicit_denial_stays_private() -> None:
    payload = PrivacySettings.model_validate(
        {"profile_visibility": "public", "public_profile": False}
    )
    patch = privacy_patch_values(payload, STORED_PUBLISHED)
    assert patch["public_profile"] is False
    assert patch["profile_visibility"] == "private"


def test_limited_visibility_is_never_public() -> None:
    payload = PrivacySettings.model_validate({"profile_visibility": "limited"})
    patch = privacy_patch_values(payload, STORED_PUBLISHED)
    assert patch["profile_visibility"] == "limited"
    assert patch["public_profile"] is False


def test_public_selection_publishes_only_with_consent() -> None:
    payload = PrivacySettings.model_validate({"profile_visibility": "public"})
    patch = privacy_patch_values(payload, {"profile_visibility": "private", "public_profile": False})
    assert patch["public_profile"] is True
    assert patch["profile_visibility"] == "public"


def test_privacy_patch_ignores_unknown_keys() -> None:
    payload = PrivacySettings.model_validate({"camera_permission": "allowed"})
    patch = privacy_patch_values(payload, STORED_PUBLISHED)
    assert "email" not in patch and "user_id" not in patch


# —— SET-PRF-04: avatar content validation ——————————————————————————————————


@pytest.mark.parametrize(
    ("fmt", "mime", "filename"),
    [
        ("PNG", "image/png", "avatar.png"),
        ("JPEG", "image/jpeg", "avatar.jpg"),
        ("WEBP", "image/webp", "avatar.webp"),
    ],
)
def test_valid_decodable_images_accepted(fmt: str, mime: str, filename: str) -> None:
    content = _encode(fmt)
    assert validate_avatar_upload(filename, mime, content, MAX_BYTES) == mime


def test_header_only_png_rejected() -> None:
    content = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.png", "image/png", content, MAX_BYTES)
    assert exc_info.value.status_code in {400, 415}


def test_truncated_png_rejected() -> None:
    content = _encode("PNG")[:60]
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.png", "image/png", content, MAX_BYTES)
    assert exc_info.value.status_code in {400, 415}


def test_truncated_jpeg_rejected() -> None:
    content = _encode("JPEG", (256, 256))[:120]
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.jpg", "image/jpeg", content, MAX_BYTES)
    assert exc_info.value.status_code in {400, 415}


def test_forged_mime_type_rejected() -> None:
    content = _encode("PNG")
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.png", "image/gif", content, MAX_BYTES)
    assert exc_info.value.status_code == 415


def test_extension_mismatch_rejected() -> None:
    content = _encode("PNG")
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.jpg", "image/png", content, MAX_BYTES)
    assert exc_info.value.status_code == 415


def test_unsupported_format_rejected() -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16)).save(buffer, format="GIF")
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.gif", "image/gif", buffer.getvalue(), MAX_BYTES)
    assert exc_info.value.status_code == 415


def test_oversized_bytes_rejected() -> None:
    content = _encode("PNG")
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.png", "image/png", content, 10)
    assert exc_info.value.status_code == 413


def test_excessive_dimensions_rejected() -> None:
    content = _encode("PNG", (200, 200))
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload(
            "avatar.png", "image/png", content, MAX_BYTES, max_dimension=128, max_pixels=16_000_000
        )
    assert exc_info.value.status_code == 413
    assert exc_info.value.code == "avatar_dimensions_too_large"


def test_excessive_pixel_count_rejected() -> None:
    content = _encode("PNG", (300, 300))
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload(
            "avatar.png", "image/png", content, MAX_BYTES, max_dimension=4096, max_pixels=10_000
        )
    assert exc_info.value.status_code == 413


def test_empty_content_rejected() -> None:
    with pytest.raises(ApiError) as exc_info:
        validate_avatar_upload("avatar.png", "image/png", b"", MAX_BYTES)
    assert exc_info.value.status_code == 400
