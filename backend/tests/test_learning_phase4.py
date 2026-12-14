"""Learning Path Phase 4 tests: job-handoff constraint filtering, familiarity, and progress edge cases."""

from __future__ import annotations

from app.features.learning.planner import PLANNER_VERSION, build_curriculum_proposal, is_non_learning_constraint
from app.features.learning.watch_progress import apply_watch_patch


def test_job_handoff_excludes_employment_constraints():
    assert PLANNER_VERSION == "lp-planner-v2"
    assert is_non_learning_constraint("US Sponsorship") is True
    assert is_non_learning_constraint("Visa Sponsorship") is True
    assert is_non_learning_constraint("Security Clearance") is True
    assert is_non_learning_constraint("Docker") is False

    prop = build_curriculum_proposal(
        mode="job_handoff",
        starting_level="intermediate",
        known_skills=["python"],
        job_requirements=[
            "Docker",
            "FastAPI",
            "US Sponsorship",
            "Work Authorization",
            "Security Clearance",
            "Full-Time",
        ],
        source_meta={"source_id": "job-1", "role_title": "Backend Engineer"},
    )
    keys = [t["topic_key"] for t in prop["topics"]]
    assert "docker" in keys and "fastapi" in keys
    assert all("sponsorship" not in k and "clearance" not in k and "authorization" not in k for k in keys)
    assert len(prop["excluded_constraints"]) == 4


def test_prepare_role_respects_candidate_familiarity():
    s06 = build_curriculum_proposal(mode="prepare_role", role_id="genai-engineer", starting_level="experienced", known_skills=["python"])
    assert [t["topic_key"] for t in s06["topics"]][0] == "llm-prompting"
    assert "python-core" not in [t["topic_key"] for t in s06["topics"]]
    assert {"skill_id": "python-core", "reason": "candidate_reported_familiarity"} in s06["omitted_foundations"]

    s08 = build_curriculum_proposal(mode="prepare_role", role_id="ml-engineer", starting_level="intermediate", known_skills=["python"])
    assert [t["topic_key"] for t in s08["topics"]][0] == "ml-foundations"

    s10 = build_curriculum_proposal(mode="prepare_role", role_id="frontend-engineer", starting_level="intermediate", known_skills=["typescript"])
    assert [t["topic_key"] for t in s10["topics"]][0] == "react"

    s12 = build_curriculum_proposal(mode="prepare_role", role_id="data-engineer", starting_level="experienced", known_skills=["sql"])
    s12_keys = [t["topic_key"] for t in s12["topics"]]
    assert "sql-analytics" not in s12_keys
    assert "python-core" in s12_keys and "data-modeling" in s12_keys


def test_manual_complete_preserved_on_heartbeat_and_explicit_reset_at_90pct():
    manual_done = apply_watch_patch(
        {"resource_type": "youtube_video", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "watch_status": "completed", "is_completed": True, "duration_seconds": 100, "watched_ranges": [[0, 25]]},
        {"position_seconds": 35, "duration_seconds": 100, "watched_ranges": [[25, 35]]},
        now="2026-12-07T04:00:00Z",
    )
    assert manual_done["watch_status"] == "completed"
    assert manual_done["is_completed"] is True
    assert manual_done["watch_coverage"] == 35.0

    reset_at_95 = apply_watch_patch(
        {"resource_type": "youtube_video", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "watch_status": "completed", "is_completed": True, "duration_seconds": 100, "watch_coverage": 95.0, "watched_ranges": [[0, 95]]},
        {"status": "not_started"},
        now="2026-12-07T04:01:00Z",
    )
    assert reset_at_95["watch_status"] == "not_started"
    assert reset_at_95["is_completed"] is False
    assert reset_at_95["watch_coverage"] == 0.0
    assert reset_at_95["watched_ranges"] == []
