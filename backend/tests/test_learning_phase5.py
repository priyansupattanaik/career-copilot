"""Phase 5 regression tests: resource-specific telemetry, reset semantics, mixed constraints, and familiarity."""
from app.features.learning.planner import build_curriculum_proposal
from app.features.learning.watch_progress import apply_watch_patch


def test_video_identity_requires_type_and_watch_url():
    from app.features.learning.watch_progress import is_exact_video_resource

    assert is_exact_video_resource({
        "resource_type": "youtube_video",
        "url": "https://www.youtube.com/watch?v=synthetic01",
        "metadata": {"video_id": "synthetic01"},
    })
    assert is_exact_video_resource({
        "resource_type": "video",
        "url": "https://youtu.be/synthetic01",
        "metadata": {},
    })
    assert is_exact_video_resource({
        "resource_type": "youtube_video",
        "url": "",
        "metadata": {"video_id": "synthetic01"},
    })
    assert not is_exact_video_resource({
        "resource_type": "curated_reference",
        "url": "https://www.youtube.com/watch?v=synthetic01",
        "metadata": {"video_id": "synthetic01"},
    })
    assert not is_exact_video_resource({
        "resource_type": "youtube_search",
        "url": "https://www.youtube.com/results?search_query=fastapi",
        "metadata": {"video_id": "synthetic01"},
    })
    assert not is_exact_video_resource({
        "resource_type": "youtube_video",
        "url": "https://www.youtube.com/results?search_query=fastapi",
        "metadata": {"video_id": "synthetic01"},
    })
    assert not is_exact_video_resource({
        "resource_type": "youtube_video",
        "url": "https://user:pass@www.youtube.com/watch?v=synthetic01",
        "metadata": {"video_id": "synthetic01"},
    })


def test_non_video_resources_ignore_playback_telemetry():
    for rtype, url in [
        ("curated_reference", "https://docs.python.org/3/tutorial/"),
        ("youtube_search", "https://www.youtube.com/results?search_query=fastapi"),
        ("docs_search", "https://fastapi.tiangolo.com/"),
        ("legacy_unknown", "https://example.invalid/notes"),
    ]:
        res = {"id": "r1", "resource_type": rtype, "url": url, "metadata": {}}
        patched = apply_watch_patch(
            res,
            {"position_seconds": 95, "duration_seconds": 100, "watched_ranges": [[0, 95]]},
            now="2026-12-07T00:00:00Z",
        )
        assert patched["watch_coverage"] == 0.0
        assert patched["watched_seconds"] == 0.0
        assert patched["watched_ranges"] == []
        assert patched["position_seconds"] == 0.0
        assert patched["duration_seconds"] is None
        assert patched["is_completed"] is False

        opened = apply_watch_patch(res, {"opened": True}, now="2026-12-07T00:01:00Z")
        assert opened["watch_status"] == "in_progress"
        assert opened["watch_percent"] == 50

        done = apply_watch_patch(opened, {"status": "completed"}, now="2026-12-07T00:02:00Z")
        assert done["is_completed"] is True
        assert done["watch_status"] == "completed"


def test_specific_video_fixture_progress_and_reset():
    video = {
        "id": "v1",
        "resource_type": "youtube_video",
        "url": "https://www.youtube.com/watch?v=synthetic01",
        "metadata": {"video_id": "synthetic01"},
    }
    step1 = apply_watch_patch(video, {"position_seconds": 20, "duration_seconds": 100, "watched_ranges": [[0, 20]]}, now="2026-12-07T00:00:00Z")
    step2 = apply_watch_patch(step1, {"position_seconds": 60, "duration_seconds": 100, "watched_ranges": [[40, 60]]}, now="2026-12-07T00:01:00Z")
    assert step2["watched_seconds"] == 40.0
    assert step2["watch_coverage"] == 40.0
    assert step2["is_completed"] is False

    manual_done = apply_watch_patch(step2, {"status": "completed"}, now="2026-12-07T00:02:00Z")
    hb_low = apply_watch_patch(manual_done, {"position_seconds": 10, "duration_seconds": 100, "watched_ranges": [[0, 10]]}, now="2026-12-07T00:03:00Z")
    assert hb_low["is_completed"] is True
    assert hb_low["watch_status"] == "completed"

    hb_95 = apply_watch_patch(video, {"position_seconds": 95, "duration_seconds": 100, "watched_ranges": [[0, 95]]}, now="2026-12-07T00:04:00Z")
    assert hb_95["is_completed"] is True
    assert hb_95["watch_coverage"] == 95.0

    reset = apply_watch_patch(hb_95, {"status": "not_started"}, now="2026-12-07T00:05:00Z")
    assert reset["watch_status"] == "not_started"
    assert reset["is_completed"] is False
    assert reset["watch_coverage"] == 0.0
    assert reset["watched_seconds"] == 0.0
    assert reset["watched_ranges"] == []
    assert reset["position_seconds"] == 0.0
    assert reset["duration_seconds"] is None
    assert reset["last_watched_at"] is None


def test_curriculum_constraints_and_familiarity_preservation():
    prop = build_curriculum_proposal(
        mode="job_handoff",
        starting_level="intermediate",
        known_skills=["python"],
        job_requirements=[
            "Docker",
            "FastAPI",
            "US Sponsorship",
            "Work authorization",
            "Citizenship",
            "Relocation",
            "Security clearance",
            "Salary",
            "401k benefits",
            "Full-time",
            "Remote only",
        ],
    )
    keys = [t["topic_key"] for t in prop["topics"]]
    assert "rest-apis" in keys and "docker" in keys and "fastapi" in keys
    assert not any(k.startswith("unmapped:") for k in keys)
    assert len(prop["excluded_constraints"]) == 9

    # Explicit learn_skill target is NOT removed even if candidate lists it as familiar
    explicit_skill = build_curriculum_proposal(
        mode="learn_skill",
        skill_query="fastapi",
        starting_level="experienced",
        known_skills=["fastapi", "python"],
    )
    assert any(t["topic_key"] == "fastapi" for t in explicit_skill["topics"])
