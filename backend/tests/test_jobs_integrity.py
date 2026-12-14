from unittest.mock import patch

import httpx
import pytest

from app.features.career_matching import score_job
from app.features.freehire_api import FreehireClient
from app.features.job_listing import application_url, eligibility, salary, stored_listing
from app.database.client import _apply_write_aliases, _sanitize_payload_for_table
from app.api.routers import bootstrap


def test_ingestion_preserves_explicit_fields_and_rejects_unsupported_values():
    fixtures = [
        {"public_slug": "synthetic-slug", "title": " Développeur ", "company": "Fictional Cooperative",
         "skills": "SQL", "posted_at": "2026-12-01T10:00:00+05:30", "work_mode": "remote possible",
         "url": "relative", "description": "<p>Unicode 日本語 and C<T>.</p>",
         "enrichment": {"salary_min": 0, "salary_max": "20", "salary_currency": "EUR", "salary_period": "hour"}},
        {"id": "no-permalink", "title": "Synthetic listing", "company": "Fictional Cooperative",
         "skills": ["Java", 2, {}, " java ", "JavaScript"], "date": "invalid",
         "url": "javascript:void(0)", "enrichment": {"salary_min": 60, "salary_max": 20}},
        {"id": "missing-employer", "title": "Skip me"},
    ]
    with patch("app.features.freehire_api.httpx.get", return_value=httpx.Response(200, json={"data": fixtures})):
        jobs = FreehireClient("http://127.0.0.1:9").search_jobs([], [])
    assert len(jobs) == 2
    first, second = jobs
    assert first["requirements"] == ["SQL"]
    assert first["published_at"] == "2026-12-01T10:00:00+05:30"
    assert first["work_mode"] is None
    assert first["destination_kind"] == "provider_listing"
    assert first["application_url"] == "https://freehire.me/jobs/synthetic-slug"
    assert first["salary_min"] == 0 and first["salary_currency"] == "EUR"
    assert "C<T>" in first["description"]
    assert second["requirements"] == ["Java", "JavaScript"]
    assert second["salary_min"] is None and second["published_at"] is None and second["application_url"] is None
    stored = _sanitize_payload_for_table("jobs", _apply_write_aliases("jobs", first))
    assert stored["url"] == first["application_url"] and stored["salary_period"] == "hour"
    assert stored_listing(stored)["availability"] == "unknown"


@pytest.mark.parametrize("value", ["https://x.invalid:bad/", "//x.invalid", "https://a@x.invalid", "data:text/html,no", "file:///fixture", "javascript:void(0)", "https://x.invalid\\path", "https://x .invalid"])
def test_invalid_application_destinations(value):
    assert application_url(value) is None


def test_nonfinite_salary_and_independent_eligibility():
    assert salary({"salary_min": float("inf"), "salary_max": -1}) == {
        "salary_min": None, "salary_max": None, "salary_currency": None, "salary_period": None,
    }
    job = {"title": "Backend engineer", "requirements": ["JavaScript", "SQL", "machine learning"],
           "eligibility_evidence": {"mandatory_min_years": 8, "sponsorship": "unavailable", "source_text": "Synthetic requirements"}}
    overlap = score_job(job, set(), "Backend engineer. JavaScript, SQL, machine learning.")
    assert overlap["match_score"] == 90
    assert eligibility(job)["status"] == "insufficient_information"
    assert eligibility(job,relevant_years=2,sponsorship_required=True)["conflicts"] == ["mandatory_experience","sponsorship"]
    assert eligibility({})["sponsorship"] == "not_stated"
    breakdown = score_job(job, set(), "Java, NoSQL. Planning to learn machine learning.")["match_breakdown"]
    assert breakdown["matched_requirements"] == ["machine learning"]


def test_pipeline_invalidates_only_its_owners_bootstrap(monkeypatch):
    entries = {
        "saved-owner:shell": (1.0, {"counts": {}}),
        "saved-owner:full": (1.0, {"counts": {"saved_jobs": 1}}),
        "other-owner:full": (1.0, {"counts": {"saved_jobs": 4}}),
    }
    monkeypatch.setattr(bootstrap, "_bootstrap_cache", entries)
    monkeypatch.setattr(bootstrap, "_job_bootstrap_revision", {})
    bootstrap.invalidate_job_bootstrap("saved-owner")
    assert list(entries) == ["other-owner:full"]
    assert bootstrap._job_bootstrap_revision == {"saved-owner": 1}

