"""Phase 4: explicit extractor policy, extraction metadata and review states."""

from __future__ import annotations

import io

from reportlab.pdfgen.canvas import Canvas

from app.core.config import Settings
from app.features.document_parsing.extractors import selection
from app.features.document_parsing.extractors.pdf import parse_pdf_reviewed, parse_pdf_with_backend
from app.features.document_parsing.parsing.sections import resume_review_state, reviewable_resume_sections


def _pdf(lines: list[str]) -> bytes:
    buffer = io.BytesIO()
    canvas = Canvas(buffer)
    y = 760
    for line in lines:
        canvas.drawString(72, y, line)
        y -= 18
    canvas.save()
    return buffer.getvalue()


RESUME = [
    "Alex Fixture",
    "alex@example.test",
    "",
    "EXPERIENCE",
    "Built services with Python and Docker.",
    "",
    "EDUCATION",
    "BSc Computer Science",
    "",
    "SKILLS",
    "Python, JavaScript, Docker",
]


def test_default_reviewed_policy_keeps_phase_three_backend() -> None:
    """A review of an already-confirmed-source deployment must not change silently."""
    assert selection.resolve_policy(None) == "auto"
    assert selection.reviewed_order("auto") == ["pypdf"]
    assert selection.reviewed_order("pypdf") == ["pypdf"]
    assert Settings.model_fields["pdf_review_extractor"].default == "pypdf"
    assert Settings.model_fields["pdf_extractor"].default == "auto"


def test_unavailable_named_backend_falls_back_to_pypdf_and_reports_truthfully() -> None:
    available = selection.availability_snapshot()
    if available["pdfplumber"]:
        order = selection.reviewed_order("pdfplumber")
        assert order[0] == "pdfplumber" and order[-1] == "pypdf"
    else:  # pragma: no cover - depends on the local extra being installed
        assert selection.reviewed_order("pdfplumber") == ["pypdf"]
    assert selection.resolve_policy("nonsense") == "auto"


def test_plain_extraction_reports_which_backend_actually_ran() -> None:
    blocks, backend = parse_pdf_with_backend(_pdf(RESUME), policy="pypdf")
    assert backend == "pypdf"
    assert any("Python" in block.text for block in blocks)


def test_reviewed_extraction_reports_backend_and_keeps_text() -> None:
    blocks, backend = parse_pdf_reviewed(_pdf(RESUME), policy="pypdf")
    text = "\n".join(block.text for block in blocks)
    assert backend == "pypdf"
    assert "Python, JavaScript, Docker" in text
    assert "BSc Computer Science" in text


def test_review_state_is_truthful_about_unestablished_ownership() -> None:
    unrecognized = reviewable_resume_sections("Some prose line\nAnother prose line\nThird line here")
    assert resume_review_state(unrecognized)["state"] == "section_ownership_unrecognized"

    dominated = reviewable_resume_sections(
        "PROJECTS\n" + "\n".join(f"project line {index}" for index in range(8))
    )
    state = resume_review_state(dominated)
    assert state["state"] == "section_ownership_requires_review"
    assert state["warnings"]

    healthy = reviewable_resume_sections(
        "EXPERIENCE\nBuilt a Python service.\nEDUCATION\nBSc Computer Science\nSKILLS\nPython, Docker"
    )
    assert resume_review_state(healthy)["state"] == "reviewed_structure_available"

    assert resume_review_state({})["state"] == "no_content"
