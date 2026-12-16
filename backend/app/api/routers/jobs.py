"""Job catalog, recommendations, and saved jobs."""
import threading
import time
from uuid import UUID, uuid4

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import ValidationError

from app.api.routers.bootstrap import invalidate_job_bootstrap
from app.api.schemas import (
    JobRecommendationGenerate,
    SavedJobPatch,
)
from app.api.support import (
    utc_now,
)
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
from app.features.job_listing import eligibility, stored_listing
from app.features.job_discovery import (
    ALGORITHM, METHOD, SHORTLIST, CatalogFilters, DiscoveryPreferences, catalog_params,
    listing, preference_values, rank, normalized,
)

JOB_RANK_METHOD = "confirmed-resume-keywords"

router = APIRouter()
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
    return [listing(job) for job in jobs]


@router.get("/jobs/catalog")
def search_catalog(
    filters: Annotated[CatalogFilters, Query()],
    user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings),
):
    result = client_for(settings, user).rpc("search_stored_jobs", catalog_params(filters))
    return {**result, "jobs": [listing(job) for job in result["jobs"]], "scope": "stored_catalog",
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
    client_for(settings, user).table("job_discovery_preferences").upsert({
        "user_id": str(user.id), "preferences": saved,
    }).execute()
    return saved


_external_sync_lock = __import__("threading").Lock()
_external_sync_last: dict[str, float] = {}
_EXTERNAL_SYNC_COOLDOWN_SECONDS = 60.0

_saved_job_lock = threading.RLock()


@router.post("/jobs/external/sync")
def sync_external_jobs(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):

    from app.features.ai_job_search import AiJobSearchClient

    now = time.monotonic()
    last = _external_sync_last.get(str(user.id), 0.0)
    if now - last < _EXTERNAL_SYNC_COOLDOWN_SECONDS:
        raise ApiError(
            429,
            "jobs_sync_cooldown",
            f"Wait {int(_EXTERNAL_SYNC_COOLDOWN_SECONDS - (now - last))}s before syncing external jobs again.",
        )
    if not _external_sync_lock.acquire(blocking=False):
        raise ApiError(429, "jobs_sync_busy", "An external job sync is already running. Try again shortly.")
    try:
        client = client_for(settings, user)
        prefs_rows = (
            client.table("candidate_preferences")
            .select("target_roles,locations")
            .eq("user_id", str(user.id))
            .limit(1)
            .execute()
            .data
            or []
        )
        prefs = prefs_rows[0] if prefs_rows else {}
        target_roles = [" ".join(str(r).split())[:100] for r in (prefs.get("target_roles") or [])[:5] if str(r).strip()]
        locations = [" ".join(str(loc).split())[:100] for loc in (prefs.get("preferred_locations") or prefs.get("locations") or [])[:5] if str(loc).strip()]
        fetched_by_source: list[tuple[str, list[dict[str, Any]]]] = []
        if getattr(settings, "freehire_enabled", True):
            job_search = AiJobSearchClient(
                getattr(settings, "freehire_api_url", "https://freehire.me"),
                timeout_seconds=getattr(settings, "freehire_timeout_seconds", 15.0),
            )
            fetched_by_source.append(("freehire", job_search.search_jobs(
                target_roles=target_roles,
                locations=locations,
                results_per_page=getattr(settings, "freehire_results_per_page", 25),
                max_days_old=getattr(settings, "freehire_max_days_old", 30),
            )))
        if not fetched_by_source:
            raise ApiError(503, "job_sources_not_configured", "No external job source is configured.")
        fetched = [job for _, rows in fetched_by_source for job in rows]
        created = 0
        updated = 0
        stamp = utc_now()
        for source, jobs_for_source in fetched_by_source:
            # A repeated provider ID in one response keeps the last supplied row.
            for external_id, job in {row["external_id"]: row for row in jobs_for_source}.items():
                identity = {"source": source, "external_id": external_id}
                existing = client.table("jobs").select("id,published_at").eq("source", source).eq("external_id", external_id).limit(1).execute().data or []
                payload = {**job, **identity, "last_observed_at": stamp}
                if payload.get("published_at") is None or (existing and existing[0].get("published_at")):
                    payload.pop("published_at", None)
                if existing:
                    client.table("jobs").update(payload).eq("id", existing[0]["id"]).execute()
                    updated += 1
                    continue
                try:
                    client.table("jobs").insert({
                        **payload, "id": str(uuid4()), "created_at": stamp, "retrieved_at": stamp,
                    }).execute()
                    created += 1
                except ApiError as exc:
                    if exc.status_code != 409:
                        raise
                    payload.pop("published_at", None)
                    rows = client.table("jobs").update(payload).eq("source", source).eq("external_id", external_id).execute().data
                    if not rows:
                        raise
                    updated += 1
        _external_sync_last[str(user.id)] = time.monotonic()
        write_activity(
            client,
            user,
            "jobs_external_synced",
            f"Synced {created + updated} external jobs ({created} new, {updated} updated)",
            "jobs",
            None,
        )
        return {
            "workflow": AiJobSearchClient.workflow,
            "providers": [source for source, _ in fetched_by_source],
            "configured": bool(fetched_by_source),
            "fetched": len(fetched),
            "created": created,
            "updated": updated,
            "roles": target_roles,
            "locations": locations,
        }
    finally:
        _external_sync_lock.release()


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


def _rank_discovery(client, user, version_id, payload):
    version = _active_confirmed_version(client, user, version_id)
    preferences = preference_values(client, user.id)
    try:
        filters = CatalogFilters.model_validate({
            **payload.model_dump(), "location": payload.location or "", "work_mode": payload.work_mode or "",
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
    by_id = {str(job["id"]): listing(job) for job in jobs or []}
    return [{**row, "job": by_id.get(str(row.get("job_id")))} for row in rows]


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
        return _rank_discovery(client, user, version_id, payload)
    version, _ = _confirmed_version(client, user, version_id)
    skills, evidence_text = candidate_skill_evidence(client, str(user.id), {}, version)
    jobs = [
        listing(job) for job in (
            client.table("jobs").select("*").order("created_at", desc=True).order("id")
            .limit(500).execute().data or []
        ) if job.get("availability") != "source_reports_unavailable"
    ]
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

