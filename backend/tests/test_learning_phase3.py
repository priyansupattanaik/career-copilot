"""Learning Path Phase 3 tests: taxonomy, DAG, planner, preview/commit, practice, and handoffs."""

from __future__ import annotations

from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.errors import ApiError
from app.database.client import MemoryDatabaseClient
from app.features.auth.service import CurrentUser, get_current_user
from app.features.learning.planner import build_curriculum_proposal
from app.features.learning.prerequisite_graph import (
    resolve_foundation_closure,
    validate_and_order_topic_graph,
)
from app.features.learning.resource_catalog import is_allowed_curated_url, resources_for_skill
from app.features.learning.taxonomy import resolve_skill
from app.features.learning.watch_progress import path_rollup
from app.main import app


def test_taxonomy_strict_boundaries():
    assert resolve_skill("FastAPI") is not None
    assert resolve_skill("postgres") is not None and resolve_skill("postgres").skill_id == "postgresql"
    # Strict boundaries: no fuzzy-guessing across distinct technologies
    assert resolve_skill("Java") is None
    assert resolve_skill("JavaScript") is None
    assert resolve_skill("NoSQL") is None
    assert resolve_skill("C++") is None
    assert resolve_skill("C") is None
    assert resolve_skill("Unknown Quantum Framework") is None


def test_prerequisite_dag_validation_and_familiarity():
    with pytest.raises(ApiError) as exc_cycle:
        validate_and_order_topic_graph({"a": ["b"], "b": ["a"]}, known_skills={"a", "b"})
    assert exc_cycle.value.code == "curriculum_cycle_detected"

    with pytest.raises(ApiError) as exc_self:
        validate_and_order_topic_graph({"a": ["a"]}, known_skills={"a"})
    assert exc_self.value.code == "curriculum_self_dependency"

    with pytest.raises(ApiError) as exc_unk:
        validate_and_order_topic_graph({"fastapi": ["nonexistent-skill"]})
    assert exc_unk.value.code == "curriculum_unknown_prerequisite"

    ordered, prereqs, omitted = resolve_foundation_closure(
        ["fastapi"],
        familiar_skill_ids={"python-core"},
    )
    assert "python-core" not in ordered
    assert "rest-apis" in ordered and "fastapi" in ordered
    assert ordered.index("rest-apis") < ordered.index("fastapi")
    assert omitted == [{"skill_id": "python-core", "reason": "candidate_reported_familiarity"}]


def test_curated_resources_and_v3_rollup():
    res = resources_for_skill(skill_id="fastapi", canonical_name="FastAPI")
    assert any(r["resource_classification"] == "curated_reference" for r in res)
    assert all(r["metadata"]["verification_status"] == "cataloged_unverified_live" or r["resource_classification"] == "suggested_search" for r in res)
    assert is_allowed_curated_url("https://fastapi.tiangolo.com/tutorial/") is True
    assert is_allowed_curated_url("https://user:pass@fastapi.tiangolo.com/tutorial/") is False
    assert is_allowed_curated_url("https://evil.example/tutorial/") is False

    # v3 rollup: skipped topics never count as completed; optional items don't block required completion
    items = [
        {"id": "1", "status": "completed", "is_required": True, "is_skipped": False, "practice_completed": True},
        {"id": "2", "status": "completed", "is_required": True, "is_skipped": True, "practice_completed": False},
        {"id": "3", "status": "pending", "is_required": False, "is_skipped": False, "practice_completed": False},
    ]
    rollup = path_rollup(items, contract_version="v3")
    assert rollup["progress_percentage"] == 50
    assert rollup["watch_summary"]["required_topic_count"] == 2
    assert rollup["watch_summary"]["completed_required_topics"] == 1
    assert rollup["watch_summary"]["practice_completed_count"] == 1


def test_preview_commit_practice_and_job_handoff_api():
    settings = get_settings().model_copy(update={"groq_api_key": "", "nvidia_api_key": "", "youtube_api_key": ""})
    mem = MemoryDatabaseClient(settings)
    user_a = CurrentUser(id=uuid4(), email="p3-a@example.invalid", access_token="tok-a")
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_current_user] = lambda: user_a
    try:
        with patch("app.api.routers.learning.client_for", return_value=mem), TestClient(app) as client:
            cat = client.get("/api/v1/learning-paths/catalog")
            assert cat.status_code == 200
            assert len(cat.json()["role_templates"]) >= 6

            # Learn a skill without a resume
            prev = client.post("/api/v1/learning-paths/preview", json={
                "mode": "learn_skill",
                "skill_query": "fastapi",
                "starting_level": "intermediate",
                "known_skills": ["python"],
            })
            assert prev.status_code == 200
            pdata = prev.json()
            assert pdata["supported"] is True
            assert [t["topic_key"] for t in pdata["topics"]] == ["rest-apis", "fastapi"]

            # Commit with stale fingerprint -> 409
            bad_fp = client.post("/api/v1/learning-paths/commit", json={
                "mode": "learn_skill",
                "skill_query": "fastapi",
                "starting_level": "intermediate",
                "known_skills": ["python"],
                "expected_proposal_fingerprint": "stale",
            })
            assert bad_fp.status_code == 409

            # Commit with valid fingerprint + idempotency key -> 201
            comm = client.post("/api/v1/learning-paths/commit", json={
                "mode": "learn_skill",
                "skill_query": "fastapi",
                "starting_level": "intermediate",
                "known_skills": ["python"],
                "expected_proposal_fingerprint": pdata["proposal_fingerprint"],
                "idempotency_key": "p3-idem",
            })
            assert comm.status_code == 201
            path_id = comm.json()["id"]
            item_id = comm.json()["items"][0]["id"]

            # Same idempotency key with DIFFERENT content -> 409
            mismatch = client.post("/api/v1/learning-paths/commit", json={
                "mode": "learn_skill",
                "skill_query": "docker",
                "starting_level": "beginner",
                "idempotency_key": "p3-idem",
            })
            assert mismatch.status_code == 409

            # Practice & self-check update
            prac = client.patch(f"/api/v1/learning-paths/{path_id}/items/{item_id}", json={
                "practice_completed": True,
                "self_check_completed": True,
            })
            assert prac.status_code == 200
            assert prac.json()["practice_completed"] is True
            assert prac.json()["self_check_completed"] is True

            # Guarded Job handoff filters out non-technical constraints
            job_row = mem.table("jobs").insert({
                "title": "Backend Engineer",
                "company": "Synthetic Co",
                "requirements": ["FastAPI", "PostgreSQL", "US Work Authorization"],
            }).execute().data[0]
            job_prev = client.post("/api/v1/learning-paths/preview", json={
                "mode": "job_handoff",
                "job_id": job_row["id"],
                "starting_level": "beginner",
            })
            assert job_prev.status_code == 200
            assert any(t["topic_key"] == "fastapi" for t in job_prev.json()["topics"])
    finally:
        app.dependency_overrides.pop(get_settings, None)
        app.dependency_overrides.pop(get_current_user, None)

def test_ats_plan_orders_container_lessons_and_excludes_demonstrated_skills():
    proposal = build_curriculum_proposal(
        mode="ats_report",
        evidence_rows=[
            {"requirement_text": "Python", "match_status": "strong_match"},
            {"requirement_text": "SQL", "match_status": "strong_match"},
            {"requirement_text": "Kubernetes", "match_status": "not_found"},
            {"requirement_text": "Docker", "match_status": "partial_match"},
            {"requirement_text": "Terraform", "match_status": "not_found"},
        ],
    )
    topics = {topic["topic_key"]: topic for topic in proposal["topics"]}
    assert set(topics) == {"rest-apis", "docker", "kubernetes", "terraform"}
    assert {"skill_id": "python-core", "reason": "ats_strong_match"} in proposal["omitted_foundations"]
    assert topics["docker"]["position"] < topics["kubernetes"]["position"]
    assert topics["kubernetes"]["prerequisite_keys"] == ["docker"]
    assert topics["terraform"]["prerequisite_keys"] == []

def test_resume_priority_and_custom_selection():
    from app.features.learning.ats_adapter import normalize_ats_evidence_row

    rows = [
        normalize_ats_evidence_row(dict(requirement_text=term, requirement_type=kind, match_status=status))
        for term, kind, status in [
            ("Terraform", "preferred", "not_found"),
            ("Docker", "required", "partial_match"),
            ("Kubernetes", "required", "not_found"),
            ("Python", "required", "strong_match"),
            ("ExampleFramework", "preferred", "not_found"),
        ]
    ]
    plan = build_curriculum_proposal(mode="ats_report", evidence_rows=rows)
    keys = [item["topic_key"] for item in plan["topics"]]
    assert keys.index("docker") < keys.index("kubernetes") < keys.index("terraform")
    assert "python-core" not in keys
    docker = next(t for t in plan["topics"] if t["topic_key"] == "docker")
    assert docker["metadata"]["gap_status"] == "partial_match"
    assert docker["metadata"]["gap_priority"] == "required"
    custom = build_curriculum_proposal(mode="ats_report", evidence_rows=rows, selected_topics=["terraform"])
    assert [item["topic_key"] for item in custom["topics"]] == ["terraform"]
