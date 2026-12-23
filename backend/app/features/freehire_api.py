from __future__ import annotations

import logging
import re
from typing import Any

import httpx

from app.core.errors import ApiError
from app.features.job_listing import (
    application_url,
    company_mark_inputs,
    requirements,
    resolve_company_mark,
    salary,
    source_label_for,
    timestamp,
)

logger = logging.getLogger(__name__)

_COUNTRY_CODES = {
    "india": "in",
    "united states": "us",
    "usa": "us",
    "us": "us",
    "united kingdom": "gb",
    "uk": "gb",
    "canada": "ca",
    "germany": "de",
    "australia": "au",
    "singapore": "sg",
    "netherlands": "nl",
    "france": "fr",
    "ireland": "ie",
    "new zealand": "nz",
    "united arab emirates": "ae",
    "uae": "ae",
    "pakistan": "pk",
    "bangladesh": "bd",
    "sri lanka": "lk",
    "nepal": "np",
}


def _country_code(country: str | None) -> str | None:
    text = " ".join(str(country or "").split()).casefold()
    if not text:
        return None
    if re.fullmatch(r"[a-z]{2}", text):
        return text
    return _COUNTRY_CODES.get(text)


class FreehireClient:
    """Read-only adapter for the public FreeHire job-search API.

    FreeHire is used as a best-effort source. It does not require credentials,
    and failures are surfaced as source-specific errors so another source can
    still complete the sync.
    """

    def __init__(self, base_url: str = "https://freehire.me", *, timeout_seconds: float = 15.0):
        self.base_url = (base_url or "https://freehire.me").rstrip("/")
        self.timeout_seconds = timeout_seconds

    def search_jobs(
        self,
        target_roles: list[str],
        locations: list[str],
        *,
        results_per_page: int = 25,
        max_days_old: int | None = 7,
        country: str | None = None,
        city: str | None = None,
    ) -> list[dict[str, Any]]:
        roles = [str(role).strip() for role in (target_roles or []) if str(role).strip()][:3]
        locs = [str(location).strip() for location in (locations or []) if str(location).strip()]
        query = " OR ".join(roles) if roles else "Software Engineer"
        clean_country = country or ""
        clean_city = city or ""
        if not clean_country and not clean_city and locs:
            from app.features.job_search_profile import split_location

            parsed_city, parsed_country, _ = split_location(locs[0])
            clean_city = clean_city or parsed_city
            clean_country = clean_country or parsed_country
        params: dict[str, Any] = {
            "q": query,
            "limit": max(1, min(int(results_per_page or 25), 50)),
            "offset": 0,
        }
        # FreeHire has separate geography filters; never append location to the text query.
        code = _country_code(clean_country)
        if code:
            params["countries"] = code
        if clean_city:
            params["cities"] = clean_city
        if max_days_old is not None:
            params["posted_within_days"] = max(1, int(max_days_old))

        try:
            response = httpx.get(
                f"{self.base_url}/api/v1/jobs/search",
                params=params,
                headers={"Accept": "application/json", "User-Agent": "career-copilot-job-search/1.0"},
                timeout=httpx.Timeout(self.timeout_seconds),
            )
        except (httpx.TimeoutException, httpx.NetworkError) as exc:
            logger.warning("freehire_unavailable error=%s", exc)
            raise ApiError(503, "freehire_unavailable", "FreeHire is temporarily unavailable.") from exc

        if response.status_code == 404:
            raise ApiError(503, "freehire_endpoint_unavailable", "FreeHire search is not available.")
        if response.status_code == 429:
            raise ApiError(429, "freehire_rate_limited", "FreeHire rate limit reached. Try again later.")
        if response.status_code >= 500:
            raise ApiError(503, "freehire_unavailable", "FreeHire is temporarily unavailable.")
        if response.status_code >= 400:
            raise ApiError(502, "freehire_request_rejected", "FreeHire rejected the job search request.")

        try:
            body = response.json()
        except ValueError as exc:
            raise ApiError(502, "freehire_response_unreadable", "FreeHire returned unreadable job data.") from exc

        raw_results = body.get("data") if isinstance(body, dict) else None
        if not isinstance(raw_results, list):
            return []

        jobs: list[dict[str, Any]] = []
        for item in raw_results:
            if not isinstance(item, dict):
                continue
            raw_id = item.get("public_slug") or item.get("id")
            slug = str(raw_id).strip() if isinstance(raw_id, (int, str)) and not isinstance(raw_id, bool) else ""
            title = item["title"].strip() if isinstance(item.get("title"), str) else ""
            company = item["company"].strip() if isinstance(item.get("company"), str) else ""
            if not slug or len(slug) > 200 or not title or not company:
                continue
            description = _clean_text(item.get("description"))[:20_000]
            enrichment = item.get("enrichment") if isinstance(item.get("enrichment"), dict) else {}
            external = application_url(item.get("url"))
            public_slug = item.get("public_slug")
            permalink = (
                f"https://freehire.me/jobs/{public_slug}"
                if isinstance(public_slug, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,199}", public_slug)
                else None
            )
            apply_url = application_url(item.get("apply_url"))
            raw_posted = item.get("posted_at") or item.get("date")
            published_at = timestamp(item.get("posted_at")) or timestamp(item.get("date"))
            if not published_at:
                # Drop undated listings so stale jobs never appear as fresh.
                continue
            precision = (
                "datetime"
                if isinstance(raw_posted, str) and ("T" in raw_posted or ":" in raw_posted)
                else "date"
            )
            raw_source = str(item.get("source") or "").strip().casefold()
            original_source = raw_source if raw_source and raw_source != "freehire" else None
            mode = str(item.get("work_mode") or "").strip().casefold()
            employment = str(
                item.get("employment_type") or enrichment.get("employment_type") or ""
            ).strip().casefold()
            link = external or permalink
            destination = "source_reported" if external else "provider_listing" if permalink else None
            if not link and apply_url:
                link = apply_url
                destination = "provider_listing"
            logos, domains, websites = company_mark_inputs(item)
            logo_url, domain_name = resolve_company_mark(
                logo=logos,
                domain=domains,
                website=websites,
                application=link,
            )
            job = {
                "source": "freehire",
                "original_source": original_source,
                "source_label": source_label_for("freehire", original_source),
                "external_id": slug,
                "title": title[:300],
                "company": company[:200],
                "location": str(item.get("location") or "").strip()[:200] or None,
                "description": description,
                "application_url": link,
                "destination_kind": destination,
                **salary(enrichment),
                "published_at": published_at,
                "published_at_precision": precision,
                "requirements": requirements(item.get("skills")),
                "work_mode": {"on-site": "onsite", "onsite": "onsite", "hybrid": "hybrid", "remote": "remote"}.get(mode),
                "employment_type": employment if employment in {"full-time", "part-time", "contract", "internship", "temporary"} else None,
                "company_logo_url": logo_url,
                "company_domain": domain_name,
            }
            jobs.append(job)
        return jobs


def _clean_text(value: Any) -> str:
    text = str(value or "")
    text = re.sub(r"<\s*br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"</(p|li|ul|ol|div|h\d)>", "\n", text, flags=re.I)
    text = re.sub(r"</?(?:p|br|ul|ol|li|div|span|a|strong|em|b|i|h[1-6])\b[^>]*>", " ", text, flags=re.I)
    return re.sub(r"[ \t]+", " ", text).strip()
