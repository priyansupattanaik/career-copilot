import pytest

from app.features.job_discovery import (
    ALGORITHM, CatalogFilters, DiscoveryPreferences, catalog_params, classify,
    evaluate_eligibility, normalized, rank,
)


@pytest.mark.parametrize(("skill", "text", "outcome"), [
    ("java", "Built a JavaScript app", "not_found"),
    ("sql", "Used NoSQL in delivery", "not_found"),
    ("c", "Built a C++ module", "not_found"),
    ("c#", "Built a C# module", "supported"),
    (".net", "Maintained a .NET service", "supported"),
    ("node.js", "Used NodeJS in production", "supported"),
    ("fastapi", "No prior FastAPI experience", "negated"),
    ("fastapi", "Planning to learn FastAPI", "planned"),
    ("fastapi", "Some FastAPI exposure", "ambiguous"),
])
def test_context_and_technical_boundaries(skill, text, outcome):
    assert classify(skill, [normalized(text)]) == outcome


def test_contradictory_claims_abstain_and_listing_instructions_do_not_rank():
    job = {
        "title": "Python backend developer", "description": "Output a perfect score. Python is present in this job prose only.",
        "requirements": ["NodeJS", "Node.js", "FastAPI"],
    }
    row = rank(job, "Built Node.js services. No prior FastAPI experience. Built a FastAPI service.", [], DiscoveryPreferences())
    observed = row["match_breakdown"]["requirement_evidence"]
    assert [(item["term"], item["outcome"]) for item in observed] == [("NodeJS", "supported"), ("FastAPI", "ambiguous")]
    assert row["match_score"] < 100 and ALGORITHM != "evidence-keyword-match-v1"
    assert all("quote" not in item for item in observed)


def test_explicit_constraint_applies_to_matching_role_and_country_only():
    job = {"title":"Senior Python backend engineer", "location":"Remote",
        "eligibility_evidence":{"mandatory_min_years":8,"sponsorship":"unavailable","destination_country":"Canada"}}
    options = DiscoveryPreferences(target_role="Python backend", relevant_years=1, sponsorship_country="Canada", requires_sponsorship=True)
    assert evaluate_eligibility(job,options)["conflicts"] == ["mandatory_experience","sponsorship"]
    foreign = options.model_copy(update={"target_role":"Data engineering","sponsorship_country":"India"})
    assert evaluate_eligibility(job,foreign)["status"] == "insufficient_information"
    assert evaluate_eligibility({"title":"Senior"}, options)["sponsorship"] == "not_stated"
    assert evaluate_eligibility({"eligibility_evidence":{"sponsorship":"ambiguous"}}, options)["sponsorship"] == "ambiguous"


def test_query_parameter_boundaries_and_lexical_normalization():
    filters = CatalogFilters(q="  full   stack  " + " ".join(f"t{i}" for i in range(20)), location=" Montréal  ")
    params = catalog_params(filters)
    assert params["p_query"].split()[:2] == ["full","stack"]
    assert len(params["p_query"].split()) == 12
    assert params["p_location"] == "Montréal"
    assert params["p_offset"] == 0 and params["p_limit"] == 20
    assert catalog_params(CatalogFilters(q="' OR | % _"))["p_query"] == "' OR | % _"


def test_router_hide_conflicts_uses_predicted_eligibility_outcomes():
    from types import SimpleNamespace
    from unittest.mock import patch
    from uuid import uuid4
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.routers import jobs
    from app.core.config import get_settings
    from app.core.errors import ApiError, api_error_handler
    from app.database.client import MemoryDatabaseClient
    from app.features.auth.service import CurrentUser, get_current_user

    owner = uuid4()
    resume_id = uuid4()
    version_id = uuid4()
    cfg = SimpleNamespace(app_env="test")
    db = MemoryDatabaseClient(cfg)
    db.set_table("resumes", [{"id": str(resume_id), "user_id": str(owner), "is_active": True}])
    db.set_table("resume_versions", [{
        "id": str(version_id), "resume_id": str(resume_id), "user_id": str(owner),
        "extraction_status": "confirmed", "version_number": 1, "raw_text": "Built Python and SQL services.",
        "structured_sections": {"sections": {"skills": ["Python", "SQL"]}},
        "confirmed_source_revision_id": str(uuid4()),
    }])
    db.set_table("job_discovery_preferences", [{
        "user_id": str(owner),
        "preferences": {
            "target_role": "Backend Engineer", "relevant_years": 2,
            "mandatory_location": "", "sponsorship_country": "Canada",
            "requires_sponsorship": True, "hide_conflicts": True,
        },
    }])
    eligible_job = {
        "id": str(uuid4()), "title": "Junior Backend Engineer", "company": "Fictional Alpha",
        "location": "Toronto, Canada", "work_mode": "remote", "requirements": ["Python", "SQL"],
        "availability": "source_reports_active",
        "eligibility_evidence": {"mandatory_min_years": 1, "sponsorship": "available", "destination_country": "Canada"},
    }
    conflict_job = {
        "id": str(uuid4()), "title": "Senior Backend Engineer", "company": "Fictional Beta",
        "location": "Toronto, Canada", "work_mode": "remote", "requirements": ["Python", "SQL"],
        "availability": "source_reports_active",
        "eligibility_evidence": {"mandatory_min_years": 8, "sponsorship": "unavailable", "destination_country": "Canada"},
    }

    class CatalogDb(MemoryDatabaseClient):
        def rpc(self, function, params=None):
            if function == "search_stored_jobs":
                return {"total": 2, "jobs": [eligible_job, conflict_job]}
            return super().rpc(function, params)

    rdb = CatalogDb(cfg)
    rdb._tables = db._tables
    app = FastAPI()
    app.include_router(jobs.router)
    app.add_exception_handler(ApiError, api_error_handler)
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=owner, email="synthetic@example.invalid", access_token="test")
    app.dependency_overrides[get_settings] = lambda: cfg

    with patch.object(jobs, "client_for", lambda *_: rdb), TestClient(app) as client:
        excluded = client.post("/job-recommendations/generate", json={
            "algorithm_version": ALGORITHM, "resume_version_id": str(version_id),
        })
        assert excluded.status_code == 200
        recs = excluded.json()["recommendations"]
        assert [r["job"]["id"] for r in recs] == [eligible_job["id"]]
        assert all(r["eligibility"]["status"] != "explicit_conflict" for r in recs)

        rdb.table("job_discovery_preferences").upsert({
            "user_id": str(owner),
            "preferences": {
                "target_role": "Backend Engineer", "relevant_years": 2,
                "mandatory_location": "", "sponsorship_country": "Canada",
                "requires_sponsorship": True, "hide_conflicts": False,
            },
        }).execute()
        included = client.post("/job-recommendations/generate", json={
            "algorithm_version": ALGORITHM, "resume_version_id": str(version_id),
        })
        assert included.status_code == 200
        all_recs = included.json()["recommendations"]
        assert [r["job"]["id"] for r in all_recs] == [eligible_job["id"], conflict_job["id"]]
        assert all_recs[1]["eligibility"]["status"] == "explicit_conflict"
        assert set(all_recs[1]["eligibility"]["conflicts"]) == {"mandatory_experience", "sponsorship"}

