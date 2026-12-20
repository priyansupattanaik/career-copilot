from __future__ import annotations

import base64
import io
import zipfile
from typing import Any

from PIL import Image
from pypdf import PdfReader

MIN_PORTRAIT_PX = 96
MAX_PORTRAIT_PX = 2600
MIN_ASPECT = 0.55
MAX_ASPECT = 1.65
TARGET_MAX_DIM = 512
MAX_DATA_BYTES = 450_000


def _score_portrait_candidate(width: int, height: int) -> float | None:
    if width < MIN_PORTRAIT_PX or height < MIN_PORTRAIT_PX:
        return None
    if width > MAX_PORTRAIT_PX or height > MAX_PORTRAIT_PX:
        return None
    aspect = width / float(height)
    if aspect < MIN_ASPECT or aspect > MAX_ASPECT:
        return None
    # Prefer near-square / standard headshot ratio (~0.85 to 1.05) and crisp resolution
    aspect_penalty = abs(aspect - 0.92) * 100.0
    area_score = min(width * height, 600 * 600) / 10_000.0
    return area_score - aspect_penalty


def _iter_pdf_images(raw_bytes: bytes):
    try:
        reader = PdfReader(io.BytesIO(raw_bytes))
    except Exception:
        return
    for page in reader.pages[:2]:
        try:
            images = getattr(page, "images", None) or []
            for img_file in images:
                data = getattr(img_file, "data", None)
                if data:
                    yield data
        except Exception:
            continue


def _iter_docx_images(raw_bytes: bytes):
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            for name in zf.namelist():
                lower = name.lower()
                if lower.startswith("word/media/") and lower.endswith(
                    (".png", ".jpg", ".jpeg", ".webp")
                ):
                    try:
                        yield zf.read(name)
                    except Exception:
                        continue
    except Exception:
        return


def extract_resume_portrait(
    raw_bytes: bytes | None,
    filename: str | None = None,
) -> dict[str, Any] | None:
    """Extract the most likely candidate headshot/portrait image from a PDF or DOCX resume.

    Returns {mime_type, width, height, data_url} or None if no portrait-like image is embedded.
    """
    if not raw_bytes or len(raw_bytes) < 64:
        return None

    lower_name = (filename or "").lower()
    if lower_name.endswith(".docx") or raw_bytes[:2] == b"PK":
        candidates = _iter_docx_images(raw_bytes)
    else:
        candidates = _iter_pdf_images(raw_bytes)

    best_score: float | None = None
    best_img: Image.Image | None = None

    for img_bytes in candidates:
        try:
            with Image.open(io.BytesIO(img_bytes)) as opened:
                opened.load()
                w, h = opened.size
                score = _score_portrait_candidate(w, h)
                if score is None:
                    continue
                if best_score is None or score > best_score:
                    best_score = score
                    best_img = opened.convert("RGB")
        except Exception:
            continue

    if best_img is None:
        return None

    best_img.thumbnail((TARGET_MAX_DIM, TARGET_MAX_DIM), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    best_img.save(buf, format="JPEG", quality=88, optimize=True)
    encoded_bytes = buf.getvalue()
    if len(encoded_bytes) > MAX_DATA_BYTES:
        buf = io.BytesIO()
        best_img.save(buf, format="JPEG", quality=72, optimize=True)
        encoded_bytes = buf.getvalue()

    b64 = base64.b64encode(encoded_bytes).decode("ascii")
    return {
        "mime_type": "image/jpeg",
        "width": best_img.width,
        "height": best_img.height,
        "data_url": f"data:image/jpeg;base64,{b64}",
    }


def decode_avatar_data_url(data_url: str) -> tuple[bytes, str] | None:
    """Decode a data:image/*;base64,... string into (raw_bytes, mime_type)."""
    value = (data_url or "").strip()
    if not value.startswith("data:image/") or ";base64," not in value:
        return None
    header, b64_payload = value.split(";base64,", 1)
    mime_type = header[len("data:") :].strip().lower()
    if mime_type not in {"image/jpeg", "image/png", "image/webp"}:
        return None
    try:
        raw = base64.b64decode(b64_payload, validate=True)
    except Exception:
        return None
    if not raw or len(raw) > 3 * 1024 * 1024:
        return None
    return raw, mime_type
