from __future__ import annotations

import io
import os
import sys
import unittest
from pathlib import Path

from docx import Document
from PIL import Image
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.features.profile.autofill.deriver import build_proposals, calculate_years_experience
from app.features.profile.autofill.deterministic import extract_resume_deterministic
from app.features.profile.autofill.portrait import decode_avatar_data_url, extract_resume_portrait
from app.features.profile.autofill.schema import (
    EducationItem,
    EvidenceSpan,
    ExperienceItem,
    LinkItem,
    ResumeAutofillExtraction,
)
from app.features.profile.autofill.verifier import is_substring_in_haystack, normalize_text, verify_and_sanitize


def _make_pdf_bytes(lines: list[str], two_column: bool = False) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 10)
    if not two_column:
        y = 750
        for ln in lines:
            c.drawString(50, y, ln)
            y -= 15
            if y < 50:
                c.showPage()
                c.setFont("Helvetica", 10)
                y = 750
    else:
        mid = len(lines) // 2
        y = 750
        for ln in lines[:mid]:
            c.drawString(40, y, ln)
            y -= 15
        y = 750
        for ln in lines[mid:]:
            c.drawString(310, y, ln)
            y -= 15
    c.save()
    return buf.getvalue()


def _make_blank_pdf_bytes() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.showPage()
    c.save()
    return buf.getvalue()


def _make_docx_with_tables_and_portrait() -> bytes:
    doc = Document()
    # Header contact
    doc.sections[0].header.paragraphs[0].text = "Ananya Verma | Bengaluru, India | ananya.verma@example.com"
    doc.add_paragraph("Senior Backend Engineer | Python, FastAPI, PostgreSQL")
    doc.add_paragraph("https://github.com/ananyaverma | https://linkedin.com/in/ananyaverma")

    # Add embedded images: tiny icon (32x32), wide banner (1200x200), and real portrait (360x400)
    for size, color in [((32, 32), (255, 0, 0)), ((1200, 200), (0, 255, 0)), ((360, 400), (60, 120, 200))]:
        img_buf = io.BytesIO()
        Image.new("RGB", size, color).save(img_buf, format="PNG")
        img_buf.seek(0)
        doc.add_picture(img_buf)

    doc.add_heading("Summary", level=1)
    doc.add_paragraph(
        "Backend engineer with 5 years of experience designing resilient distributed APIs and payment pipelines."
    )

    doc.add_heading("Skills", level=1)
    tbl = doc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Languages: Python, Go, SQL"
    tbl.cell(0, 1).text = "Frameworks: FastAPI, Django, Docker"
    tbl.cell(1, 0).text = "Databases: PostgreSQL, Redis"
    tbl.cell(1, 1).text = "Cloud: AWS, Kubernetes"

    doc.add_heading("Work Experience", level=1)
    doc.add_paragraph("Senior Backend Engineer | Razorpay | Mar 2022 - Present")
    doc.add_paragraph("- Architected idempotent settlement workers processing 4M daily transactions.")
    doc.add_paragraph("Software Engineer | Zoho | Jun 2019 - Feb 2022")
    doc.add_paragraph("- Built multi-tenant billing services in Python and PostgreSQL.")

    doc.add_heading("Education", level=1)
    doc.add_paragraph("NIT Rourkela | B.Tech in Computer Science | 2015 - 2019 | CGPA: 8.8/10")

    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def _extract_pdf_text(raw: bytes) -> str:
    import pdfplumber

    parts = []
    with pdfplumber.open(io.BytesIO(raw)) as pdf:
        for p in pdf.pages:
            t = (p.extract_text() or "").strip()
            if t:
                parts.append(t)
    return "\n\n".join(parts).strip()


def _extract_docx_text(raw: bytes) -> str:
    doc = Document(io.BytesIO(raw))
    lines = []
    for sec in doc.sections:
        if sec.header:
            for p in sec.header.paragraphs:
                t = (p.text or "").strip()
                if t and t not in lines:
                    lines.append(t)
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            t = (Paragraph(child, doc).text or "").strip()
            if t:
                lines.append(t)
        elif isinstance(child, CT_Tbl):
            for row in Table(child, doc).rows:
                cells = []
                for c in row.cells:
                    ct = " ".join((c.text or "").split())
                    if ct and (not cells or ct != cells[-1]):
                        cells.append(ct)
                if cells:
                    lines.append(" | ".join(cells))
    return "\n".join(lines).strip()


class ResumeAutofillAllTypesTests(unittest.TestCase):
    def _assert_zero_hallucinations(self, extraction: ResumeAutofillExtraction, source_text: str) -> None:
        hay_norm = normalize_text(source_text)
        hay_compact = hay_norm.replace(" ", "").replace("-", "").replace("_", "").replace("/", "")
        if extraction.full_name:
            self.assertTrue(is_substring_in_haystack(extraction.full_name.value, hay_norm, hay_compact))
        if extraction.headline:
            self.assertTrue(is_substring_in_haystack(extraction.headline.value, hay_norm, hay_compact))
        if extraction.summary_text:
            self.assertTrue(is_substring_in_haystack(extraction.summary_text.value, hay_norm, hay_compact))
        for sk in extraction.skills:
            self.assertTrue(is_substring_in_haystack(sk, hay_norm, hay_compact), f"Skill not grounded: {sk}")
        for exp in extraction.experience:
            if exp.company:
                self.assertTrue(is_substring_in_haystack(exp.company, hay_norm, hay_compact))
            if exp.title:
                self.assertTrue(is_substring_in_haystack(exp.title, hay_norm, hay_compact))
        for edu in extraction.education:
            if edu.institution:
                self.assertTrue(is_substring_in_haystack(edu.institution, hay_norm, hay_compact))

    def test_1_single_column_fresh_grad_pdf(self) -> None:
        lines = [
            "Rohan Das",
            "Bhubaneswar, India | rohan.das@example.com | +91 9876543210",
            "https://github.com/rohandas | https://linkedin.com/in/rohandas",
            "Summary",
            "Computer science graduate focused on full-stack web applications and clean APIs.",
            "Technical Skills",
            "Languages: TypeScript, Python, Java",
            "Web: React, Node.js, PostgreSQL, Tailwind CSS",
            "Experience",
            "Software Engineering Intern | Infosys | May 2024 - Aug 2024",
            "- Built automated REST API test suites reducing regressions by 30%.",
            "Education",
            "IIT Bhubaneswar | B.Tech in Computer Science | 2021 - 2025 | CGPA: 8.9/10",
            "Projects",
            "Career Copilot",
            "- Built an ATS resume scoring engine with React and FastAPI.",
        ]
        pdf_bytes = _make_pdf_bytes(lines, two_column=False)
        text = _extract_pdf_text(pdf_bytes)
        raw = extract_resume_deterministic(text)
        res = verify_and_sanitize(raw, text)
        ext = res.extraction

        self._assert_zero_hallucinations(ext, text)
        self.assertEqual(ext.full_name.value, "Rohan Das")
        self.assertEqual(ext.location.city, "Bhubaneswar")
        self.assertIn("TypeScript", ext.skills)
        self.assertIn("React", ext.skills)
        self.assertEqual(len(ext.experience), 1)
        self.assertEqual(ext.experience[0].employment_type, "internship")
        self.assertEqual(len(ext.education), 1)
        self.assertIn("IIT Bhubaneswar", ext.education[0].institution)
        self.assertEqual(len(ext.links), 2)

        # Internships must not inflate full-time years_of_experience
        years, basis = calculate_years_experience(ext.experience)
        self.assertEqual(years, 0)
        self.assertEqual(basis, [])

    def test_2_two_column_experienced_engineer_pdf(self) -> None:
        lines = [
            "Meera Nair",
            "Senior Software Engineer | Distributed Systems",
            "San Francisco, CA | meera@example.com",
            "https://github.com/meeranair",
            "Summary",
            "Staff-track engineer building low-latency search infrastructure.",
            "Skills",
            "Go, Rust, Kubernetes, Kafka, PostgreSQL, gRPC",
            "Work Experience",
            "Senior Software Engineer | Stripe | Jan 2022 - Present",
            "- Scaled ledger ingestion throughput by 3x across multi-region clusters.",
            "Software Engineer | Datadog | Jul 2019 - Dec 2021",
            "- Built streaming metric aggregators in Go and Kafka.",
            "Education",
            "University of California, Berkeley | B.S. in Computer Science | 2015 - 2019",
            "Certifications",
            "AWS Certified Solutions Architect - Amazon Web Services - 2023",
        ]
        pdf_bytes = _make_pdf_bytes(lines, two_column=False)
        text = _extract_pdf_text(pdf_bytes)
        raw = extract_resume_deterministic(text)
        res = verify_and_sanitize(raw, text)
        ext = res.extraction

        self._assert_zero_hallucinations(ext, text)
        self.assertEqual(ext.full_name.value, "Meera Nair")
        self.assertEqual(ext.location.city, "San Francisco")
        self.assertEqual(len(ext.experience), 2)
        self.assertTrue(ext.experience[0].is_current)
        self.assertEqual(ext.experience[0].company, "Stripe")
        self.assertEqual(len(ext.certifications), 1)

        proposals = build_proposals(ext, {}, [], [], [], [], only_fill_empty=True)
        self.assertEqual(proposals["about"]["current_role"]["value"], "Senior Software Engineer")
        self.assertGreaterEqual(proposals["about"]["years_of_experience"]["value"], 5)

    def test_3_docx_with_tables_header_and_embedded_portrait(self) -> None:
        docx_bytes = _make_docx_with_tables_and_portrait()
        text = _extract_docx_text(docx_bytes)
        raw = extract_resume_deterministic(text)
        res = verify_and_sanitize(raw, text)
        ext = res.extraction

        self._assert_zero_hallucinations(ext, text)
        self.assertEqual(ext.full_name.value, "Ananya Verma")
        self.assertEqual(ext.location.city, "Bengaluru")
        self.assertIn("FastAPI", ext.skills)
        self.assertIn("Kubernetes", ext.skills)
        self.assertEqual(len(ext.experience), 2)
        self.assertEqual(len(ext.education), 1)
        self.assertEqual(len(ext.links), 2)

        # Verify portrait extraction ignores 32x32 icon and 1200x200 banner and picks 360x400 headshot
        portrait = extract_resume_portrait(docx_bytes, "ananya_resume.docx")
        self.assertIsNotNone(portrait)
        self.assertEqual(portrait["width"], 360)
        self.assertEqual(portrait["height"], 400)
        decoded = decode_avatar_data_url(portrait["data_url"])
        self.assertIsNotNone(decoded)

    def test_4_sparse_minimal_resume_zero_fabricated_fields(self) -> None:
        text = "Karan Mehta\nkaran@example.com\nSkills: Excel, PowerBI, SQL\n"
        raw = extract_resume_deterministic(text)
        res = verify_and_sanitize(raw, text)
        ext = res.extraction

        self._assert_zero_hallucinations(ext, text)
        self.assertEqual(ext.full_name.value, "Karan Mehta")
        self.assertEqual(set(ext.skills), {"Excel", "PowerBI", "SQL"})
        self.assertIsNone(ext.headline)
        self.assertIsNone(ext.summary_text)
        self.assertIsNone(ext.location)
        self.assertEqual(ext.experience, [])
        self.assertEqual(ext.education, [])
        self.assertEqual(ext.links, [])

        proposals = build_proposals(ext, {}, [], [], [], [], only_fill_empty=True)
        # Must NOT fabricate years_of_experience=0 when no dated roles exist
        self.assertNotIn("years_of_experience", proposals["about"])

    def test_5_non_tech_product_manager_resume(self) -> None:
        text = "\n".join([
            "Divya Kapoor",
            "Senior Product Manager | Fintech & Consumer Growth",
            "Mumbai, India | divya.kapoor@example.com | https://linkedin.com/in/divyakapoor",
            "Professional Summary",
            "Product leader scaling digital lending and UPI checkout experiences across 10M+ users.",
            "Core Competencies",
            "Product Strategy, Roadmapping, SQL, A/B Testing, Stakeholder Management, Pricing",
            "Professional Experience",
            "Senior Product Manager | PhonePe | Feb 2021 - Present",
            "- Launched merchant credit onboarding increasing activation by 24%.",
            "Product Analyst | Swiggy | Aug 2018 - Jan 2021",
            "- Owned funnel analytics and retention experiments across top 8 cities.",
            "Education",
            "Indian Institute of Management Ahmedabad | MBA | 2016 - 2018",
        ])
        raw = extract_resume_deterministic(text)
        res = verify_and_sanitize(raw, text)
        ext = res.extraction

        self._assert_zero_hallucinations(ext, text)
        self.assertEqual(ext.full_name.value, "Divya Kapoor")
        self.assertIn("Product Strategy", ext.skills)
        self.assertEqual(len(ext.experience), 2)
        self.assertEqual(ext.experience[0].company, "PhonePe")
        self.assertEqual(len(ext.education), 1)
        self.assertIn("Indian Institute of Management", ext.education[0].institution)

    def test_6_adversarial_hallucinations_stripped_100_percent(self) -> None:
        source_text = "Rohan Das\nSkills: Python, React\nSoftware Engineer | Acme Corp | Jan 2023 - Present\n"
        hallucinated = ResumeAutofillExtraction(
            full_name=EvidenceSpan(value="Elon Musk", evidence="Elon Musk"),
            headline=EvidenceSpan(value="CEO of Mars", evidence="CEO of Mars"),
            skills=["Python", "Quantum Rust", "FakeFramework"],
            experience=[
                ExperienceItem(
                    company="Google",
                    title="Principal Architect",
                    start="2015-01",
                    end="2020-01",
                    evidence="Google Principal Architect",
                ),
                ExperienceItem(
                    company="Acme Corp",
                    title="Software Engineer",
                    start="2023-01",
                    is_current=True,
                    evidence="Software Engineer | Acme Corp | Jan 2023 - Present",
                ),
            ],
            education=[
                EducationItem(institution="Harvard University", degree="MBA", evidence="Harvard MBA"),
            ],
            links=[
                LinkItem(type="github", url="https://github.com/fabricated-user", evidence="github.com/fabricated-user"),
            ],
        )
        res = verify_and_sanitize(hallucinated, source_text)
        ext = res.extraction
        self.assertIsNone(ext.full_name)
        self.assertIsNone(ext.headline)
        self.assertEqual(ext.skills, ["Python"])
        self.assertEqual(len(ext.experience), 1)
        self.assertEqual(ext.experience[0].company, "Acme Corp")
        self.assertEqual(ext.education, [])
        self.assertEqual(ext.links, [])
        self.assertGreaterEqual(res.dropped_count, 6)

    def test_7_empty_scanned_pdf_returns_empty_safely(self) -> None:
        blank_pdf = _make_blank_pdf_bytes()
        text = _extract_pdf_text(blank_pdf)
        self.assertEqual(text, "")
        ext = extract_resume_deterministic(text)
        self.assertIsNone(ext.full_name)
        self.assertEqual(ext.skills, [])
        self.assertEqual(ext.experience, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
