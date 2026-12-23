"""Job catalog, recommendations, and saved jobs."""
import logging
import threading
import time as clock
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Query
from pydantic import ValidationError

from app.api.routers.bootstrap import invalidate_job_bootstrap
from app.api.schemas import JobRecommendationGenerate, JobSearchProfileUpdate, SavedJobPatch
from app.api.support import utc_now
from app.core.config import Settings, get_settings
from app.core.errors import ApiError
from app.database.repository import (
    client_for,
    owned_row,
    sort_rows_by_recency,
    write_activity,
)
from app.features.auth.service import (
    CurrentUser,
    get_current_user,
)
from app.features.career_matching import (
    ALGORITHM_VERSION as CAREER_MATCH_ALGORITHM_VERSION,
)
from app.features.career_matching import (
    candidate_skill_evidence,
    score_job,
)
from app.features.job_adapters import build_source_adapters
from app.features.job_discovery import (
    ALGORITHM,
    METHOD,
    SHORTLIST,
    CatalogFilters,
    DiscoveryPreferences,
    catalog_params,
    listing,
    normalized,
    preference_values,
    rank,
)
from app.features.job_listing import eligibility, stored_listing
from app.features.job_search_profile import JobSearchProfile, build_search_profile
from app.features.job_sources import (
    deduplicate_jobs,
    filter_fresh_jobs,
    get_user_sync_lock,
    run_sources_concurrently,
)

JOB_RANK_METHOD = "confirmed-resume-keywords"

logger = logging.getLogger(__name__)

router = APIRouter()


def _fresh_window(settings: Settings) -> int:
    return max(1, int(getattr(settings, "jobs_default_max_days_old", 7)))


@router.get("/jobs")
def list_jobs(user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    client = client_for(settings, user)
    jobs = (
        client
        .table("jobs")
        .select("*")
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    return deduplicate_jobs([listing(job) for job in filter_fresh_jobs(jobs, max_days_old=_fresh_window(settings))])


@router.get("/jobs/catalog")
def search_catalog(
    filters: Annotated[CatalogFilters, Query()],
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    effective = filters if filters.posted_days is not None else filters.model_copy(
        update={"posted_days": _fresh_window(settings)}
    )
    result = client_for(settings, user).rpc("search_stored_jobs", catalog_params(effective))
    return {**result, "jobs": deduplicate_jobs([listing(job) for job in result["jobs"]]), "scope": "stored_catalog",
            "offset": filters.offset, "limit": filters.limit}


@router.get("/jobs/discovery-preferences")
def get_discovery_preferences(
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    return preference_values(client_for(settings, user), user.id)


@router.put("/jobs/discovery-preferences")
def set_discovery_preferences(
    payload: DiscoveryPreferences,
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    if payload.requires_sponsorship and not payload.sponsorship_country.strip():
        raise ApiError(422, "destination_required", "Enter the country where you require sponsorship.")
    if payload.relevant_years is not None and not payload.target_role.strip():
        raise ApiError(422, "target_role_required", "Enter the role that your experience applies to.")
    saved = {
        field: " ".join(value.split()) if isinstance(value, str) else value
        for field, value in payload.model_dump().items()
    }
    client = client_for(settings, user)
    rows = (
        client.table("job_discovery_preferences").select("preferences")
        .eq("user_id", str(user.id)).limit(1).execute().data or []
    )
    stored = dict(rows[0].get("preferences") or {}) if rows and isinstance(rows[0].get("preferences"), dict) else {}
    if isinstance(stored.get("search_profile"), dict):
        saved["search_profile"] = stored["search_profile"]
    client.table("job_discovery_preferences").upsert({
        "user_id": str(user.id), "preferences": saved,
    }).execute()
    return saved


def _structured_skills(version: dict[str, Any]) -> list[str]:
    structured = version.get("structured_content") or version.get("structured_sections") or {}
    sections = structured.get("sections", {}) if isinstance(structured, dict) else {}
    skills: list[str] = []
    if isinstance(sections, dict):
        for name, values in sections.items():
            if normalized(str(name)) in {"skills", "technical skills", "technologies", "tools", "tech stack"}:
                if isinstance(values, str):
                    values = [values]
                if isinstance(values, list):
                    skills.extend(term for value in values if isinstance(value, str) for term in value.split(","))
    return skills


def _active_confirmed_resume(client, user) -> dict[str, Any] | None:
    resumes = (
        client.table("resumes").select("id").eq("user_id", str(user.id))
        .eq("is_active", True).is_("deleted_at", "null").limit(1).execute().data or []
    )
    if not resumes:
        return None
    versions = (
        client.table("resume_versions").select("*").eq("resume_id", str(resumes[0]["id"]))
        .eq("user_id", str(user.id)).eq("extraction_status", "confirmed")
        .execute().data or []
    )
    ordered = sort_rows_by_recency(versions, desc=True)
    return ordered[0] if ordered else None


def _preferences_bundle(client, user) -> dict[str, Any]:
    discovery = preference_values(client, user.id)
    pref_rows = (
        client.table("candidate_preferences").select("target_roles,locations")
        .eq("user_id", str(user.id)).limit(1).execute().data or []
    )
    row = pref_rows[0] if pref_rows else {}
    raw_roles = row.get("target_roles") or []
    roles = (
        [" ".join(str(r).split())[:100] for r in raw_roles[:3] if str(r).strip()]
        if isinstance(raw_roles, list)
        else []
    )
    raw_locations = row.get("preferred_locations") or row.get("locations") or []
    locations = (
        [" ".join(str(loc).split())[:100] for loc in raw_locations[:3] if str(loc).strip()]
        if isinstance(raw_locations, list)
        else []
    )
    pref_rows = (
        client.table("job_discovery_preferences").select("preferences")
        .eq("user_id", str(user.id)).limit(1).execute().data or []
    )
    stored = pref_rows[0].get("preferences") if pref_rows and isinstance(pref_rows[0].get("preferences"), dict) else {}
    overrides = stored.get("search_profile") if isinstance(stored.get("search_profile"), dict) else None
    return {
        "discovery": discovery,
        "roles": roles,
        "locations": locations,
        "overrides": overrides,
        "role": discovery.target_role or (roles[0] if roles else ""),
        "location": discovery.mandatory_location or (locations[0] if locations else ""),
    }


def _resolve_search_profile(client, user) -> tuple[JobSearchProfile, dict[str, Any]]:
    version = _active_confirmed_resume(client, user)
    bundle = _preferences_bundle(client, user)
    resume_text = ""
    structured: list[str] = []
    if version:
        resume_text = version.get("plain_text") or version.get("raw_text") or ""
        structured = _structured_skills(version)
    profile = build_search_profile(
        resume_text=resume_text,
        structured_skills=structured,
        preferred_role=bundle["role"],
        preferred_roles=bundle["roles"],
        preferred_location=bundle["location"] or (bundle["locations"][0] if bundle["locations"] else ""),
        relevant_years=bundle["discovery"].relevant_years,
    )
    overrides = bundle["overrides"]
    if overrides:
        profile = profile.with_overrides(overrides)
    meta = {
        "resume_used": bool(version),
        "resume_version_id": version.get("id") if version else None,
        "override_saved": bool(overrides),
    }
    return profile, meta


@router.get("/jobs/search-profile")
def get_job_search_profile(
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    profile, meta = _resolve_search_profile(client_for(settings, user), user)
    return {**profile.as_dict(), **meta}


@router.put("/jobs/search-profile")
def set_job_search_profile(
    payload: JobSearchProfileUpdate,
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    rows = (
        client.table("job_discovery_preferences").select("preferences")
        .eq("user_id", str(user.id)).limit(1).execute().data or []
    )
    stored = dict(rows[0].get("preferences") or {}) if rows and isinstance(rows[0].get("preferences"), dict) else {}
    stored["search_profile"] = payload.model_dump()
    client.table("job_discovery_preferences").upsert({
        "user_id": str(user.id), "preferences": stored,
    }).execute()
    profile, meta = _resolve_search_profile(client, user)
    return {**profile.as_dict(), **meta}


@router.post("/jobs/external/sync")
def sync_external_jobs(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    now = clock.monotonic()
    last = _external_sync_last.get(str(user.id), 0.0)
    if now - last < _EXTERNAL_SYNC_COOLDOWN_SECONDS:
        raise ApiError(
            429,
            "jobs_sync_cooldown",
            f"Wait {int(_EXTERNAL_SYNC_COOLDOWN_SECONDS - (now - last))}s before syncing external jobs again.",
        )
    lock = get_user_sync_lock(str(user.id))
    if not lock.acquire(blocking=False):
        raise ApiError(429, "jobs_sync_busy", "An external job sync is already running. Try again shortly.")
    try:
        client = client_for(settings, user)
        result = _sync_user_jobs(client, user, settings)
        _external_sync_last[str(user.id)] = clock.monotonic()
        write_activity(
            client,
            user,
            "jobs_external_synced",
            f"Synced {result['created'] + result['updated']} external jobs "
            f"({result['created']} new, {result['updated']} updated)",
            "jobs",
            None,
        )
        return result
    finally:
        lock.release()


_external_sync_last: dict[str, float] = {}
_EXTERNAL_SYNC_COOLDOWN_SECONDS = 60.0
_NEW_JOB_COLUMNS = (
    "original_source",
    "source_label",
    "published_at_precision",
    "company_logo_url",
    "company_domain",
)

_saved_job_lock = threading.RLock()


def _freehire_adapter(settings: Settings, profile: JobSearchProfile, max_days: int):
    def run() -> list[dict[str, Any]]:
        from app.features.ai_job_search import AiJobSearchClient

        client = AiJobSearchClient(
            getattr(settings, "freehire_api_url", "https://freehire.me"),
            timeout_seconds=float(getattr(settings, "freehire_timeout_seconds", 15.0)),
        )
        return client.search_jobs(
            target_roles=profile.titles,
            locations=[],
            results_per_page=int(getattr(settings, "freehire_results_per_page", 25)),
            max_days_old=max_days,
            country=profile.country or None,
            city=profile.city or None,
        )

    return run


def _write_job(client, job_id: str | None, payload: dict[str, Any], *, update: bool) -> bool:
    """Write a job row; retry without new columns when the migration was not run yet."""
    attempts = [payload]
    legacy = {key: value for key, value in payload.items() if key not in _NEW_JOB_COLUMNS}
    if len(legacy) != len(payload):
        attempts.append(legacy)
    for attempt in attempts:
        try:
            if update:
                client.table("jobs").update(attempt).eq("id", job_id).execute()
            else:
                client.table("jobs").insert(attempt).execute()
            return True
        except ApiError as exc:
            if attempt is not attempts[-1]:
                continue
            if not update and exc.status_code == 409:
                rows = (
                    client.table("jobs").update(attempt)
                    .eq("source", attempt.get("source"))
                    .eq("external_id", attempt.get("external_id"))
                    .execute().data
                )
                if rows:
                    return True
                raise
            raise
    return False


def _sync_user_jobs(client, user, settings: Settings) -> dict[str, Any]:
    profile, meta = _resolve_search_profile(client, user)
    max_days = _fresh_window(settings)
    adapters = [
        ("freehire", bool(getattr(settings, "freehire_enabled", True)), _freehire_adapter(settings, profile, max_days))
    ]
    adapters.extend(build_source_adapters(settings, profile))
    cache_namespace = (
        "jobs-v2",
        tuple(profile.titles[:3]),
        tuple(sorted(skill.casefold() for skill in profile.skills[:12])),
        profile.experience_level,
        profile.country.casefold(),
        profile.city.casefold(),
        bool(profile.remote_only),
        max_days,
    )
    fetched, statuses = run_sources_concurrently(
        adapters,
        cache_namespace=cache_namespace,
        timeout_seconds=float(getattr(settings, "job_source_timeout_seconds", 12.0)),
        max_days_old=max_days,
        experience_level=profile.experience_level,
    )
    created = 0
    updated = 0
    stamp = utc_now()
    for job in fetched:
        source = str(job.get("source") or "")
        external_id = str(job.get("external_id") or "")
        if not source or not external_id:
            continue
        identity = {"source": source, "external_id": external_id}
        existing = (
            client.table("jobs").select("id,published_at")
            .eq("source", source).eq("external_id", external_id)
            .limit(1).execute().data or []
        )
        payload = {**job, **identity, "last_observed_at": stamp}
        if payload.get("published_at") is None or (existing and existing[0].get("published_at")):
            payload.pop("published_at", None)
        if existing:
            if _write_job(client, existing[0]["id"], payload, update=True):
                updated += 1
            continue
        insert = {**payload, "id": str(uuid4()), "created_at": stamp, "retrieved_at": stamp}
        if _write_job(client, None, insert, update=False):
            created += 1
    return {
        "workflow": "multi-source-v2",
        "providers": [name for name, state in statuses.items() if state.get("status") == "ok"],
        "configured": any(state.get("status") != "skipped" for state in statuses.values()),
        "fetched": len(fetched),
        "created": created,
        "updated": updated,
        "sources": statuses,
        "synced_at": stamp,
        "roles": profile.titles,
        "locations": [part for part in (profile.city, profile.country) if part],
        "profile": profile.as_dict(),
        **meta,
    }


def schedule_background_sync(user: CurrentUser, settings: Settings) -> None:
    """Kick a best-effort job sync after a resume is confirmed. Never blocks the request."""
    user_id = str(user.id)

    def run() -> None:
        lock = get_user_sync_lock(user_id)
        if not lock.acquire(blocking=False):
            return
        try:
            _sync_user_jobs(client_for(settings, user), user, settings)
        except Exception as exc:
            logger.warning("jobs_background_sync_failed error=%s", type(exc).__name__)
        finally:
            lock.release()

    threading.Thread(target=run, name="jobs-background-sync", daemon=True).start()


@router.get("/jobs/{job_id}")
def get_job(
    job_id: UUID, user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    rows = (
        client_for(settings, user)
        .table("jobs")
        .select("*")
        .eq("id", str(job_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return listing(rows[0])
    snapshot = (
        client_for(settings, user).table("saved_jobs").select("*")
        .eq("user_id", str(user.id)).eq("job_id", str(job_id)).limit(1).execute().data or []
    )
    if not snapshot:
        raise ApiError(404, "job_not_found", "The job was not found.")
    return _saved_snapshot(snapshot[0])


def _confirmed_version(client, user, version_id):
    version = owned_row(client, "resume_versions", version_id, user)
    if version.get("extraction_status") != "confirmed":
        raise ApiError(409, "confirmed_resume_required", "Confirm the extracted resume before generating job recommendations.")
    resume = owned_row(client, "resumes", version["resume_id"], user)
    if resume.get("deleted_at"):
        raise ApiError(409, "resume_deleted", "The selected resume was deleted. Activate another resume first.")
    return version, resume


def _active_confirmed_version(client, user, version_id):
    version, resume = _confirmed_version(client, user, version_id)
    if not resume.get("is_active"):
        raise ApiError(409, "active_resume_changed", "Activate this resume before generating job recommendations.")
    newest = client.table("resume_versions").select("id").eq("resume_id", str(resume["id"])).eq(
        "user_id", str(user.id),
    ).order("version_number", desc=True).order("created_at", desc=True).limit(1).execute().data or []
    if not newest or str(newest[0]["id"]) != str(version["id"]):
        raise ApiError(409, "active_resume_changed", "Your resume changed. Use the current confirmed version.")
    return version


def _rank_discovery(client, user, version_id, payload, settings: Settings):
    version = _active_confirmed_version(client, user, version_id)
    preferences = preference_values(client, user.id)
    max_days = _fresh_window(settings)
    payload_dump = payload.model_dump()
    if payload_dump.get("posted_days") is None:
        payload_dump["posted_days"] = max_days
    try:
        filters = CatalogFilters.model_validate({
            **payload_dump, "location": payload.location or "", "work_mode": payload.work_mode or "",
        })
    except ValidationError as exc:
        raise ApiError(422, "invalid_discovery_filters", "Choose supported catalog filters.") from exc
    if filters.availability == "unavailable":
        raise ApiError(422, "unavailable_in_recommendations", "Use Explore jobs to find unavailable listings.")
    if payload.salary_min is not None and (not payload.salary_currency or not payload.salary_period):
        raise ApiError(422, "salary_units_required", "Choose a currency and pay period for a salary threshold.")
    result = client.rpc("search_stored_jobs", catalog_params(
        filters, role=preferences.target_role, limit=SHORTLIST, offset=0,
        salary_min=payload.salary_min, salary_currency=payload.salary_currency, salary_period=payload.salary_period,
    ))
    # Use the confirmed version alone; exposing exact snippets would create another private derivative.
    raw_text = version.get("plain_text") or version.get("raw_text") or ""
    structured = version.get("structured_content") or version.get("structured_sections") or {}
    sections = structured.get("sections", {}) if isinstance(structured, dict) else {}
    skills = []
    if isinstance(sections, dict):
        for name, values in sections.items():
            if normalized(str(name)) in {"skills", "technical skills", "technologies", "tools", "tech stack"}:
                if isinstance(values, str):
                    values = [values]
                if isinstance(values, list):
                    skills.extend(term for value in values if isinstance(value, str) for term in value.split(","))
    ranked = [rank(listing(job), raw_text, skills, preferences) for job in result["jobs"]]
    ranked = [row for row in ranked if row["job"]["availability"] != "source_reports_unavailable"]
    if preferences.hide_conflicts:
        ranked = [row for row in ranked if row["eligibility"]["status"] != "explicit_conflict"]
    if payload.sort == "relevance":
        ranked.sort(key=lambda row: (
            row["eligibility"]["status"] == "explicit_conflict", -row["match_score"], str(row["job"]["id"]),
        ))
    confirmed_again = _active_confirmed_version(client, user, version_id)
    if confirmed_again.get("confirmed_source_revision_id") != version.get("confirmed_source_revision_id"):
        raise ApiError(409, "active_resume_changed", "Your resume changed. Reload recommendations.")
    page = ranked[payload.offset:payload.offset + payload.limit]
    records = [{
        "user_id": str(user.id), "job_id": str(row["job"]["id"]),
        "resume_version_id": str(version["id"]), "source_revision_id": version.get("confirmed_source_revision_id"),
        "algorithm_version": ALGORITHM, "method": METHOD, "match_score": row["match_score"],
        "match_breakdown": row["match_breakdown"], "evidence": row["evidence"],
    } for row in page]
    stored = client.table("job_recommendations").upsert(records).execute().data if records else []
    by_id = {str(rec["job_id"]): rec["id"] for rec in stored}
    latest = _active_confirmed_version(client, user, version_id)
    if latest.get("confirmed_source_revision_id") != version.get("confirmed_source_revision_id"):
        raise ApiError(409, "active_resume_changed", "Your resume changed. Reload recommendations.")
    return {
        "resume_version_id": version["id"], "source_revision_id": version.get("confirmed_source_revision_id"),
        "algorithm_version": ALGORITHM, "recommendations": [{**row, "id": by_id[str(row["job"]["id"])]} for row in page],
        "total": len(ranked), "catalog_total": result["total"], "shortlist_limit": SHORTLIST,
        "scope": "filtered_catalog_shortlist", "offset": payload.offset, "limit": payload.limit,
    }


@router.get("/job-recommendations")
def list_job_recommendations(
    resume_version_id: UUID | None = None,
    algorithm_version: str | None = None,
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    client = client_for(settings, user)
    query = client.table("job_recommendations").select("*").eq("user_id", str(user.id))
    if resume_version_id:
        if algorithm_version == ALGORITHM:
            version = _active_confirmed_version(client, user, resume_version_id)
            query = query.eq("algorithm_version", ALGORITHM)
            if revision := version.get("confirmed_source_revision_id"):
                query = query.eq("source_revision_id", str(revision))
            else:
                query = query.is_("source_revision_id", "null")
        else:
            version, _ = _confirmed_version(client, user, resume_version_id)
        query = query.eq("resume_version_id", str(version["id"]))
    if algorithm_version == ALGORITHM and not resume_version_id:
        raise ApiError(422, "resume_version_required", "Choose an active confirmed resume to read current recommendations.")
    rows = sort_rows_by_recency(query.execute().data or [], desc=True)
    rows = [row for row in rows if (row.get("algorithm_version") == ALGORITHM)
            == (algorithm_version == ALGORITHM)]
    ids = [row["job_id"] for row in rows if row.get("job_id")]
    jobs = client.table("jobs").select("*").in_("id", ids).execute().data if ids else []
    fresh_ids = {str(job["id"]) for job in filter_fresh_jobs(jobs or [], max_days_old=_fresh_window(settings))}
    by_id = {str(job["id"]): listing(job) for job in jobs or []}
    return [
        {**row, "job": by_id.get(str(row.get("job_id")))}
        for row in rows
        if str(row.get("job_id")) in fresh_ids
    ]


@router.post("/job-recommendations/generate")
async def generate_job_recommendations(
    payload: JobRecommendationGenerate,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Rank the latest catalog subset with the existing deterministic scorer."""
    client = client_for(settings, user)
    version_id = payload.resume_version_id
    if not version_id:
        active = client.table("resumes").select("id").eq("user_id", str(user.id)).eq("is_active", True).is_("deleted_at", "null").limit(1).execute().data or []
        if not active:
            raise ApiError(409, "active_resume_required", "Activate a confirmed resume before generating job recommendations.")
        versions = client.table("resume_versions").select("*").eq("resume_id", active[0]["id"]).eq("user_id", str(user.id)).execute().data or []
        latest = sort_rows_by_recency(versions, desc=True)[:1]
        if not latest:
            raise ApiError(409, "confirmed_resume_required", "Confirm the extracted resume before generating job recommendations.")
        version_id = latest[0]["id"]
    if payload.algorithm_version == ALGORITHM:
        return _rank_discovery(client, user, version_id, payload, settings)
    version, _ = _confirmed_version(client, user, version_id)
    skills, evidence_text = candidate_skill_evidence(client, str(user.id), {}, version)
    jobs = [
        listing(job) for job in (
            client.table("jobs").select("*").order("created_at", desc=True).order("id")
            .limit(500).execute().data or []
        ) if job.get("availability") != "source_reports_unavailable"
    ]
    jobs = filter_fresh_jobs(jobs, max_days_old=_fresh_window(settings))
    if payload.location and (needle := payload.location.strip().casefold()):
        jobs = [job for job in jobs if needle in str(job.get("location") or "").casefold()]
    if payload.work_mode and (mode := payload.work_mode.strip().casefold()):
        mode = "onsite" if mode == "on-site" else mode
        jobs = [job for job in jobs if mode == str(job.get("work_mode") or "").casefold()]
    if payload.salary_min is not None:
        if not payload.salary_currency or not payload.salary_period:
            raise ApiError(422, "salary_units_required", "Choose a currency and pay period for a salary threshold.")
        jobs = [
            job for job in jobs
            if job["salary_min"] is not None and job["salary_min"] >= payload.salary_min
            and job["salary_currency"] == payload.salary_currency
            and job["salary_period"] == payload.salary_period
        ]

    ranked = sorted(
        (score_job(job, skills, evidence_text) for job in jobs),
        key=lambda row: (-row["match_score"], str(row["job"]["id"])),
    )
    page = ranked[payload.offset : payload.offset + payload.limit]
    records = [
        {
            "user_id": str(user.id),
            "job_id": str(row["job"]["id"]),
            "resume_version_id": str(version["id"]),
            "source_revision_id": version.get("confirmed_source_revision_id"),
            "match_score": row["match_score"],
            "match_breakdown": row["match_breakdown"],
            "evidence": row["evidence"],
            "algorithm_version": CAREER_MATCH_ALGORITHM_VERSION,
            "method": JOB_RANK_METHOD,
        }
        for row in page
    ]
    stored = client.table("job_recommendations").upsert(records).execute().data if records else []
    by_job_id = {str(row["job_id"]): row for row in stored or []}
    ai_by_job_id: dict[str, dict[str, Any]] = {}
    agent_meta: dict[str, Any] = {"mode": "evidence", "provider": None}
    if getattr(settings, "ai_job_matching_enabled", False) and page:
        from app.features.job_agent import rank_jobs_with_agent

        profile_rows = client.table("profiles").select("*").eq("id", str(user.id)).limit(1).execute().data or []
        pref_rows = client.table("job_discovery_preferences").select("*").eq("user_id", str(user.id)).limit(1).execute().data or []
        ranked_out, rank_provider = await rank_jobs_with_agent(
            settings,
            candidate={
                "profile": profile_rows[0] if profile_rows else {},
                "preferences": pref_rows[0] if pref_rows else {},
                "skills": sorted(skills),
                "confirmed_evidence": evidence_text,
            },
            jobs=[row["job"] for row in page],
        )
        for ev in ranked_out.get("evaluations") or []:
            ai_by_job_id[str(ev.get("job_id") or "")] = ev
        agent_meta = {"mode": "ai_assisted" if rank_provider != "deterministic_fallback" else "evidence", "provider": rank_provider}

    return {
        "resume_version_id": version["id"],
        "source_revision_id": version.get("confirmed_source_revision_id"),
        "algorithm_version": CAREER_MATCH_ALGORITHM_VERSION,
        "recommendations": [
            {
                **by_job_id[str(row["job"]["id"])],
                "job": row["job"],
                "eligibility": eligibility(row["job"]),
                **({"ai_evaluation": ai_by_job_id[str(row["job"]["id"])]} if str(row["job"]["id"]) in ai_by_job_id else {}),
            }
            for row in page
        ],
        "agent": agent_meta,
    }


def _saved_snapshot(row):
    return stored_listing({
        **{key: row.get(key) for key in ("title", "company", "location", "work_mode", "source")},
        "id": str(row.get("job_id")),
        "title": row.get("title") or "Saved listing",
        "company": row.get("company") or "",
        "availability": "catalog_unavailable",
    }) | {"availability": "catalog_unavailable"}


@router.get("/saved-jobs")
def list_saved_jobs(
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    client = client_for(settings, user)
    rows = (
        client.table("saved_jobs")
        .select("*")
        .eq("user_id", str(user.id))
        .execute()
        .data
        or []
    )
    rows.sort(
        key=lambda row: str(row.get("updated_at") or row.get("saved_at") or ""),
        reverse=True,
    )
    job_ids = [str(row.get("job_id")) for row in rows if row.get("job_id")]
    jobs = (
        client.table("jobs")
        .select("*")
        .in_("id", job_ids)
        .execute()
        .data
        if job_ids
        else []
    )
    by_id = {str(job["id"]): job for job in (jobs or [])}
    output = []
    for row in rows:
        job = by_id.get(str(row.get("job_id")))
        item = dict(row)
        item["jobs"] = listing(job) if job else _saved_snapshot(row)
        if job:
            for key in ("title", "company", "location", "work_mode", "url", "source"):
                if not item.get(key) and job.get(key):
                    item[key] = job.get(key)
        output.append(item)
    return output


@router.post("/saved-jobs/{job_id}", status_code=201)
def save_job(
    job_id: UUID, user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    """Bookmark a job as saved without downgrading applied/interview/offer tracking."""
    client = client_for(settings, user)
    job = (
        client.table("jobs")
        .select("id,title,company,location,work_mode,url,source")
        .eq("id", str(job_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not job:
        raise ApiError(404, "job_not_found", "The job was not found.")
    job_info = job[0]

    def owned_saved():
        return client.table("saved_jobs").eq("user_id", str(user.id)).eq("job_id", str(job_id))

    with _saved_job_lock:
        existing = owned_saved().select("*").limit(1).execute().data or []
        if existing:
            if existing[0].get("status") != "dismissed":
                return existing[0]
            changed = owned_saved().update({"status": "saved"}).eq("status", "dismissed").execute().data or []
            if not changed:
                current = owned_saved().select("*").limit(1).execute().data or []
                if current:
                    return current[0]
                raise ApiError(409, "saved_job_changed", "This saved job changed. Refresh its status and retry.")
            result = changed[0]
        else:
            record = {
                **{key: job_info.get(key) for key in ("title", "company", "location", "work_mode", "url", "source")},
                "user_id": str(user.id), "job_id": str(job_id), "status": "saved", "saved_at": utc_now(),
            }
            try:
                result = client.table("saved_jobs").insert(record).execute().data[0]
            except ApiError as exc:
                if exc.status_code != 409:
                    raise
                current = owned_saved().select("*").limit(1).execute().data or []
                if not current:
                    raise
                return current[0]
    invalidate_job_bootstrap(str(user.id))
    write_activity(client, user, "job_saved", "Job saved", "job", str(job_id))
    return result


@router.patch("/saved-jobs/{job_id}")
def patch_saved_job(
    job_id: UUID,
    payload: SavedJobPatch,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Update tracking status (saved / applied / rejected / dismissed / …). Creates the row if needed."""
    client = client_for(settings, user)
    job = (
        client.table("jobs")
        .select("id,title,company,location,work_mode,url,source")
        .eq("id", str(job_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not job:
        raise ApiError(404, "job_not_found", "The job was not found.")
    job_info = job[0]
    stamp = utc_now()
    body = payload.model_dump(exclude_unset=True)
    existing = (
        client.table("saved_jobs")
        .select("id,saved_at,status,title,company,location,work_mode,url,source")
        .eq("user_id", str(user.id))
        .eq("job_id", str(job_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    prev = existing[0] if existing else {}
    row = {
        "user_id": str(user.id),
        "job_id": str(job_id),
        "title": prev.get("title") or job_info.get("title"),
        "company": prev.get("company") or job_info.get("company"),
        "location": prev.get("location") or job_info.get("location"),
        "work_mode": prev.get("work_mode") or job_info.get("work_mode"),
        "url": prev.get("url") or job_info.get("url"),
        "source": prev.get("source") or job_info.get("source"),
        **body,
        "saved_at": prev.get("saved_at") or stamp,
    }
    if not prev and "status" not in body:
        row["status"] = "saved"
    result = client.table("saved_jobs").upsert(row).execute().data or []
    if not result:
        raise ApiError(404, "saved_job_not_found", "The job could not be tracked on your account.")
    invalidate_job_bootstrap(str(user.id))
    status = str(result[0].get("status") or body.get("status") or "saved")
    activity_map = {
        "applied": ("job_applied", "Marked job as applied"),
        "rejected": ("job_rejected", "Marked job as rejected"),
        "dismissed": ("job_dismissed", "Dismissed job recommendation"),
        "saved": ("job_saved", "Job saved"),
        "withdrawn": ("job_withdrawn", "Withdrew job application"),
        "interviewing": ("job_interviewing", "Marked job as interviewing"),
        "offer": ("job_offer", "Marked job as offer"),
    }
    event, summary = activity_map.get(status, ("job_status_updated", f"Updated job status to {status}"))
    write_activity(client, user, event, summary, "job", str(job_id))
    return result[0]


@router.delete("/saved-jobs/{job_id}", status_code=204)
def unsave_job(
    job_id: UUID, user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)
):
    client = client_for(settings, user)
    result = client.table("saved_jobs").delete().eq("job_id", str(job_id)).eq("user_id", str(user.id)).execute()
    if result.data:
        invalidate_job_bootstrap(str(user.id))
        write_activity(client, user, "job_unsaved", "Job removed from saved jobs", "job", str(job_id))
