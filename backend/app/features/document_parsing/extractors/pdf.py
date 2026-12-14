from __future__ import annotations

import io
import logging
from typing import Any

from app.core.errors import ApiError
from app.features.document_parsing.extractors.selection import (
    Backend,
    plain_order,
    resolve_policy,
    reviewed_order,
)
from app.features.document_parsing.source_blocks import SourceBlock

logger = logging.getLogger(__name__)


_RUNNERS = {
    "pymupdf": lambda content: _try_fitz(content),
    "pdfplumber": lambda content: _try_pdfplumber(content),
    "pypdf": lambda content: _parse_pdf_pypdf(content),
}


def parse_pdf_to_blocks(content: bytes, *, policy: str | None = None) -> list[SourceBlock]:
    """Extract SourceBlocks using the first backend that succeeds under the policy."""
    blocks, _backend = parse_pdf_with_backend(content, policy=policy)
    return blocks


def parse_pdf_with_backend(content: bytes, *, policy: str | None = None) -> tuple[list[SourceBlock], str]:
    """Extract SourceBlocks and report which backend actually produced them.

    The backend order comes from the explicit extractor policy, not from which
    optional package happens to be importable. Encrypted-PDF errors do not fall
    through to the next backend.
    """
    errors: list[str] = []
    empty_result = False
    attempted: list[str] = []

    for name in plain_order(resolve_policy(policy)):
        runner = _RUNNERS[name]
        attempted.append(name)
        try:
            blocks = runner(content)
            if blocks:
                logger.info("pdf_backend_used backend=%s attempted=%s", name, ",".join(attempted))
                return blocks, name
            empty_result = True
            errors.append(f"{name}: no text blocks returned")
            logger.warning("pdf_backend_empty backend=%s", name)
        except ApiError as exc:
            if exc.code == "encrypted_pdf":
                raise
            errors.append(f"{name}: {exc.message}")
            logger.warning("pdf_backend_failed backend=%s code=%s", name, exc.code)
        except ImportError:
            continue
        except Exception as exc:
            errors.append(f"{name}: extractor failed")
            logger.warning("pdf_backend_failed backend=%s error=%s", name, exc)

    detail = "; ".join(errors) if errors else "no PDF backend available"
    if empty_result:
        return [], attempted[-1] if attempted else "pypdf"
    raise ApiError(400, "pdf_parse_failed", f"Failed to parse PDF document: {detail[:500]}")


def parse_pdf_reviewed(content: bytes, *, policy: str | None = None) -> tuple[list[SourceBlock], str]:
    """Extract blocks for candidate review, reporting the backend used.

    The reviewed path needs line-level reading order. pypdf supplies it from its
    text visitor; pdfplumber supplies real word coordinates, which the coordinate
    reconstruction uses when the policy asks for it.
    """
    order = reviewed_order(resolve_policy(policy))
    errors: list[str] = []
    for name in order:
        try:
            if name == "pdfplumber":
                blocks = _parse_pdf_pdfplumber_columnar(content)
            else:
                blocks = _parse_pdf_pypdf(content, reading_order=True)
        except ApiError as exc:
            if exc.code == "encrypted_pdf":
                raise
            errors.append(f"{name}: {exc.message}")
            continue
        if blocks:
            logger.info("pdf_reviewed_backend_used backend=%s", name)
            return blocks, name
        errors.append(f"{name}: no text blocks returned")
    if errors and not any("no text blocks" in error for error in errors):
        raise ApiError(400, "pdf_parse_failed", f"Failed to parse PDF document: {'; '.join(errors)[:500]}")
    return [], order[-1]


def _column_threshold(words: list[dict[str, Any]], page_width: float) -> float | None:
    """Return an x split only when the page genuinely has two dense columns.

    The split is the largest horizontal gap between word starts where both sides
    hold at least a third of the words and the gap is wider than 15% of the page.
    A single-column page returns ``None``, so nothing is reordered on a guess.
    """
    if len(words) < 12 or page_width <= 0:
        return None
    starts = sorted(float(word["x0"]) for word in words)
    best_gap = 0.0
    best_at: float | None = None
    total = len(starts)
    for index in range(1, total):
        left = index
        right = total - index
        if left < max(3, total // 3) or right < max(3, total // 3):
            continue
        gap = starts[index] - starts[index - 1]
        if gap > best_gap and gap >= page_width * 0.15:
            best_gap = gap
            best_at = (starts[index] + starts[index - 1]) / 2
    return best_at


def _parse_pdf_pdfplumber_columnar(content: bytes) -> list[SourceBlock]:
    """Coordinate-based reviewed extraction: real columns, real line boxes.

    Words are partitioned at a detected column gap, then grouped into lines by
    vertical proximity inside each partition. Text is never dropped: a page with
    no confident column split keeps its natural line order.
    """
    import pdfplumber  # type: ignore[import-untyped]

    blocks: list[SourceBlock] = []
    try:
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            for page_idx, page in enumerate(pdf.pages, start=1):
                words = page.extract_words(keep_blank_chars=False, use_text_flow=True) or []
                if not words:
                    continue
                width = float(page.width or 0)
                threshold = _column_threshold(words, width)
                partitions: list[list[dict[str, Any]]] = (
                    [[w for w in words if float(w["x0"]) < threshold], [w for w in words if float(w["x0"]) >= threshold]]
                    if threshold is not None
                    else [words]
                )
                order = 0
                current_heading: str | None = None
                for partition in partitions:
                    for line_text, bbox, is_heading in _group_words_into_lines(partition):
                        order += 1
                        if is_heading:
                            current_heading = line_text
                        blocks.append(
                            SourceBlock.create(
                                page=page_idx,
                                order=order,
                                text=line_text,
                                block_type="heading" if is_heading else "paragraph",
                                heading_context=current_heading,
                                bounding_box=bbox,
                            )
                        )
    except ApiError:
        raise
    except Exception as exc:
        exc_str = (str(exc) + " " + repr(exc)).lower()
        if "encrypted" in exc_str or "password" in exc_str:
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.") from exc
        logger.error("pdfplumber columnar parsing failed: %s", exc)
        raise ApiError(400, "pdf_parse_failed", "Failed to parse PDF document with this extractor.") from exc
    return blocks


def _try_fitz(content: bytes) -> list[SourceBlock]:
    import fitz  # type: ignore[import-untyped]

    del fitz
    return _parse_pdf_fitz(content)


def _try_pdfplumber(content: bytes) -> list[SourceBlock]:
    import pdfplumber  # type: ignore[import-untyped]

    del pdfplumber
    return _parse_pdf_pdfplumber(content)


def _parse_pdf_fitz(content: bytes) -> list[SourceBlock]:
    import fitz  # type: ignore[import-untyped]

    blocks: list[SourceBlock] = []

    try:
        doc = fitz.open(stream=content, filetype="pdf")
        if doc.is_encrypted:
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.")

        page_count = len(doc)
        if page_count == 0:
            return []

        for page_idx in range(1, page_count + 1):
            page = doc.load_page(page_idx - 1)
            text_page = page.get_text("blocks")
            sorted_blocks = sorted(text_page, key=lambda b: (round(b[1], 1), round(b[0], 1)))

            current_heading: str | None = None
            block_order = 1

            for b in sorted_blocks:
                if len(b) < 5 or not b[4]:
                    continue
                block_text = b[4].strip()
                if not block_text:
                    continue

                bbox = (float(b[0]), float(b[1]), float(b[2]), float(b[3]))
                lines = block_text.splitlines()
                first_line = lines[0].strip() if lines else block_text
                is_heading = (
                    len(block_text) <= 60
                    and not block_text.endswith(".")
                    and (block_text.isupper() or block_text.istitle())
                )

                if is_heading:
                    current_heading = first_line
                    b_type = "heading"
                else:
                    b_type = "paragraph"

                sb = SourceBlock.create(
                    page=page_idx,
                    order=block_order,
                    text=block_text,
                    block_type=b_type,
                    heading_context=current_heading,
                    bounding_box=bbox,
                )
                blocks.append(sb)
                block_order += 1

        doc.close()

    except ApiError:
        raise
    except Exception as exc:
        if "encrypted" in str(exc).lower() or "password" in str(exc).lower():
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.") from exc
        logger.error("fitz parsing failed: %s", exc)
        raise ApiError(400, "pdf_parse_failed", "Failed to parse PDF document with this extractor.") from exc

    return blocks


def _parse_pdf_pdfplumber(content: bytes) -> list[SourceBlock]:
    import pdfplumber  # type: ignore[import-untyped]

    blocks: list[SourceBlock] = []

    try:
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            page_count = len(pdf.pages)
            if page_count == 0:
                return []

            for page_idx, page in enumerate(pdf.pages, start=1):
                current_heading: str | None = None
                block_order = 1

                extracted_words = page.extract_words(
                    keep_blank_chars=False,
                    use_text_flow=True,
                )

                grouped_lines = _group_words_into_lines(extracted_words)

                for line_text, bbox, is_heading in grouped_lines:
                    if is_heading:
                        current_heading = line_text
                        b_type = "heading"
                    else:
                        b_type = "paragraph"

                    sb = SourceBlock.create(
                        page=page_idx,
                        order=block_order,
                        text=line_text,
                        block_type=b_type,
                        heading_context=current_heading,
                        bounding_box=bbox,
                    )
                    blocks.append(sb)
                    block_order += 1

    except ApiError:
        raise
    except Exception as exc:
        exc_str = (str(exc) + " " + repr(exc)).lower()
        if "encrypted" in exc_str or "password" in exc_str:
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.") from exc
        logger.error("pdfplumber parsing failed: %s", exc)
        raise ApiError(400, "pdf_parse_failed", "Failed to parse PDF document with this extractor.") from exc

    return blocks


def _group_words_into_lines(
    words: list[dict[str, Any]],
) -> list[tuple[str, tuple[float, float, float, float], bool]]:
    if not words:
        return []

    sorted_words = sorted(words, key=lambda w: (round(w["top"], 1), w["x0"]))

    lines: list[list[dict[str, Any]]] = []
    current_line: list[dict[str, Any]] = []
    last_top: float | None = None

    for word in sorted_words:
        if last_top is None or abs(word["top"] - last_top) <= 3.0:
            current_line.append(word)
            last_top = word["top"]
        else:
            if current_line:
                lines.append(current_line)
            current_line = [word]
            last_top = word["top"]
    if current_line:
        lines.append(current_line)

    result: list[tuple[str, tuple[float, float, float, float], bool]] = []
    for line in lines:
        line_text = " ".join(w["text"] for w in line).strip()
        if not line_text:
            continue
        x0 = min(w["x0"] for w in line)
        top = min(w["top"] for w in line)
        x1 = max(w["x1"] for w in line)
        bottom = max(w["bottom"] for w in line)

        is_heading = (
            len(line_text) <= 60
            and not line_text.endswith(".")
            and (line_text.isupper() or line_text.istitle())
        )
        result.append((line_text, (x0, top, x1, bottom), is_heading))

    return result


def _review_pdf_lines(page: Any) -> list[str]:
    """Separate clear repeated left/right starts; preserve stream order otherwise."""
    positions: list[tuple[float, float, str]] = []

    def visit(text: str, cm: list[float], tm: list[float], _font: Any, _size: float) -> None:
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        if len(lines) != 1 or abs(cm[1]) > 0.01 or abs(cm[2]) > 0.01:
            return
        x = tm[4] * cm[0] + cm[4]
        y = tm[5] * cm[3] + cm[5]
        positions.append((x, y, lines[0]))

    original = (page.extract_text(visitor_text=visit) or "").splitlines()
    fallback = [line.strip() for line in original if line.strip()]
    # If the visitor doesn't account for the whole stream, don't discard any text.
    if " ".join(" ".join(text.split()) for _, _, text in positions) != " ".join(
        " ".join(line.split()) for line in fallback
    ) or len(positions) < 2:
        return fallback
    starts = sorted({round(x) for x, _, _ in positions})
    if len(starts) == 1 and len({round(y) for _, y, _ in positions}) == len(positions):
        return [text for _, _, text in sorted(positions, key=lambda item: -item[1])]
    if len(starts) != 2 or starts[1] - starts[0] < float(page.mediabox.width) * 0.21:
        return fallback
    left, right = ([item for item in positions if round(item[0]) == x] for x in starts)
    aligned = {round(y) for _, y, _ in left} & {round(y) for _, y, _ in right}
    if len(aligned) < 3:
        return fallback
    return [text for column in (left, right) for _, _, text in sorted(column, key=lambda item: -item[1])]


def _parse_pdf_pypdf(content: bytes, *, reading_order: bool = False) -> list[SourceBlock]:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(content))
        if reader.is_encrypted:
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.")

        blocks: list[SourceBlock] = []

        for page_idx, page in enumerate(reader.pages, start=1):
            lines = _review_pdf_lines(page) if reading_order else [
                ln.strip() for ln in (page.extract_text() or "").splitlines() if ln.strip()
            ]

            current_heading: str | None = None
            for order, line in enumerate(lines, start=1):
                is_heading = len(line) <= 60 and not line.endswith(".") and (line.isupper() or line.istitle())
                if is_heading:
                    current_heading = line
                sb = SourceBlock.create(
                    page=page_idx,
                    order=order,
                    text=line,
                    block_type="heading" if is_heading else "paragraph",
                    heading_context=current_heading,
                    bounding_box=None,
                )
                blocks.append(sb)

        return blocks

    except ApiError:
        raise
    except Exception as exc:
        if "encrypted" in str(exc).lower() or "password" in str(exc).lower():
            raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.") from exc
        raise ApiError(400, "pdf_parse_failed", "Failed to parse PDF document with this extractor.") from exc
