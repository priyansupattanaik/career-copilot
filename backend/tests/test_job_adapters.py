"""Adapter tests using trimmed real API responses saved under tests/fixtures."""
from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from app.features import freehire_api
from app.features.freehire_api import FreehireClient
from app.features.job_adapters import (
    _parse_ashby,
    _parse_greenhouse,
    _parse_himalayas,
    _parse_jobicy,
    _parse_lever,
    _parse_remoteok,
    _parse_remotive,
    build_source_adapters,
)
from app.features.job_search_profile import JobSearchProfile
from app.features.job_sources import clear_query_cache, run_sources_concurrently
from app.features.jobspy_source import row_to_job

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


EMPTY_PROFILE = JobSearchProfile()


def test_greenhouse_parse_fixture() -> None:
    jobs = _parse_greenhouse(load("greenhouse_jobs.json"), "Cloudflare", EMPTY_PROFILE)
    assert jobs, "fixture should yield at least one job"
    job = jobs[0]
    assert job["source"] == "greenhouse"
    assert job["source_label"] == "Greenhouse"
    assert job["destination_kind"] == "source_reported"
    assert job["company"] == "Cloudflare"
    assert job["published_at_precision"] == "datetime"
    assert job["application_url"].startswith("https://")


def test_lever_parse_fixture_uses_epoch_posted_at_and_salary() -> None:
    jobs = _parse_lever(load("lever_postings.json"), "Leverdemo", EMPTY_PROFILE)
    assert jobs
    job = jobs[0]
    assert job["source"] == "lever"
    assert job["source_label"] == "Lever"
    assert job["published_at_precision"] == "datetime"
    assert job["salary_currency"] == "USD"
    assert job["salary_period"] == "year"
    assert job["work_mode"] == "hybrid"


def test_ashby_parse_fixture() -> None:
    jobs = _parse_ashby(load("ashby_jobs.json"), "Ramp", EMPTY_PROFILE)
    assert jobs
    job = jobs[0]
    assert job["source"] == "ashby"
    assert job["source_label"] == "Ashby"
    assert job["published_at_precision"] == "datetime"
    assert job["company"] == "Ramp"


def test_remotive_parse_fixture() -> None:
    jobs = _parse_remotive(load("remotive_jobs.json"), EMPTY_PROFILE)
    assert jobs
    job = jobs[0]
    assert job["source"] == "remotive"
    assert job["source_label"] == "Remotive"
    assert job["destination_kind"] == "provider_listing"
    assert job["work_mode"] == "remote"
    assert job["published_at_precision"] == "datetime"


def test_remoteok_parse_fixture_skips_legal_notice() -> None:
    payload = load("remoteok_jobs.json")
    assert "legal" in payload[0]
    jobs = _parse_remoteok(payload, EMPTY_PROFILE)
    assert jobs
    assert all(job["source"] == "remoteok" for job in jobs)
    job = jobs[0]
    assert job["source_label"] == "RemoteOK"
    assert job["published_at_precision"] == "datetime"
    assert job["work_mode"] == "remote"


def test_jobicy_parse_fixture() -> None:
    jobs = _parse_jobicy(load("jobicy_jobs.json"), EMPTY_PROFILE)
    assert jobs
    job = jobs[0]
    assert job["source"] == "jobicy"
    assert job["source_label"] == "Jobicy"
    assert job["published_at_precision"] == "datetime"


def test_himalayas_parse_fixture_uses_application_link_and_epoch_date() -> None:
    jobs = _parse_himalayas(load("himalayas_jobs.json"), EMPTY_PROFILE)
    assert jobs
    job = jobs[0]
    assert job["source"] == "himalayas"
    assert job["source_label"] == "Himalayas"
    assert job["destination_kind"] == "source_reported"
    assert job["published_at_precision"] == "datetime"


def test_freehire_uses_structured_location_filters_and_keeps_source(monkeypatch) -> None:
    payload = load("freehire_search.json")
    captured: dict[str, Any] = {}

    class Response:
        status_code = 200

        def json(self) -> dict[str, Any]:
            return payload

    def fake_get(url: str, params: dict[str, Any], headers: dict[str, Any], timeout: Any) -> Response:
        captured["url"] = url
        captured["params"] = params
        return Response()

    monkeypatch.setattr(freehire_api.httpx, "get", fake_get)
    jobs = FreehireClient("https://freehire.me", timeout_seconds=5).search_jobs(
        target_roles=["Python Developer", "Backend Developer", "API Developer", "Extra Role"],
        locations=["Bengaluru, India"],
        results_per_page=10,
        max_days_old=7,
    )
    params = captured["params"]
    assert captured["url"].endswith("/api/v1/jobs/search")
    assert params["countries"] == "in"
    assert params["cities"] == "Bengaluru"
    assert "Bengaluru" not in params["q"]
    assert params["posted_within_days"] == 7
    assert len(params["q"].split(" OR ")) == 3
    assert jobs
    assert all(job["source"] == "freehire" for job in jobs)
    assert any("via FreeHire" in (job["source_label"] or "") for job in jobs)
    assert all(job["published_at_precision"] == "datetime" for job in jobs)


def test_freehire_drops_undated_listings(monkeypatch) -> None:
    payload = load("freehire_search.json")
    payload["data"][0]["posted_at"] = None
    payload["data"][0]["date"] = None

    class Response:
        status_code = 200

        def json(self) -> dict[str, Any]:
            return payload

    monkeypatch.setattr(freehire_api.httpx, "get", lambda *args, **kwargs: Response())
    jobs = FreehireClient("https://freehire.me", timeout_seconds=5).search_jobs(
        target_roles=["Python Developer"], locations=[], max_days_old=7,
    )
    assert len(jobs) == len(payload["data"]) - 1
    assert all(job["external_id"] != payload["data"][0]["public_slug"] for job in jobs)


def test_jobspy_row_to_job_fixture() -> None:
    rows = load("jobspy_rows.json")
    assert rows
    jobs = [job for job in (row_to_job(row) for row in rows) if job]
    assert jobs
    for job in jobs:
        assert job["source"] in {"linkedin", "indeed", "naukri"}
        assert job["source_label"] in {"LinkedIn", "Indeed", "Naukri"}
        assert job["published_at_precision"] == "date"
        assert job["published_at"].endswith("T00:00:00+00:00")


def test_jobspy_row_drops_missing_date_and_prefers_direct_url() -> None:
    base = {
        "site": "indeed",
        "id": "abc",
        "title": "Python Developer",
        "company": "Acme",
        "location": "Bengaluru, India",
        "date_posted": "2026-12-20",
        "job_url": "https://in.indeed.com/viewjob?jk=abc",
        "job_url_direct": "https://acme.example/apply",
    }
    job = row_to_job(base)
    assert job is not None
    assert job["destination_kind"] == "source_reported"
    assert job["application_url"] == "https://acme.example/apply"
    assert row_to_job({**base, "date_posted": None}) is None


def test_build_source_adapters_has_flags_and_defaults() -> None:
    settings = SimpleNamespace(
        greenhouse_enabled=True, lever_enabled=False, ashby_enabled=True,
        remotive_enabled=True, remoteok_enabled=False, jobicy_enabled=True, himalayas_enabled=True,
        jobspy_enabled=False, job_boards_path="",
    )
    adapters = {name: enabled for name, enabled, _ in build_source_adapters(settings, EMPTY_PROFILE)}
    assert adapters["greenhouse"] is True
    assert adapters["lever"] is False
    assert adapters["remoteok"] is False
    assert adapters["jobspy"] is False
    assert set(adapters) == {"greenhouse", "lever", "ashby", "remotive", "remoteok", "jobicy", "himalayas", "jobspy"}


def test_slow_source_times_out_without_failing_others() -> None:
    clear_query_cache()

    def fast() -> list[dict[str, Any]]:
        return [{
            "source": "remoteok", "company": "Acme", "title": "Python Developer",
            "location": "Remote", "published_at": (datetime.now(UTC) - timedelta(hours=2)).isoformat(),
        }]

    def slow() -> list[dict[str, Any]]:
        time.sleep(0.6)
        return fast()

    started = time.monotonic()
    jobs, statuses = run_sources_concurrently(
        [("remoteok", True, fast), ("himalayas", True, slow)],
        cache_namespace=("timeout-test",), timeout_seconds=0.15, max_days_old=7,
    )
    assert time.monotonic() - started < 0.5
    assert len(jobs) == 1
    assert statuses["remoteok"]["status"] == "ok"
    assert statuses["himalayas"]["status"] == "failed"
    assert statuses["himalayas"]["reason"] == "timeout"
