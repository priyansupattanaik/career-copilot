from __future__ import annotations

import asyncio

from app.features.document_parsing.parsing.llm_sections import (
    extract_sections_enriched,
    extract_sections_structural,
)
from app.features.document_parsing.parsing.sections import (
    HEADING_ALIASES,
    canonical_section_key,
    extract_sections,
    match_section_heading,
)
from app.features.document_parsing.service import extract_skill_candidates


def test_canonical_section_aliases_cover_expected_resume_headings() -> None:
    expected = {
        "Summary": "summary",
        "Profile": "summary",
        "Summary / Profile": "summary",
        "Experience": "experience",
        "Work History": "experience",
        "Education": "education",
        "Skills": "skills",
        "Skills / Technologies": "skills",
        "Projects": "projects",
        "Certifications": "certifications",
        "Awards": "awards",
        "Awards & Honors": "awards",
        "Publications": "publications",
        "Languages": "languages",
        "Volunteer": "volunteer",
        "Volunteer / Leadership": "volunteer",
        "References": "references",
    }
    for heading, canonical in expected.items():
        assert canonical in HEADING_ALIASES
        assert canonical_section_key(heading) == canonical
        assert match_section_heading(heading) == canonical


def test_match_section_heading_rejects_bogus_latex_and_cv_lines() -> None:
    bogus_lines = [
        "SoftwareEngineerIIatDatabricks",
        "Databricks | Software Engineer II | App Platform Team | September 2023 – Present",
        "databricks_softwareengineer_ii_appplatformteam_september2023_present",
        "ISBN",
        "ISBN: 978-0-13-468599-1",
        "Acme Corp — Senior Backend Engineer (2021 - 2024)",
        "Experience: Built distributed ingestion pipelines handling 10M events per second",
        "This Line Clearly Has Too Many Words To Be A Heading",
        "A" * 45,
        "2021 - 2023",
    ]
    for line in bogus_lines:
        assert match_section_heading(line) is None, f"Should reject heading: {line!r}"


def test_extract_sections_keeps_latex_role_lines_and_isbn_inside_sections() -> None:
    latex_resume = """
Satvik Sharma
satvik@example.com | github.com/satvik

Summary / Profile
Distributed systems engineer building high-throughput data platforms.

Experience
SoftwareEngineerIIatDatabricks
Databricks | Software Engineer II | App Platform Team | September 2023 – Present
- Reduced p99 latency by 42% across control-plane RPCs.
databricks_softwareengineer_ii_appplatformteam_september2023_present

Publications
Distributed Consensus in Practice, O'Reilly Media
ISBN
ISBN: 978-0-13-468599-1

Awards & Honors
Best Paper Award, VLDB 2023

Volunteer / Leadership
Mentor, Open Source Fellowship

References
Available upon request.
"""
    result = extract_sections(latex_resume)
    sections = result["sections"]

    assert "summary" in sections
    assert "experience" in sections
    assert "publications" in sections
    assert "awards" in sections
    assert "volunteer" in sections
    assert "references" in sections

    forbidden_keys = {
        "softwareengineeriiatdatabricks",
        "databricks_softwareengineer_ii_appplatformteam_september2023_present",
        "isbn",
    }
    assert forbidden_keys.isdisjoint(sections.keys())

    experience_blob = "\n".join(sections["experience"])
    assert "SoftwareEngineerIIatDatabricks" in experience_blob
    assert "Reduced p99 latency by 42%" in experience_blob

    publications_blob = "\n".join(sections["publications"])
    assert "ISBN: 978-0-13-468599-1" in publications_blob


def test_extract_sections_does_not_promote_colon_prose_to_heading() -> None:
    academic_cv = """
Jane Doe

Education
PhD in Computer Science, MIT
Thesis: Scalable Optimization Algorithms for High-Dimensional Statistical Learning Models
"""
    result = extract_sections(academic_cv)
    sections = result["sections"]
    assert "education" in sections
    assert "thesis" not in sections
    assert any("Scalable Optimization Algorithms" in item for item in sections["education"])


def test_extract_sections_enriched_delegates_to_tightened_heuristics() -> None:
    snippet = """
Satvik Sharma
satvik@example.com

Summary / Profile
Distributed systems engineer.

Work History
SoftwareEngineerIIatDatabricks
Databricks | Software Engineer II | September 2023 – Present
2021 - 2023
- Scaled control-plane RPCs.

Publications
Distributed Systems Book
ISBN 978-0-13-468599-1
ISBN: 978-0-13-468599-1
"""
    structural = extract_sections_structural(snippet)
    enriched = asyncio.run(extract_sections_enriched(snippet, prefer_llm=False))
    assert enriched == structural
    sections = enriched["sections"]

    assert "summary" in sections
    assert "experience" in sections
    assert "publications" in sections
    assert "softwareengineeriiatdatabricks" not in sections
    assert "isbn" not in sections
    assert "work_history" not in sections
    assert not any("2023" in key or "2021" in key for key in sections)
    assert any("SoftwareEngineerIIatDatabricks" in item for item in sections["experience"])
    assert any("ISBN" in item for item in sections["publications"])


def test_extract_skill_candidates_rejects_sqli_html_control_and_long_noise() -> None:
    noisy_inputs = [
        "' OR '1'='1",
        "Skills: ' OR '1'='1",
        "<script>alert('xss')</script>",
        "Skills: <b>Python</b>; admin'--",
        "Skills: Python\x00SQL",
        "Skills: foo=bar; a<b; c>d; \"quoted\"",
        "Skills: this is a very long sentence describing an entire project architecture",
        "Skills: " + "x" * 45,
    ]
    for raw in noisy_inputs:
        got = extract_skill_candidates(raw, allow_bare_short_lines=True)
        for token in got:
            assert "'" not in token
            assert '"' not in token
            assert "<" not in token
            assert ">" not in token
            assert ";" not in token
            assert "=" not in token
            assert "--" not in token
            assert len(token) <= 40
            assert len(token.split()) <= 4

    assert extract_skill_candidates("' OR '1'='1", allow_bare_short_lines=True) == []
    assert extract_skill_candidates("Skills: ' OR '1'='1") == []
    assert extract_skill_candidates("Skills: Python; DROP TABLE users;--") == []
    assert extract_skill_candidates("Skills: SQL'; DROP TABLE users; --") == []
    assert extract_skill_candidates("<script>alert('xss')</script>", allow_bare_short_lines=True) == []


def test_extract_skill_candidates_strips_filler_prose_and_splits_clauses() -> None:
    assert extract_skill_candidates("Proficient in SQL and R") == ["SQL", "R"]
    assert extract_skill_candidates("with working experience in Python") == ["Python"]
    assert extract_skill_candidates("Strong in Kubernetes, Docker, and Go.") == [
        "Kubernetes",
        "Docker",
        "Go",
    ]
    assert extract_skill_candidates(
        "Skills: Proficient in SQL and R, experience with Python or Java | C++ / C#"
    ) == ["SQL", "R", "Python", "Java", "C++", "C#"]
    assert extract_skill_candidates("Skills: Python; SQL; Node.js; Scikit-learn") == [
        "Python",
        "SQL",
        "Node.js",
        "Scikit-learn",
    ]


def test_extract_skill_candidates_deduplicates_case_insensitively() -> None:
    got = extract_skill_candidates("Skills: Python, python, SQL, sql, React.js, react.js")
    assert got == ["Python", "SQL", "React.js"]


def test_extract_skill_candidates_ignores_unlabeled_prose_without_delimiters() -> None:
    assert extract_skill_candidates("Built scalable services and APIs") == []
