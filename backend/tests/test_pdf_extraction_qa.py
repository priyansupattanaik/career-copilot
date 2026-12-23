from __future__ import annotations

import sys
import types

import pytest

from app.core.errors import ApiError
from app.features.document_parsing.extractors import pdf as pdf_extractor
from app.features.document_parsing.parsing.text_extract import _normalize_extracted_text
from app.features.document_parsing.source_blocks import SourceBlock


def _make_block(text: str, *, page: int = 1, order: int = 1) -> SourceBlock:
    return SourceBlock.create(
        page=page,
        order=order,
        text=text,
        block_type="paragraph",
        heading_context=None,
        bounding_box=(0.0, 0.0, 100.0, 10.0),
    )


def _words_from_lines(lines: list[str]) -> list[dict[str, float | str]]:
    words: list[dict[str, float | str]] = []
    for line_idx, line in enumerate(lines):
        top = 10.0 + line_idx * 14.0
        x0 = 10.0
        for token in line.split():
            width = max(len(token) * 5.0, 5.0)
            words.append(
                {
                    "text": token,
                    "x0": x0,
                    "x1": x0 + width,
                    "top": top,
                    "bottom": top + 10.0,
                }
            )
            x0 += width + 4.0
    return words


def _install_fake_pdfplumber(
    monkeypatch: pytest.MonkeyPatch,
    extract_fn,
) -> list[dict[str, object]]:
    calls: list[dict[str, object]] = []

    class FakePage:
        def extract_words(self, **kwargs):
            calls.append(dict(kwargs))
            return extract_fn(**kwargs)

    class FakePDF:
        pages = [FakePage()]

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    fake_module = types.SimpleNamespace(open=lambda _bio: FakePDF())
    monkeypatch.setitem(sys.modules, "pdfplumber", fake_module)
    return calls


# --- P1-2: Space-collapse detection and recovery ---


def test_looks_space_collapsed_detects_latex_collapsed_text() -> None:
    collapsed = [
        _make_block("SoftwareEngineerIIatDatabricks"),
        _make_block("Builtdistributedcachingservicethatreducedlatencyby40%"),
    ]
    assert pdf_extractor._looks_space_collapsed(collapsed) is True


def test_looks_space_collapsed_ignores_clean_resume_with_urls_and_emails() -> None:
    clean = [
        _make_block("Software Engineer II at Databricks"),
        _make_block("Built distributed caching service that reduced latency by 40 percent."),
        _make_block("https://github.com/exampleuser/distributed-caching-benchmark-framework"),
        _make_block("very.long.email.address.for.contact@engineering.example.com"),
    ]
    assert pdf_extractor._looks_space_collapsed(clean) is False


def test_word_boundary_score_prefers_healthy_over_collapsed_and_oversplit() -> None:
    healthy = [_make_block("Software Engineer II at Databricks built distributed services")]
    collapsed = [_make_block("SoftwareEngineerIIatDatabricksbuiltdistributedservices")]
    oversplit = [_make_block("S o f t w a r e E n g i n e e r I I a t D a t a b r i c k s")]

    healthy_score = pdf_extractor._word_boundary_score(healthy)
    assert healthy_score > pdf_extractor._word_boundary_score(collapsed)
    assert healthy_score > pdf_extractor._word_boundary_score(oversplit)


def test_parse_pdf_pdfplumber_keeps_clean_extraction_without_retry_or_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clean_lines = [
        "Software Engineer II at Databricks",
        "Built distributed caching service that reduced p99 latency by 40 percent across clusters.",
    ]
    calls = _install_fake_pdfplumber(monkeypatch, lambda **_kw: _words_from_lines(clean_lines))

    def _should_not_run(_content: bytes):
        raise AssertionError("fallback should not be called for clean extraction")

    monkeypatch.setattr(pdf_extractor, "_try_fitz", _should_not_run)
    monkeypatch.setattr(pdf_extractor, "_parse_pdf_pypdf", _should_not_run)

    blocks = pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")

    assert len(calls) == 1
    assert "x_tolerance" not in calls[0]
    assert [b.text for b in blocks] == clean_lines


def test_parse_pdf_pdfplumber_retries_tighter_x_tolerance_on_collapse(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collapsed_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Builtdistributedcachingservicethatreducedlatencyby40percent",
    ]
    fixed_lines = [
        "Software Engineer II at Databricks",
        "Built distributed caching service that reduced latency by 40 percent",
    ]

    def _extract(**kwargs):
        if kwargs.get("x_tolerance") == 1.5:
            return _words_from_lines(fixed_lines)
        return _words_from_lines(collapsed_lines)

    calls = _install_fake_pdfplumber(monkeypatch, _extract)

    def _should_not_run(_content: bytes):
        raise AssertionError("fallback should not run when tighter x_tolerance fixes collapse")

    monkeypatch.setattr(pdf_extractor, "_try_fitz", _should_not_run)
    monkeypatch.setattr(pdf_extractor, "_parse_pdf_pypdf", _should_not_run)

    blocks = pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")

    assert [c.get("x_tolerance") for c in calls] == [None, 1.5, 1.0]
    assert [b.text for b in blocks] == fixed_lines


def test_parse_pdf_pdfplumber_falls_back_to_pymupdf_when_retries_stay_collapsed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collapsed_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Builtdistributedcachingservicethatreducedlatencyby40percent",
    ]
    fitz_blocks = [
        _make_block("Software Engineer II at Databricks", order=1),
        _make_block("Built distributed caching service that reduced latency by 40 percent", order=2),
    ]
    pypdf_blocks = [
        _make_block("SoftwareEngineerIIatDatabricks", order=1),
        _make_block("Builtdistributedcachingservicethatreducedlatencyby40percent", order=2),
    ]

    _install_fake_pdfplumber(monkeypatch, lambda **_kw: _words_from_lines(collapsed_lines))
    monkeypatch.setattr(pdf_extractor, "_try_fitz", lambda _content: fitz_blocks)
    monkeypatch.setattr(pdf_extractor, "_parse_pdf_pypdf", lambda _content: pypdf_blocks)

    blocks = pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")

    assert blocks == fitz_blocks


def test_parse_pdf_pdfplumber_falls_back_to_pypdf_when_pymupdf_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collapsed_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Builtdistributedcachingservicethatreducedlatencyby40percent",
    ]
    pypdf_blocks = [
        _make_block("Software Engineer II at Databricks", order=1),
        _make_block("Built distributed caching service that reduced latency by 40 percent", order=2),
    ]

    _install_fake_pdfplumber(monkeypatch, lambda **_kw: _words_from_lines(collapsed_lines))

    def _missing_fitz(_content: bytes):
        raise ImportError("fitz not installed")

    monkeypatch.setattr(pdf_extractor, "_try_fitz", _missing_fitz)
    monkeypatch.setattr(pdf_extractor, "_parse_pdf_pypdf", lambda _content: pypdf_blocks)

    blocks = pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")

    assert blocks == pypdf_blocks


def test_parse_pdf_pdfplumber_rejects_fallback_that_drops_most_text(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collapsed_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Builtdistributedcachingservicethatreducedlatencyby40percent",
    ]
    truncated_blocks = [_make_block("Short text")]

    _install_fake_pdfplumber(monkeypatch, lambda **_kw: _words_from_lines(collapsed_lines))
    monkeypatch.setattr(pdf_extractor, "_try_fitz", lambda _content: truncated_blocks)
    monkeypatch.setattr(pdf_extractor, "_parse_pdf_pypdf", lambda _content: [])

    blocks = pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")

    assert [b.text for b in blocks] == collapsed_lines


def test_parse_pdf_pdfplumber_propagates_encrypted_pdf_from_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collapsed_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Builtdistributedcachingservicethatreducedlatencyby40percent",
    ]
    _install_fake_pdfplumber(monkeypatch, lambda **_kw: _words_from_lines(collapsed_lines))

    def _encrypted(_content: bytes):
        raise ApiError(400, "encrypted_pdf", "Password-protected PDFs are not supported.")

    monkeypatch.setattr(pdf_extractor, "_try_fitz", _encrypted)

    with pytest.raises(ApiError) as exc_info:
        pdf_extractor._parse_pdf_pdfplumber(b"%PDF-fake")
    assert exc_info.value.code == "encrypted_pdf"


# --- P2-4: PUA and CID placeholder normalization ---


def test_normalize_strips_pua_ranges_without_merging_words_or_breaking_newlines() -> None:
    raw = (
        "Jane Doe\n"
        "\ue000Email\uf0e0jane@example.com\uf095555-0100\n"
        "Skills \U000f0000 Python \U000ffffd SQL \U00100000 Go \U0010fffd Rust"
    )
    assert _normalize_extracted_text(raw) == (
        "Jane Doe\n"
        "Email jane@example.com 555-0100\n"
        "Skills Python SQL Go Rust"
    )


def test_normalize_strips_cid_placeholders_case_insensitively() -> None:
    raw = "Senior(cid:127)Software   (CID:42)  Engineer\n(cid:10)Built distributed systems (cid:9)"
    assert _normalize_extracted_text(raw) == (
        "Senior Software Engineer\n"
        "Built distributed systems"
    )


def test_normalize_preserves_normal_text_and_soft_hyphen_handling() -> None:
    raw = "\ufeffLed cross-\u00adfunctional team\r\n\r\n• Improved reliability to 99.99%"
    assert _normalize_extracted_text(raw) == (
        "Led cross-functional team\n\n"
        "• Improved reliability to 99.99%"
    )
