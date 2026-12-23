"""Focused unit tests for job fetching v2: search profile, freshness, dedupe, partial failure."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.features.job_search_profile import build_search_profile, is_seniority_mismatch, split_location
from app.features.job_sources import (
    SOURCE_CACHE_TTL_SECONDS,
    clear_query_cache,
    deduplicate_jobs,
    filter_fresh_jobs,
    get_user_sync_lock,
    run_sources_concurrently,
)


def _iso(days_ago: float) -> str:
    return (datetime.now(UTC) - timedelta(days=days_ago)).isoformat()


def test_split_location_separates_city_country_and_remote() -> None:
    assert split_location("Bengaluru, India") == ("Bengaluru", "India", False)
    assert split_location("Remote") == ("", "", True)
    assert split_location("India") == ("", "India", False)
    assert split_location("Remote, India") == ("", "India", True)


def test_build_search_profile_uses_resume_without_inventing_skills() -> None:
    profile = build_search_profile(
        resume_text="Fresher Python Developer with FastAPI, React, and SQL experience.",
        structured_skills=["Python", "PostgreSQL"],
        preferred_role="Backend Developer",
        preferred_location="Bengaluru, India",
        relevant_years=0,
    )
    assert profile.titles[0] == "Backend Developer"
    assert len(profile.titles) <= 3
    assert profile.experience_level == "entry"
    assert profile.city == "Bengaluru"
    assert profile.country == "India"
    assert "python" in [s.casefold() for s in profile.skills]
    assert "kubernetes" not in [s.casefold() for s in profile.skills]


def test_seniority_mismatch_excludes_senior_for_entry() -> None:
    assert is_seniority_mismatch("Senior Software Engineer", "entry") is True
    assert is_seniority_mismatch("Staff Backend Engineer", "entry") is True
    assert is_seniority_mismatch("Software Engineer I", "entry") is False
    assert is_seniority_mismatch("Senior Software Engineer", "senior") is False


def test_filter_fresh_jobs_drops_stale_and_undated() -> None:
    jobs = [
        {"id": "1", "published_at": _iso(1)},
        {"id": "2", "published_at": _iso(6)},
        {"id": "3", "published_at": _iso(10)},
        {"id": "4", "published_at": None},
        {"id": "5", "published_at": ""},
    ]
    fresh = filter_fresh_jobs(jobs, max_days_old=7)
    assert [j["id"] for j in fresh] == ["1", "2"]


def test_deduplicate_jobs_prefers_direct_employer_url() -> None:
    agg = {
        "source": "freehire",
        "company": "Acme Corp",
        "title": "Software Engineer",
        "location": "Bengaluru, India",
        "destination_kind": "provider_listing",
    }
    direct = {
        "source": "greenhouse",
        "company": "acme corp",
        "title": "software engineer",
        "location": "bengaluru, india",
        "destination_kind": "source_reported",
    }
    result = deduplicate_jobs([agg, direct])
    assert len(result) == 1
    assert result[0]["source"] == "greenhouse"


def test_deduplicate_jobs_merges_canonical_company_names() -> None:
    summer = "Summer Jobs at the Department of Information and Communications Engineering 2027"
    first = {
        "company": "Aalto University",
        "title": summer,
        "location": "Espoo",
        "company_domain": "aalto.fi",
        "source": "freehire",
    }
    second = {
        "company": "aalto",
        "title": summer,
        "location": "Espoo",
        "url": "https://www.aalto.fi/en/open-positions/summer",
        "source": "adzuna",
    }
    unrelated = {
        "company": "Aalto University",
        "title": "Research Engineer",
        "location": "Espoo",
        "source": "freehire",
    }
    result = deduplicate_jobs([first, second, unrelated])
    assert len(result) == 2
    assert result[0]["company"] == "Aalto University"
    assert result[1]["title"] == "Research Engineer"


def test_deduplicate_jobs_merges_same_title_company_and_published_date() -> None:
    title = "Summer Jobs at the Department of Information and Communications Engineering 2027"
    published = "2026-12-20T09:00:00+00:00"
    first = {
        "company": "Aalto University",
        "title": title,
        "location": "Espoo, Finland",
        "published_at": published,
        "source": "adzuna",
        "destination_kind": "provider_listing",
    }
    second = {
        "company": "aalto",
        "title": title,
        "location": "Otaniemi",
        "published_at": published,
        "source": "greenhouse",
        "destination_kind": "source_reported",
    }
    untitled = {
        "company": "Aalto University",
        "title": "",
        "location": "Helsinki",
        "published_at": published,
    }
    result = deduplicate_jobs([first, second, untitled])
    assert len(result) == 2
    assert result[0]["source"] == "greenhouse"
    assert result[1]["title"] == ""


def test_run_sources_concurrently_isolates_failures_and_skips() -> None:
    def ok_source():
        return [
            {
                "source": "freehire",
                "company": "Acme",
                "title": "Backend Developer",
                "location": "India",
                "published_at": _iso(1),
            }
        ]

    def empty_source():
        return []

    def fail_source():
        raise RuntimeError("boom")

    jobs, statuses = run_sources_concurrently(
        [
            ("freehire", True, ok_source),
            ("remoteok", True, empty_source),
            ("jobicy", True, fail_source),
            ("jobspy", False, ok_source),
        ],
        cache_namespace=("test-user-isolation",),
        max_days_old=7,
        experience_level="entry",
    )
    assert len(jobs) == 1
    assert statuses["freehire"]["status"] == "ok"
    assert statuses["remoteok"]["status"] == "empty"
    assert statuses["jobicy"]["status"] == "failed"
    assert statuses["jobspy"]["status"] == "skipped"


def test_per_user_sync_locks_are_independent() -> None:
    lock_a = get_user_sync_lock("user-a")
    lock_b = get_user_sync_lock("user-b")
    assert lock_a is not lock_b
    assert lock_a is get_user_sync_lock("user-a")


def test_profile_overrides_are_limited_and_never_empty_skills() -> None:
    profile = build_search_profile(
        resume_text="Python developer",
        structured_skills=["Python"],
        preferred_role="Backend Developer",
        preferred_location="India",
    )
    edited = profile.with_overrides({
        "titles": ["Role A", "Role B", "Role C", "Role D"],
        "skills": [f"skill-{index}" for index in range(20)],
        "experience_level": "mid",
        "country": "India",
        "city": "Pune",
        "remote_only": True,
    })
    assert len(edited.titles) == 3
    assert len(edited.skills) == 12
    assert edited.experience_level == "mid"
    assert edited.city == "Pune"
    assert edited.remote_only is True
    kept = profile.with_overrides({"skills": [], "experience_level": "bogus"})
    assert kept.skills == ["Python"]
    assert kept.experience_level == "entry"


def test_run_sources_excludes_senior_roles_for_freshers() -> None:
    clear_query_cache()

    def source():
        return [
            {"source": "greenhouse", "company": "Acme", "title": "Senior Software Engineer",
             "location": "India", "published_at": _iso(1)},
            {"source": "greenhouse", "company": "Acme", "title": "Software Engineer I",
             "location": "India", "published_at": _iso(1)},
        ]

    jobs, statuses = run_sources_concurrently(
        [("greenhouse", True, source)],
        cache_namespace=("seniority-test",), max_days_old=7, experience_level="entry",
    )
    assert [job["title"] for job in jobs] == ["Software Engineer I"]
    assert statuses["greenhouse"]["status"] == "ok"


def test_identical_source_queries_are_cached() -> None:
    clear_query_cache()
    calls = {"count": 0}

    def source():
        calls["count"] += 1
        return [{"source": "freehire", "company": "Acme", "title": "Python Developer",
                 "location": "India", "published_at": _iso(1)}]

    for _ in range(2):
        run_sources_concurrently(
            [("freehire", True, source)],
            cache_namespace=("cache-test",), max_days_old=7,
        )
    assert calls["count"] == 1
    assert SOURCE_CACHE_TTL_SECONDS["remotive"] >= 3600
    assert SOURCE_CACHE_TTL_SECONDS["jobicy"] >= 3600


def test_filter_fresh_jobs_keeps_boundary_and_ignores_bad_dates() -> None:
    jobs = [
        {"id": "exact", "published_at": _iso(7)},
        {"id": "bad", "published_at": "not-a-date"},
        {"id": "dateonly", "published_at": "2026-12-22T00:00:00+00:00"},
    ]
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    fresh = filter_fresh_jobs(jobs, max_days_old=7, now=now)
    assert [job["id"] for job in fresh] == ["exact", "dateonly"]
