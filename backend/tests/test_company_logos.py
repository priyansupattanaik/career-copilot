"""Company logo and employer-domain extraction. No network."""
from __future__ import annotations

import json
from pathlib import Path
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
)
from app.features.job_listing import (
    company_domain,
    favicon_logo_url,
    https_logo_url,
    plain_description,
    resolve_company_mark,
    stored_listing,
)
from app.features.job_search_profile import JobSearchProfile
from app.features.jobspy_source import row_to_job

FIXTURES = Path(__file__).parent / "fixtures"
EMPTY_PROFILE = JobSearchProfile()
S2 = "https://www.google.com/s2/favicons?domain=aalto.fi&sz=128"
AGGREGATOR_URLS = (
    "https://freehire.me/jobs/aalto-university-x",
    "https://boards.greenhouse.io/acme/jobs/1",
    "https://jobs.lever.co/acme/1",
    "https://www.linkedin.com/jobs/view/1",
    "https://in.indeed.com/viewjob?jk=1",
    "https://remotive.com/remote-jobs/x",
    "https://remoteok.com/remote-jobs/x",
    "https://remoteOK.io/remote-jobs/x",
    "https://jobicy.com/jobs/1",
    "https://himalayas.app/companies/acme/jobs/1",
    "https://cdn-images.himalayas.app/logo",
    "https://jobs.ashbyhq.com/acme/1",
    "https://acme.wd5.myworkdayjobs.com/en-US/job/1",
    "https://acme.workday.com/job/1",
    "https://jobs.smartrecruiters.com/acme/1",
    "https://www.ziprecruiter.com/jobs/1",
    "https://www.glassdoor.com/job/1",
    "https://www.glassdoor.co.in/Job/1",
    "https://www.glassdoor.co.uk/Job/1",
    "https://www.naukri.com/job-listings-1",
    "https://www.foundit.in/job/1",
    "https://wellfound.com/jobs/1",
    "https://www.bayt.com/en/jobs/1",
    "https://www.freelancermap.com/project/1",
    "https://indeed.co.uk/viewjob?jk=1",
    "https://de.linkedin.com/jobs/view/1",
    "https://linkedin.co.in/jobs/view/1",
    "https://acme.breezy.hr/p/1",
    "https://careers.icims.com/jobs/1",
    "https://jobs.jobvite.com/acme/job/1",
    "https://Boards.Greenhouse.IO/acme/jobs/1",
    "https://www.adzuna.co.uk/details/1",
    "https://www.adzuna.com/details/1",
    "https://www.adzuna.in/details/1",
    "https://www.adzuna.de/details/1",
)


def load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_https_logo_url_rejects_unsafe_values() -> None:
    assert https_logo_url("http://cdn.example.com/a.png") is None
    assert https_logo_url("javascript:alert(1)") is None
    assert https_logo_url("data:image/png;base64,xx") is None
    assert https_logo_url("https://user:pass@example.com/a.png") is None
    assert https_logo_url("https://cdn.example.com/a b.png") is None
    assert https_logo_url("https://cdn.example.com/a\n.png") is None
    assert https_logo_url("https:///a.png") is None
    assert https_logo_url("https://") is None
    assert https_logo_url("") is None
    assert https_logo_url(None) is None
    assert https_logo_url("https://127.0.0.1/a.png") is None
    assert https_logo_url("https://[::1]/a.png") is None
    assert https_logo_url("https://localhost/a.png") is None
    assert https_logo_url("https://files.internal/a.png") is None
    assert https_logo_url("https://app.local/a.png") is None
    assert https_logo_url("https://printer.localhost/a.png") is None
    kept = "https://cdn.example.com/aalto.png"
    assert https_logo_url(kept) == kept
    remotive = "https://remotive.com/job/2091138/logo"
    assert https_logo_url(remotive) == remotive
    himalayas = "https://cdn-images.himalayas.app/zhpi1m61l2ihye3807m6r6z838hp"
    assert https_logo_url(himalayas) == himalayas


def test_company_domain_rejects_aggregator_application_urls() -> None:
    for url in AGGREGATOR_URLS:
        assert company_domain(url) is None, url
        logo, domain = resolve_company_mark(logo=None, application=url)
        assert logo is None, url
        assert domain is None, url
        assert favicon_logo_url(url) is None
    assert company_domain("freehire.me") is None
    assert company_domain("boards.greenhouse.io") is None
    assert company_domain("www.coventry.gov.uk") == "coventry.gov.uk"
    assert company_domain("aalto.fi") == "aalto.fi"
    assert company_domain("https://user:pass@aalto.fi/jobs") is None
    assert company_domain("8.8.8.8") is None
    assert company_domain("localhost") is None
    # Unrelated domains that happen to contain board names must not be rejected.
    assert company_domain("https://myindeed.com/careers") == "myindeed.com"
    assert company_domain("https://notglassdoor.co.uk/jobs") == "notglassdoor.co.uk"
    assert company_domain("https://indeed.company.com/jobs") == "indeed.company.com"
    assert company_domain("adzuna.co.uk") is None
    assert company_domain("www.adzuna.com") is None
    assert https_logo_url("https://icons.duckduckgo.com/ip3/adzuna.co.uk.ico") is None
    assert https_logo_url("https://www.google.com/s2/favicons?domain=adzuna.co.uk&sz=128") is None
    assert https_logo_url("https://www.google.com/s2/favicons?domain=aalto.fi&sz=128") == S2


def test_company_domain_rejects_notion_hosts() -> None:
    assert company_domain("airalo.notion.site") is None
    assert company_domain("https://www.notion.so/airalo/Careers") is None
    assert company_domain("aalto.fi") == "aalto.fi"
    notion_logo = "https://www.notion.so/image/https%3A%2F%2Fcdn.example.com%2Faalto.png"
    assert https_logo_url(notion_logo) == notion_logo


def test_plain_description_strips_inline_html() -> None:
    raw = "<u>האחריות שלך תכלול:</u><br><script>alert(1)</script><p>Build APIs</p>"
    text = plain_description(raw)
    assert text == "האחריות שלך תכלול:\nBuild APIs"
    assert "<" not in text
    assert "alert" not in text


def test_resolve_company_mark_handles_deeply_nested_logo_list() -> None:
    nested: Any = "https://cdn.example.com/deep.png"
    for _ in range(1500):
        nested = [nested]
    logo, domain = resolve_company_mark(
        logo=nested,
        application="https://www.aalto.fi/en/open-positions/1",
    )
    assert domain == "aalto.fi"
    assert logo == S2

    # Flat list larger than cap returns safely and picks the first valid URL.
    many = [""] * 200
    many[5] = "https://cdn.example.com/ok.png"
    logo, domain = resolve_company_mark(logo=many, application="https://www.aalto.fi/en/open-positions/1")
    assert logo == "https://cdn.example.com/ok.png"
    assert domain == "aalto.fi"


def test_direct_employer_url_uses_domain_and_favicon() -> None:
    logo, domain = resolve_company_mark(
        logo=None,
        application="https://www.aalto.fi/en/open-positions/1",
    )
    assert domain == "aalto.fi"
    assert logo == S2
    assert favicon_logo_url("www.aalto.fi") == S2
    kept, domain = resolve_company_mark(
        logo=["", "http://cdn.example.com/a.png", "https://cdn.example.com/aalto.png"],
        application="https://freehire.me/jobs/aalto-university-x",
    )
    assert kept == "https://cdn.example.com/aalto.png"
    assert domain is None


def test_stored_listing_legacy_row_and_employer_fallback() -> None:
    legacy = stored_listing({
        "title": "Engineer",
        "company": "Acme",
        "application_url": "https://boards.greenhouse.io/acme/jobs/1",
        "source": "greenhouse",
    })
    assert legacy["company"] == "Acme"
    assert legacy["company_logo_url"] is None
    assert legacy["company_domain"] is None

    missing = stored_listing({"title": "Engineer", "company": "Acme"})
    assert missing["company_logo_url"] is None
    assert missing["company_domain"] is None

    employer = stored_listing({
        "title": "Role",
        "company": "Aalto University",
        "application_url": "https://www.aalto.fi/en/open-positions/1",
    })
    assert employer["company"] == "Aalto University"
    assert employer["company_domain"] == "aalto.fi"
    assert employer["company_logo_url"] == S2

    junk = stored_listing({
        "company": "Aalto University",
        "company_logo_url": "javascript:alert(1)",
        "company_domain": "www.aalto.fi",
        "application_url": "https://freehire.me/jobs/aalto-university-x",
    })
    assert junk["company"] == "Aalto University"
    assert junk["company_domain"] == "aalto.fi"
    assert junk["company_logo_url"] == S2


def test_upstream_fixtures_keep_real_logos_and_drop_board_domains() -> None:
    remotive = _parse_remotive(load("remotive_jobs.json"), EMPTY_PROFILE)
    assert remotive[0]["company_logo_url"] == "https://remotive.com/job/2091138/logo"
    assert remotive[0]["company_domain"] is None

    jobicy = _parse_jobicy(load("jobicy_jobs.json"), EMPTY_PROFILE)
    assert jobicy[0]["company_logo_url"] == (
        "https://jobicy.com/data/server-nyc0409/galaxy/mercury/2026/06/c69aad11-221.webp"
    )
    assert jobicy[0]["company_domain"] is None

    himalayas = _parse_himalayas(load("himalayas_jobs.json"), EMPTY_PROFILE)
    assert himalayas[0]["company_logo_url"] is None
    assert himalayas[0]["company_domain"] is None
    assert himalayas[1]["company"] == "LivaNova"
    assert himalayas[1]["company_logo_url"] == "https://cdn-images.himalayas.app/zhpi1m61l2ihye3807m6r6z838hp"
    assert himalayas[1]["company_domain"] is None

    remoteok = _parse_remoteok(load("remoteok_jobs.json"), EMPTY_PROFILE)
    assert remoteok
    assert all(job["company_logo_url"] is None and job["company_domain"] is None for job in remoteok)

    for parser, name, company in (
        (_parse_greenhouse, "greenhouse_jobs.json", "Cloudflare"),
        (_parse_lever, "lever_postings.json", "Leverdemo"),
        (_parse_ashby, "ashby_jobs.json", "Ramp"),
    ):
        jobs = parser(load(name), company, EMPTY_PROFILE)
        assert jobs
        assert all(job["company_domain"] is None for job in jobs)


def _freehire_jobs(monkeypatch, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    class Response:
        status_code = 200

        def json(self) -> dict[str, Any]:
            return {"data": items}

    monkeypatch.setattr(freehire_api.httpx, "get", lambda *args, **kwargs: Response())
    return FreehireClient("https://freehire.me", timeout_seconds=5).search_jobs(
        target_roles=["Engineer"],
        locations=[],
        max_days_old=7,
    )


def _freehire_item(**extra: Any) -> dict[str, Any]:
    item = {
        "public_slug": "aalto-university-x",
        "title": "Research Engineer",
        "company": "Aalto University",
        "posted_at": "2026-12-22T10:43:44Z",
        "url": "",
        "description": "Role",
    }
    item.update(extra)
    return item


def test_freehire_maps_employer_url_and_keeps_explicit_logo(monkeypatch) -> None:
    employer = _freehire_jobs(monkeypatch, [_freehire_item(url="https://www.aalto.fi/careers/role")])
    assert employer[0]["company_domain"] == "aalto.fi"
    assert employer[0]["company_logo_url"] == S2
    assert employer[0]["company"] == "Aalto University"

    board = _freehire_jobs(monkeypatch, [_freehire_item(url="https://freehire.me/jobs/aalto-university-x")])
    assert board[0]["application_url"] == "https://freehire.me/jobs/aalto-university-x"
    assert board[0]["company_domain"] is None
    assert board[0]["company_logo_url"] is None

    explicit = _freehire_jobs(monkeypatch, [_freehire_item(
        url="https://freehire.me/jobs/aalto-university-x",
        company_logo="https://cdn.example.com/aalto.png",
    )])
    assert explicit[0]["company_logo_url"] == "https://cdn.example.com/aalto.png"
    assert explicit[0]["company_domain"] is None

    enriched = _freehire_jobs(monkeypatch, [_freehire_item(
        url="https://freehire.me/jobs/aalto-university-x",
        enrichment={"company_website": "https://www.aalto.fi"},
    )])
    assert enriched[0]["company_domain"] == "aalto.fi"
    assert enriched[0]["company_logo_url"] == S2

    adzuna = _freehire_jobs(monkeypatch, [_freehire_item(
        url="https://www.adzuna.co.uk/jobs/view/1",
        company_logo="https://icons.duckduckgo.com/ip3/adzuna.co.uk.ico",
        description='<u>האחריות שלך תכלול:</u> <a href="https://www.aalto.fi/careers">Apply</a>',
    )])
    assert adzuna[0]["company_domain"] == "aalto.fi"
    assert adzuna[0]["company_logo_url"] == S2
    assert "<" not in (adzuna[0]["description"] or "")
    assert "האחריות שלך תכלול:" in (adzuna[0]["description"] or "")


def test_jobspy_board_urls_are_not_company_domains() -> None:
    base = {
        "site": "linkedin",
        "id": "1",
        "title": "Engineer",
        "company": "Aalto University",
        "date_posted": "2026-12-20",
        "job_url": "https://www.linkedin.com/jobs/view/1",
    }
    linkedin = row_to_job(base)
    assert linkedin is not None
    assert linkedin["company_domain"] is None
    assert linkedin["company_logo_url"] is None

    indeed = row_to_job({**base, "site": "indeed", "job_url": "https://in.indeed.com/viewjob?jk=1"})
    assert indeed is not None
    assert indeed["company_domain"] is None
    assert indeed["company_logo_url"] is None

    marked = row_to_job({**base, "company_logo": "https://cdn.example.com/aalto.png"})
    assert marked is not None
    assert marked["company_logo_url"] == "https://cdn.example.com/aalto.png"
    assert marked["company_domain"] is None

    direct = row_to_job({
        **base,
        "site": "indeed",
        "job_url": "https://in.indeed.com/viewjob?jk=1",
        "job_url_direct": "https://www.aalto.fi/en/open-positions/1",
    })
    assert direct is not None
    assert direct["application_url"] == "https://www.aalto.fi/en/open-positions/1"
    assert direct["company_domain"] == "aalto.fi"
    assert direct["company_logo_url"] == S2
