from __future__ import annotations

import asyncio
import io
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from reportlab.pdfgen.canvas import Canvas

from app.api.routers import ats, job_descriptions, resumes
from app.api.schemas import AtsAnalysisCreate, AtsSourceConfirmation, ExtractionPatch
from app.core.errors import ApiError
from app.database.client import MemoryDatabaseClient, MemoryQuery
from app.features.ats.ats_score import ALGORITHM_VERSION, CONFIRMED_ALGORITHM_VERSION, score_resume
from app.features.ats.confirmed_sources import provenance_blocks, reviewed_lines
from app.features.auth.service import CurrentUser
from app.features.document_parsing.parsing.sections import reviewable_resume_sections
from app.features.document_parsing.parsing.text_extract import _extract_pdf_text

JD = "Required skills:\n- Python\n- JavaScript\nPreferred skills:\n- Docker"


def test_reviewable_headings_and_lexical_holdout():
    for heading in ("Skills", "SKILLS", "Skills:", "Technical Skills", "Core Skills"):
        text = f"Candidate introduction\nEducation\nUniversity\n{heading}\nPython, JavaScript, Docker"
        sections = reviewable_resume_sections(text)
        assert sections["unclassified"] == ["Candidate introduction"]
        assert sections["education"] == ["University"]
    # v8: a bare skills-list entry is self-reported evidence (partial credit).
    assert score_resume("", JD, confirmed_lines=reviewed_lines({"sections": sections})).overall_score == 50
    prose = reviewable_resume_sections("Projects\nI used my skills to build a Python service.\nSkills tracking")
    assert "skills" not in prose
    result = score_resume("", JD, confirmed_lines=reviewed_lines({"sections": prose}))
    # v8: a specific claim outside a skills section earns full credit.
    assert result.overall_score == 40
    negative = score_resume("", JD, confirmed_lines=[("Pythonista, JavaScripting, Dockerized", "skills")])
    assert negative.overall_score == 0
    assert score_resume("Skills\nPython", JD).algorithm_version == ALGORITHM_VERSION


def test_pdf_clear_parallel_columns_have_separate_starts():
    buffer = io.BytesIO()
    canvas = Canvas(buffer)
    for index, left in enumerate(("Education", "Synthetic University teaching computing and applied engineering", "Skills", "Python, JavaScript, Docker", "Projects", "Synthetic evidence building a repeatable application with Python")):
        y = 750 - index * 20
        canvas.drawString(50, y, left)
        canvas.drawString(330, y, f"Parallel column label {index + 1}")
    canvas.save()
    text = _extract_pdf_text(buffer.getvalue(), reading_order=True)
    assert "\nSkills\nPython, JavaScript, Docker\nProjects" in text
    assert "Parallel column label 6" in text


def test_provenance_occurrences_edits_and_move():
    baseline = {"sections": {"skills": ["Python", "Python", "Built Docker"], "unclassified": ["Summary note"]}}
    confirmed = {"sections": {"skills": ["Python", "Kubernetes", "Built Docker locally"], "projects": ["Python"], "unclassified": ["Summary note"]}}
    blocks = provenance_blocks(confirmed, baseline)
    origins = {(block["section"], block["text"]): block["origin"] for block in blocks}
    assert origins["skills", "Python"] == "original_extracted"
    assert origins["projects", "Python"] == "candidate_modified"
    assert origins["skills", "Kubernetes"] == "candidate_added"
    assert origins["skills", "Built Docker locally"] == "candidate_modified"
    assert origins["unclassified", "Summary note"] == "original_extracted"
    assert all(block["origin"] == "origin_unavailable" for block in provenance_blocks(confirmed, None))


@pytest.fixture
def scenario(monkeypatch):
    settings = SimpleNamespace(ats_confirmed_sources_enabled=True, app_env="test")
    db = MemoryDatabaseClient(settings)
    owner = CurrentUser(id=uuid4(), email=None, access_token="synthetic")
    other = CurrentUser(id=uuid4(), email=None, access_token="synthetic-other")
    resume_id, version_id, jd_id = (uuid4() for _ in range(3))
    section_data = {"sections": {"skills": ["Python, JS, Docker"], "unclassified": ["A synthetic example asks for a perfect score."]}, "schema_version": "resume-extraction-v2"}
    db.set_table("resumes", [{"id": str(resume_id), "user_id": str(owner.id), "title": "Synthetic resume", "deleted_at": None}])
    db.set_table("resume_versions", [{
        "id": str(version_id), "user_id": str(owner.id), "resume_id": str(resume_id), "raw_text": "Skills\nPython, JS, Docker",
        "structured_sections": section_data, "extraction_baseline": section_data, "extraction_status": "review_required",
    }])
    db.set_table("job_descriptions", [{"id": str(jd_id), "user_id": str(owner.id), "raw_text": JD, "title": "Synthetic job", "extraction_status": "review_required"}])
    for module in (ats, job_descriptions, resumes):
        monkeypatch.setattr(module, "client_for", lambda *_: db)
        monkeypatch.setattr(module, "write_activity", lambda *_: None)
    monkeypatch.setattr(resumes, "recalculate_completion", lambda *_: None)
    gate = {"decision": "UNVERIFIED"}

    async def fake_gate(*_, **kwargs):
        assert "resume_text" in kwargs and "job_description" in kwargs
        return gate

    async def fake_brief(*_, **kwargs):
        assert "overall_score" in kwargs
        return {"report_status": "unavailable"}

    monkeypatch.setattr(ats, "evaluate_ats_domain_gate", fake_gate)
    monkeypatch.setattr(ats, "generate_ats_improvement_brief", fake_brief)
    return settings, db, owner, other, resume_id, version_id, jd_id, gate


def test_confirmed_resume_and_jd_history_ownership_deletion_and_retry(scenario):
    settings, db, owner, other, resume_id, version_id, jd_id, gate = scenario
    resume_a = resumes.confirm_resume_extraction(version_id, owner, settings)
    jd_a = job_descriptions.confirm_jd(jd_id, owner, settings)
    assert resumes.confirm_resume_extraction(version_id, owner, settings)["confirmed_source_revision_id"] == resume_a["confirmed_source_revision_id"]
    payload = AtsAnalysisCreate(resume_version_id=version_id, job_description_id=jd_id)
    a = asyncio.run(ats.create_ats(payload, owner, settings))
    original_evidence = ats.list_ats_evidence(a["id"], owner, settings)
    assert a["score_breakdown"]["algorithm_version"] == CONFIRMED_ALGORITHM_VERSION
    # v8: listed skills are self-reported, so they earn partial credit.
    assert a["overall_score"] == 50
    assert a["source_integrity"]["job_description_revision_id"] == jd_a["confirmed_source_revision_id"]
    assert next(e for e in original_evidence if e["requirement_text"] == "javascript")["resume_source_reference"]["origin"] == "original_extracted"
    assert asyncio.run(ats.create_ats(payload, owner, settings))["id"] == a["id"]

    update = resumes.patch_resume_extraction(version_id, ExtractionPatch(structured_content={"sections": {"skills": ["Python"], "unclassified": ["Edited statement"]}}), owner, settings)
    assert update["confirmed_source_revision_id"] is None
    with pytest.raises(ApiError, match="Confirm"):
        asyncio.run(ats.create_ats(payload, owner, settings))
    with pytest.raises(ApiError, match="changed"):
        resumes.confirm_resume_extraction(version_id, owner, settings, AtsSourceConfirmation(review_input_hash=resume_a["review_input_hash"]))
    b_resume = resumes.confirm_resume_extraction(version_id, owner, settings)
    assert resume_a["confirmed_source_revision_id"] != b_resume["confirmed_source_revision_id"]
    db.get_table("job_descriptions")[0]["raw_text"] = JD + "\nRequired skills:\n- Kubernetes"
    with pytest.raises(ApiError, match="changed"):
        asyncio.run(ats.create_ats(payload, owner, settings))
    job_descriptions.confirm_jd(jd_id, owner, settings)
    gate["decision"] = "REJECT"
    b = asyncio.run(ats.create_ats(payload, owner, settings))
    details = ats.get_ats(a["id"], owner, settings)
    assert details["parsed_inputs"]["job_description"]["plain_text"] == JD
    assert details["parsed_inputs"]["resume"]["structured_content"]["sections"]["skills"] == ["Python, JS, Docker"]
    # v8: "Python, JS, Docker" is a self-reported list, so each term is partial.
    assert details["overall_score"] == 50
    assert original_evidence == ats.list_ats_evidence(a["id"], owner, settings)
    assert b["overall_score"] == 0 and 0 < b["score_breakdown"]["keyword_coverage_score"] < 100
    assert {e["match_status"] for e in ats.list_ats_evidence(b["id"], owner, settings) if e["requirement_text"] == "javascript"} == {"not_found"}
    with pytest.raises(ApiError) as forbidden:
        ats.get_ats(a["id"], other, settings)
    assert forbidden.value.status_code == 404
    with pytest.raises(ApiError) as forbidden:
        resumes.confirm_resume_extraction(version_id, other, settings)
    assert forbidden.value.status_code == 404

    db.get_table("resumes")[0]["deleted_at"] = "2026-01-01"
    after_delete = ats.get_ats(a["id"], owner, settings)
    assert after_delete["source_integrity"]["resume_available"] is False
    assert "resume" not in after_delete["parsed_inputs"]
    assert all(row["resume_evidence_text"] is None for row in ats.list_ats_evidence(a["id"], owner, settings))
    ats.delete_ats(a["id"], owner, settings)
    assert not [row for row in db.get_table("ats_evidence") if row["analysis_id"] == a["id"]]


def test_evidence_failure_never_completes_and_retries(scenario, monkeypatch):
    settings, db, owner, _, _, version_id, jd_id, _ = scenario
    resumes.confirm_resume_extraction(version_id, owner, settings)
    job_descriptions.confirm_jd(jd_id, owner, settings)
    original = MemoryQuery.execute

    def fail_evidence(query):
        if query.table_name == "ats_evidence" and query.operation == "insert":
            raise RuntimeError("synthetic insert failure")
        return original(query)

    payload = AtsAnalysisCreate(resume_version_id=version_id, job_description_id=jd_id)
    monkeypatch.setattr(MemoryQuery, "execute", fail_evidence)
    with pytest.raises(ApiError, match="could not be saved"):
        asyncio.run(ats.create_ats(payload, owner, settings))
    assert [run["status"] for run in db.get_table("ats_analyses")] == ["failed"]
    monkeypatch.setattr(MemoryQuery, "execute", original)
    assert asyncio.run(ats.create_ats(payload, owner, settings))["status"] == "completed"


def test_fresh_processing_blocks_until_the_lease_expires(scenario):
    settings, db, owner, _, _, version_id, jd_id, _ = scenario
    version = resumes.confirm_resume_extraction(version_id, owner, settings)
    job = job_descriptions.confirm_jd(jd_id, owner, settings)
    fresh = datetime.now(UTC).isoformat()
    db.get_table("ats_analyses").append({
        "id": str(uuid4()),
        "user_id": str(owner.id),
        "resume_version_id": str(version_id),
        "job_description_id": str(jd_id),
        "resume_source_revision_id": version["confirmed_source_revision_id"],
        "job_source_revision_id": job["confirmed_source_revision_id"],
        "status": "processing",
        "started_at": fresh,
        "created_at": fresh,
    })
    payload = AtsAnalysisCreate(resume_version_id=version_id, job_description_id=jd_id)
    with pytest.raises(ApiError) as blocked:
        asyncio.run(ats.create_ats(payload, owner, settings))
    assert blocked.value.status_code == 409
    assert blocked.value.code == "ats_analysis_in_progress"
    assert db.get_table("ats_analyses")[0]["status"] == "processing"

    abandoned = (datetime.now(UTC) - timedelta(minutes=20)).isoformat()
    db.get_table("ats_analyses")[0]["started_at"] = abandoned
    db.get_table("ats_analyses")[0]["created_at"] = abandoned
    completed = asyncio.run(ats.create_ats(payload, owner, settings))
    assert completed["status"] == "completed"
    statuses = [row["status"] for row in db.get_table("ats_analyses")]
    assert statuses.count("failed") == 1
    assert statuses.count("completed") == 1
    assert statuses.count("processing") == 0


def test_legacy_route_and_revisions_do_not_share_algorithm(scenario):
    settings, _, owner, _, _, version_id, jd_id, _ = scenario
    settings.ats_confirmed_sources_enabled = False
    resumes.confirm_resume_extraction(version_id, owner, settings)
    job_descriptions.confirm_jd(jd_id, owner, settings)
    payload = AtsAnalysisCreate(resume_version_id=version_id, job_description_id=jd_id)
    legacy = asyncio.run(ats.create_ats(payload, owner, settings))
    assert legacy["score_breakdown"]["algorithm_version"] == ALGORITHM_VERSION
    assert "source_integrity" not in legacy
    settings.ats_confirmed_sources_enabled = True
    with pytest.raises(ApiError, match="again"):
        asyncio.run(ats.create_ats(payload, owner, settings))
    resumes.confirm_resume_extraction(version_id, owner, settings)
    job_descriptions.confirm_jd(jd_id, owner, settings)
    current = asyncio.run(ats.create_ats(payload, owner, settings))
    assert ats.get_ats(legacy["id"], owner, settings)["score_breakdown"]["algorithm_version"] == ALGORITHM_VERSION
    assert current["id"] != legacy["id"]
