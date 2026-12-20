import io
import zipfile
from PIL import Image

from app.features.profile.autofill.portrait import (
    decode_avatar_data_url,
    extract_resume_portrait,
)


def _img_bytes(w: int, h: int, color=(60, 120, 200)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color).save(buf, format="JPEG")
    return buf.getvalue()


def test_extract_portrait_from_docx_ignores_icons_and_banners():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/media/icon.jpg", _img_bytes(32, 32, (255, 0, 0)))
        zf.writestr("word/media/banner.jpg", _img_bytes(1200, 200, (0, 255, 0)))
        zf.writestr("word/media/headshot.jpg", _img_bytes(360, 400, (40, 90, 180)))

    result = extract_resume_portrait(buf.getvalue(), "candidate_resume.docx")
    assert result is not None
    assert result["mime_type"] == "image/jpeg"
    assert result["width"] == 360 and result["height"] == 400
    assert result["data_url"].startswith("data:image/jpeg;base64,")

    decoded = decode_avatar_data_url(result["data_url"])
    assert decoded is not None
    raw, mime = decoded
    assert mime == "image/jpeg"
    assert len(raw) > 200


def test_extract_portrait_returns_none_when_no_valid_portrait():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/media/tiny.jpg", _img_bytes(24, 24))
        zf.writestr("word/media/wide.jpg", _img_bytes(1000, 120))
    assert extract_resume_portrait(buf.getvalue(), "no_photo.docx") is None
