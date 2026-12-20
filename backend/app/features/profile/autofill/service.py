from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import secrets
import time
import uuid
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from app.agents.providers.reliable import generate_structured_with_failover
from app.api.schemas import ProfilePatch
from app.api.support import (
    _prepare_candidate_payload,
    ensure_profile_row,
)
from app.core.config import Settings
from app.core.errors import ApiError
from app.database.repository import (
    owned_row,
    owned_rows,
    recalculate_completion,
    write_activity,
)
from app.features.auth.service import CurrentUser
from app.features.profile.autofill.deriver import build_proposals
from app.features.profile.autofill.deterministic import extract_resume_deterministic
from app.features.profile.autofill.limiter import check_and_record_user_rate_limit
from app.features.profile.autofill.options_mapper import (
    LOCATION_OPTIONS,
    map_value_to_catalog,
    pick_best_location,
)
from app.features.profile.autofill.portrait import decode_avatar_data_url, extract_resume_portrait
from app.features.profile.autofill.prompts import (
    PROMPT_VERSION,
    build_system_prompt,
    build_user_message,
)
from app.features.profile.autofill.schema import ResumeAutofillExtraction
from app.features.profile.autofill.verifier import (
    normalize_text,
    verify_and_sanitize,
)
from app.features.profile.avatars import attach_avatar_url, avatar_extension_for_mime, validate_avatar_upload

logger = logging.getLogger(__name__)
EXTRACTION_ENGINE_VERSION = "4"


def normalize_source_text_for_llm(text: str) -> str:
    """Normalize text for sending to LLM.

    Collapses runs of spaces/tabs to one space and runs of 3+ newlines to 2. Never alters words.
    """
    # Replace runs of spaces and tabs with a single space
    collapsed_spaces = re.sub(r"[ \t]+", " ", text)
    # Replace 3 or more newlines with 2 newlines
    collapsed_newlines = re.sub(r"\n{3,}", "\n\n", collapsed_spaces)
    return collapsed_newlines.strip()






def _normalize_iso_date(val: Any) -> str | None:
    """Normalize YYYY or YYYY-MM or YYYY-MM-DD into a valid YYYY-MM-DD string for SQL DATE columns."""
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    if re.fullmatch(r"\d{4}-\d{2}", s):
        return f"{s}-01"
    if re.fullmatch(r"\d{4}", s):
        return f"{s}-01-01"
    return None



def _extract_pdf_uri_links(raw_bytes: bytes, filename: str | None) -> list[str]:
    """Extract clean http/https profile URLs embedded as PDF link annotations."""
    fname = (filename or "").lower()
    if not (fname.endswith(".pdf") or raw_bytes[:5] == b"%PDF-"):
        return []
    import io
    urls: list[str] = []
    seen: set[str] = set()
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(raw_bytes))
        for page in reader.pages:
            annots = page.get("/Annots") or []
            for a in annots:
                try:
                    obj = a.get_object()
                    act = obj.get("/A")
                    uri = str(act.get("/URI") or "").strip() if act else ""
                except Exception:
                    continue
                if not uri.lower().startswith(("http://", "https://")):
                    continue
                low = uri.lower()
                # Skip certificate tracking URLs; prioritize profile/portfolio/github/linkedin URLs
                if any(k in low for k in ("udemy.com/certificate", "coursera.org/verify", "linkedin.com/learning/certificates")):
                    continue
                # Skip sub-repo links if root github profile is already present, or keep max 1 per host
                norm = re.sub(r"^https?://(www\.)?", "", low).rstrip("/")
                if norm in seen:
                    continue
                seen.add(norm)
                urls.append(uri)
                if len(urls) >= 8:
                    return urls
    except Exception:
        return []
    return urls

def _extract_text_from_bytes_fallback(raw_bytes: bytes, filename: str | None) -> str:
    """Extract plain text from PDF or DOCX bytes (including DOCX tables/headers/footers)."""
    import io

    fname = (filename or "").lower()
    is_pdf = fname.endswith(".pdf") or raw_bytes[:5] == b"%PDF-"
    is_docx = fname.endswith(".docx") or raw_bytes[:2] == b"PK"

    if is_pdf:
        parts: list[str] = []
        try:
            import pdfplumber

            with pdfplumber.open(io.BytesIO(raw_bytes)) as pdf:
                for page in pdf.pages:
                    txt = (page.extract_text() or "").strip()
                    if txt:
                        parts.append(txt)
        except Exception:
            pass
        if not parts:
            try:
                from pypdf import PdfReader

                reader = PdfReader(io.BytesIO(raw_bytes))
                for page in reader.pages:
                    txt = (page.extract_text() or "").strip()
                    if txt:
                        parts.append(txt)
            except Exception:
                pass
        return "\n\n".join(parts).strip()

    if is_docx:
        try:
            from docx import Document

            doc = Document(io.BytesIO(raw_bytes))
            lines: list[str] = []
            # Headers first (often contain name/contact in DOCX templates)
            for section in doc.sections:
                for hdr in (section.header, section.first_page_header):
                    if hdr:
                        for p in hdr.paragraphs:
                            t = (p.text or "").strip()
                            if t and t not in lines:
                                lines.append(t)
            from docx.oxml.table import CT_Tbl
            from docx.oxml.text.paragraph import CT_P
            from docx.table import Table
            from docx.text.paragraph import Paragraph

            for child in doc.element.body.iterchildren():
                if isinstance(child, CT_P):
                    t = (Paragraph(child, doc).text or "").strip()
                    if t:
                        lines.append(t)
                elif isinstance(child, CT_Tbl):
                    for row in Table(child, doc).rows:
                        cells = []
                        for c in row.cells:
                            ct = " ".join((c.text or "").split())
                            if ct and (not cells or ct != cells[-1]):
                                cells.append(ct)
                        if cells:
                            lines.append(" | ".join(cells))
            return "\n".join(lines).strip()
        except Exception:
            return ""
    return ""


def _merge_extractions(primary: ResumeAutofillExtraction, fallback: ResumeAutofillExtraction) -> ResumeAutofillExtraction:
    """Fill missing fields in primary extraction from strictly grounded deterministic extraction."""
    skills = list(primary.skills or [])
    seen_skills = {normalize_text(s) for s in skills}
    for s in fallback.skills or []:
        sn = normalize_text(s)
        if sn and sn not in seen_skills and len(skills) < 60:
            seen_skills.add(sn)
            skills.append(s)

    links = list(primary.links or [])
    seen_urls = {re.sub(r"^https?://(www\.)?", "", link.url.lower()).rstrip("/") for link in links}
    for link in fallback.links or []:
        u = re.sub(r"^https?://(www\.)?", "", link.url.lower()).rstrip("/")
        if u not in seen_urls and len(links) < 10:
            seen_urls.add(u)
            links.append(link)

    # Contact redaction can mask a year range in the model input. Restore it
    # only when both extractions identify a single stint in that role.
    experience = list(primary.experience or fallback.experience)
    if primary.experience and fallback.experience:
        keys = [(normalize_text(job.company), normalize_text(job.title)) for job in experience]
        for index, job in enumerate(experience):
            key = keys[index]
            if not all(key) or keys.count(key) != 1 or job.end:
                continue
            matches = [
                entry for entry in fallback.experience
                if (normalize_text(entry.company), normalize_text(entry.title)) == key
            ]
            if len(matches) != 1:
                continue
            source = matches[0]
            if not source.start or not (source.end or source.is_current):
                continue
            if job.start and job.start[:4] != source.start[:4]:
                continue
            experience[index] = job.model_copy(update={
                "start": job.start or source.start,
                "end": source.end,
                "is_current": source.is_current,
            })

    return ResumeAutofillExtraction(
        schema_version="1",
        full_name=primary.full_name or fallback.full_name,
        headline=primary.headline or fallback.headline,
        summary_text=primary.summary_text or fallback.summary_text,
        location=primary.location or fallback.location,
        skills=skills,
        experience=experience,
        education=primary.education or fallback.education,
        projects=primary.projects or fallback.projects,
        certifications=primary.certifications or fallback.certifications,
        links=links,
    )


def _extract_portrait_proposal(
    raw_file_bytes: bytes | None, version: dict[str, Any], profile: dict[str, Any], only_fill_empty: bool
) -> dict[str, Any] | None:
    if not raw_file_bytes:
        return None
    portrait = extract_resume_portrait(raw_file_bytes, version.get("original_filename"))
    if not portrait:
        return None
    has_existing_avatar = bool(profile.get("avatar_path"))
    status = "differs" if has_existing_avatar else "new"
    return {
        "value": portrait["data_url"],
        "mime_type": portrait["mime_type"],
        "width": portrait["width"],
        "height": portrait["height"],
        "status": status,
        "selected_by_default": (not has_existing_avatar) or (not only_fill_empty),
    }


def resolve_resume_version_for_autofill(
    client: Any,
    user: CurrentUser,
    resume_id: UUID | str,
) -> dict[str, Any]:
    """Verify ownership of resume and resolve to current/confirmed version."""
    resume = owned_row(client, "resumes", resume_id, user)
    if resume.get("deleted_at"):
        raise ApiError(404, "resume_not_found", "The requested resume was not found.")

    select_cols = (
        "id,resume_id,user_id,version_number,original_filename,storage_path,plain_text,structured_content,"
        "extraction_status,created_at"
    )
    # Prefer confirmed version for this resume, then newest version
    confirmed = (
        client.table("resume_versions")
        .select(select_cols)
        .eq("resume_id", str(resume_id))
        .eq("user_id", str(user.id))
        .eq("extraction_status", "confirmed")
        .order("version_number", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if confirmed:
        return confirmed[0]

    all_versions = (
        client.table("resume_versions")
        .select(select_cols)
        .eq("resume_id", str(resume_id))
        .eq("user_id", str(user.id))
        .order("version_number", desc=True)
        .limit(5)
        .execute()
        .data
        or []
    )
    if not all_versions:
        raise ApiError(404, "resume_version_not_found", "No version found for the selected resume.")
    return all_versions[0]


async def parse_resume_for_autofill(
    client: Any,
    settings: Settings,
    user: CurrentUser,
    *,
    resume_id: UUID | str,
    only_fill_empty: bool = True,
    force: bool = False,
    injected_llm_call: Any = None,
) -> dict[str, Any]:
    start_time = time.monotonic()
    deadline = start_time + float(getattr(settings, "resume_parse_total_timeout_seconds", 65.0))

    # 1. Authorise and fetch resume version
    version = resolve_resume_version_for_autofill(client, user, resume_id)
    version_id = str(version["id"])

    # 2. Per-user rate limiting
    max_per_hour = int(getattr(settings, "resume_parse_max_per_hour_per_user", 5))
    check_and_record_user_rate_limit(str(user.id), max_per_hour)

    # 3. Get source text: confirmed plain_text, else extract on-the-fly from storage_path
    source_text = (version.get("plain_text") or "").strip()
    raw_file_bytes: bytes | None = None
    storage_path = str(version.get("storage_path") or "").strip()
    bucket = getattr(settings, "document_bucket", None) or getattr(settings, "supabase_storage_bucket", None)
    if storage_path and bucket:
        try:
            dl = await asyncio.wait_for(
                asyncio.to_thread(client.storage.from_(bucket).download, storage_path),
                timeout=6.0 if source_text else 15.0,
            )
            if isinstance(dl, (bytes, bytearray)):
                raw_file_bytes = bytes(dl)
        except Exception as exc:
            logger.info("autofill_storage_unavailable reason=%s", type(exc).__name__)
    if not source_text and raw_file_bytes:
        source_text = _extract_text_from_bytes_fallback(raw_file_bytes, version.get("original_filename"))
    if source_text and raw_file_bytes:
        embedded_uris = _extract_pdf_uri_links(raw_file_bytes, version.get("original_filename"))
        missing_uris = [u for u in embedded_uris if u.lower() not in source_text.lower()]
        if missing_uris:
            source_text = source_text + "\n" + " | ".join(missing_uris)
    if not source_text:
        raise ApiError(
            422,
            "NO_TEXT",
            "We couldn't read any text in this file. If it's a scan, upload a text-based PDF or a DOCX.",
        )

    # 4. Length check
    max_chars = int(getattr(settings, "resume_parse_max_text_chars", 40000))
    if len(source_text) > max_chars:
        raise ApiError(
            422,
            "TEXT_TOO_LONG",
            "This resume is longer than we can read. Try a shorter version.",
        )

    # Compute source text sha256
    norm_source = normalize_text(source_text)
    text_sha256 = hashlib.sha256(norm_source.encode("utf-8")).hexdigest()

    # Current profile and candidate rows for merge status & cache returns
    profile = ensure_profile_row(client, user)
    cand_skills = owned_rows(client, "candidate_skills", user)
    cand_exp = owned_rows(client, "candidate_experiences", user)
    cand_edu = owned_rows(client, "candidate_education", user)
    cand_links = owned_rows(client, "candidate_links", user)

    # 5. Cache check
    structured = version.get("structured_content")
    if not isinstance(structured, dict):
        structured = {}
    cached_autofill = structured.get("profile_autofill")

    if not force and isinstance(cached_autofill, dict):
        if (
            cached_autofill.get("schema_version") == "1"
            and cached_autofill.get("prompt_version") == PROMPT_VERSION
            and cached_autofill.get("engine_version") == EXTRACTION_ENGINE_VERSION
            and cached_autofill.get("quality") != "empty"
            and cached_autofill.get("text_sha256") == text_sha256
            and isinstance(cached_autofill.get("data"), dict)
        ):
            try:
                cached_extraction = ResumeAutofillExtraction.model_validate(cached_autofill["data"])
                # Recompute proposals against current profile state
                proposals = build_proposals(
                    cached_extraction,
                    profile,
                    cand_skills,
                    cand_exp,
                    cand_edu,
                    cand_links,
                    only_fill_empty=only_fill_empty,
                )
                logger.info(
                    "profile_autofill_cache_hit resume_id=%s user_id=%s provider=%s",
                    str(resume_id),
                    str(user.id),
                    cached_autofill.get("provider", "cached"),
                )
                avatar_prop = _extract_portrait_proposal(raw_file_bytes, version, profile, only_fill_empty)
                if avatar_prop:
                    proposals["avatar"] = avatar_prop
                return {
                    "resume_id": str(resume_id),
                    "schema_version": "1",
                    "prompt_version": PROMPT_VERSION,
                    "quality": cached_autofill.get("quality", "ok"),
                    "dropped_count": cached_autofill.get("dropped_count", 0),
                    "proposals": proposals,
                }
            except Exception:
                # If cached data fails validation, proceed with fresh extraction
                pass

    # 6. Normalise text for LLM prompt
    clean_prompt_text = normalize_source_text_for_llm(source_text)

    # 7. LLM call
    nonce = secrets.token_hex(8)
    system_prompt = build_system_prompt(nonce)
    user_message = build_user_message(nonce, clean_prompt_text)

    # Check remaining budget
    remaining_time = deadline - time.monotonic()
    call_timeout = min(18.0, max(4.0, remaining_time - 3.0))

    provider_used = "deterministic"
    raw_extraction: ResumeAutofillExtraction | None = None
    det_extraction = extract_resume_deterministic(source_text)

    llm_allowed = (
        injected_llm_call is not None
        or (
            getattr(settings, "ai_profile_autofill_enabled", True)
            and settings.is_user_allowed_for_ai(str(user.id))
            and (getattr(settings, "groq_configured", False) or getattr(settings, "nvidia_configured", False))
        )
    )

    if llm_allowed:
        try:
            if injected_llm_call is not None:
                generation = injected_llm_call(
                    settings=settings,
                    system_prompt=system_prompt,
                    user_payload={"resume_text": user_message},
                    schema_model=ResumeAutofillExtraction,
                    timeout_seconds=call_timeout,
                )
            else:
                generation = generate_structured_with_failover(
                    settings,
                    system_prompt=system_prompt,
                    user_payload={"resume_text": user_message},
                    schema_model=ResumeAutofillExtraction,
                    temperature_overrides={"groq": 0.0},
                    max_output_tokens=getattr(settings, "resume_parse_max_output_tokens", 8000),
                    strict_schema=True,
                    attempts_per_provider=1,
                    allow_repair=True,
                    timeout_seconds=call_timeout,
                )
            raw_extraction, provider_used = await asyncio.wait_for(generation, timeout=call_timeout)
        except Exception as exc:
            logger.info("profile_autofill_llm_fallback_to_deterministic reason=%s", type(exc).__name__)
            raw_extraction = None

    # 8. Deterministic zero-hallucination verification + grounded fallback merge
    if raw_extraction is not None:
        llm_verified = verify_and_sanitize(raw_extraction, source_text)
        det_verified = verify_and_sanitize(det_extraction, source_text)
        if llm_verified.kept_count == 0 and det_verified.kept_count > 0:
            verification = det_verified
            provider_used = "deterministic"
        else:
            merged = _merge_extractions(llm_verified.extraction, det_verified.extraction)
            verification = verify_and_sanitize(merged, source_text)
    else:
        verification = verify_and_sanitize(det_extraction, source_text)
        provider_used = "deterministic"
    sanitized = verification.extraction
    quality = verification.quality
    dropped_count = verification.dropped_count

    # 9. Option mapping
    mapped_loc = None
    if sanitized.location:
        best_comp = pick_best_location(
            sanitized.location.city,
            sanitized.location.region,
            sanitized.location.country,
        )
        mapped_loc, _ = map_value_to_catalog(best_comp, LOCATION_OPTIONS, accepts_free_text=True)

    # 10. Derive and merge
    proposals = build_proposals(
        sanitized,
        profile,
        cand_skills,
        cand_exp,
        cand_edu,
        cand_links,
        only_fill_empty=only_fill_empty,
        mapped_location=mapped_loc,
    )

    # 11. Persistence under "profile_autofill"
    model_name = getattr(settings, f"{provider_used}_model", provider_used)
    autofill_storage = {
        "schema_version": "1",
        "prompt_version": PROMPT_VERSION,
        "engine_version": EXTRACTION_ENGINE_VERSION,
        "provider": provider_used,
        "model": str(model_name),
        "text_sha256": text_sha256,
        "extracted_at": datetime.now(UTC).isoformat(),
        "quality": quality,
        "dropped_count": dropped_count,
        "data": sanitized.model_dump(),
    }
    updated_structured = {**structured, "profile_autofill": autofill_storage}
    try:
        client.table("resume_versions").update({"structured_content": updated_structured}).eq(
            "id", version_id
        ).eq("user_id", str(user.id)).execute()
    except Exception as exc:
        logger.warning("Failed to store profile_autofill cache in resume_versions: %s", exc)

    # 12. Logging
    elapsed = time.monotonic() - start_time
    logger.info(
        "profile_autofill_parse_complete resume_id=%s user_id=%s provider=%s duration=%.2f kept=%d dropped=%d quality=%s",
        str(resume_id),
        str(user.id),
        provider_used,
        elapsed,
        verification.kept_count,
        verification.dropped_count,
        quality,
    )

    avatar_prop = _extract_portrait_proposal(raw_file_bytes, version, profile, only_fill_empty)
    if avatar_prop:
        proposals["avatar"] = avatar_prop
    return {
        "resume_id": str(resume_id),
        "schema_version": "1",
        "prompt_version": PROMPT_VERSION,
        "quality": quality,
        "dropped_count": dropped_count,
        "proposals": proposals,
    }


def apply_autofill_changes(
    client: Any,
    settings: Settings,
    user: CurrentUser,
    *,
    resume_id: UUID | str,
    changes: dict[str, Any],
) -> dict[str, Any]:
    """Stateless apply of selected resume autofill changes.

    Applies in order: about, skills, experience, education, links.
    """
    applied = {
        "about": False,
        "skills": 0,
        "experience": 0,
        "education": 0,
        "links": 0,
        "avatar": False,
    }

    # 1. About section
    about_data = changes.get("about")
    if isinstance(about_data, dict) and about_data:
        try:
            # Map about fields to ProfilePatch fields
            patch_dict: dict[str, Any] = {}
            max_lens = {"full_name": 120, "headline": 240, "bio": 4000, "location": 160, "current_role": 160}
            for k in ("full_name", "headline", "bio", "location", "current_role", "years_experience"):
                if k in about_data and about_data[k] is not None:
                    val = about_data[k]
                    if k in max_lens and isinstance(val, str):
                        val = val.strip()[: max_lens[k]]
                    patch_dict[k] = val
            if "years_of_experience" in about_data and about_data["years_of_experience"] is not None:
                patch_dict["years_experience"] = max(0.0, min(80.0, float(about_data["years_of_experience"])))

            if patch_dict:
                payload = ProfilePatch(**patch_dict)
                values = payload.model_dump(exclude_none=True)
                if "current_role" in values and "target_role" not in values:
                    values["target_role"] = values["current_role"]
                try:
                    client.table("profiles").update(values).eq("id", str(user.id)).execute()
                    applied["about"] = True
                except Exception as first_exc:
                    logger.warning("profile_autofill_apply full about update failed (%s); retrying core columns", first_exc)
                    core_values = {
                        k: v for k, v in values.items()
                        if k in {"full_name", "bio", "location", "target_role", "years_experience"}
                    }
                    if core_values:
                        client.table("profiles").update(core_values).eq("id", str(user.id)).execute()
                        applied["about"] = True
        except Exception as exc:
            logger.warning("profile_autofill_apply about failed: %s", exc)

    # 2. Skills
    skills_data = changes.get("skills")
    if isinstance(skills_data, list):
        existing_skill_names = {
            normalize_text(str(r.get("name") or r.get("normalized_name") or ""))
            for r in owned_rows(client, "candidate_skills", user)
        }
        for item in skills_data:
            skill_name = str(item if isinstance(item, str) else (item.get("name") if isinstance(item, dict) else "")).strip()
            if not skill_name:
                continue
            norm_skill = normalize_text(skill_name)
            if norm_skill in existing_skill_names:
                applied["skills"] += 1
                continue
            try:
                prepared = _prepare_candidate_payload("skills", {"name": skill_name}, require_core=True)
                client.table("candidate_skills").insert({**prepared, "user_id": str(user.id)}).execute()
                existing_skill_names.add(norm_skill)
                applied["skills"] += 1
            except Exception as exc:
                logger.warning("profile_autofill_apply skill failed: %s", exc)

    # 3. Experience (strictly mapped to candidate_experiences columns & SQL DATE format)
    exp_data = changes.get("experience")
    if isinstance(exp_data, list):
        for item in exp_data:
            if not isinstance(item, dict):
                continue
            try:
                company_name = str(item.get("company_name") or item.get("company") or "").strip()
                role_title = str(item.get("role_title") or item.get("role") or item.get("title") or "").strip()
                if not company_name and ", " in role_title:
                    role_title, company_name = [p.strip() for p in role_title.split(",", 1)]
                if not company_name or not role_title:
                    continue
                is_current = bool(item.get("is_current"))
                start_date = _normalize_iso_date(item.get("start_date") or item.get("start"))
                end_date = None if is_current else _normalize_iso_date(item.get("end_date") or item.get("end"))
                if start_date and end_date and end_date < start_date:
                    end_date = None
                clean_exp: dict[str, Any] = {
                    "company_name": company_name[:160],
                    "role_title": role_title[:160],
                    "is_current": is_current,
                }
                if start_date:
                    clean_exp["start_date"] = start_date
                if end_date:
                    clean_exp["end_date"] = end_date
                summary_txt = str(item.get("summary") or item.get("description") or "").strip()
                if summary_txt:
                    clean_exp["summary"] = summary_txt[:800]
                prepared = _prepare_candidate_payload("experiences", clean_exp, require_core=True)
                client.table("candidate_experiences").insert({**prepared, "user_id": str(user.id)}).execute()
                applied["experience"] += 1
            except Exception as exc:
                logger.warning("profile_autofill_apply experience failed: %s", exc)

    # 4. Education (strictly mapped to candidate_education columns & SQL DATE format)
    edu_data = changes.get("education")
    if isinstance(edu_data, list):
        for item in edu_data:
            if not isinstance(item, dict):
                continue
            try:
                institution = str(item.get("institution") or "").strip()
                if not institution:
                    continue
                clean_edu: dict[str, Any] = {"institution": institution[:180]}
                if item.get("degree"):
                    clean_edu["degree"] = str(item["degree"]).strip()[:140]
                if item.get("field_of_study"):
                    clean_edu["field_of_study"] = str(item["field_of_study"]).strip()[:140]
                sd = _normalize_iso_date(item.get("start_date") or item.get("start_year"))
                ed = _normalize_iso_date(item.get("end_date") or item.get("end_year"))
                if sd:
                    clean_edu["start_date"] = sd
                if ed and (not sd or ed >= sd):
                    clean_edu["end_date"] = ed
                prepared = _prepare_candidate_payload("education", clean_edu, require_core=True)
                client.table("candidate_education").insert({**prepared, "user_id": str(user.id)}).execute()
                applied["education"] += 1
            except Exception as exc:
                logger.warning("profile_autofill_apply education failed: %s", exc)

    # 5. Links
    links_data = changes.get("links")
    if isinstance(links_data, list):
        for item in links_data:
            if not isinstance(item, dict):
                continue
            try:
                link_type = item.get("link_type") or item.get("label") or "other"
                url_val = str(item.get("url") or "").strip()
                if url_val and not url_val.lower().startswith(("http://", "https://")):
                    url_val = "https://" + url_val
                prepared = _prepare_candidate_payload(
                    "links",
                    {"link_type": link_type, "url": url_val},
                    require_core=True,
                )
                client.table("candidate_links").insert({**prepared, "user_id": str(user.id)}).execute()
                applied["links"] += 1
            except Exception as exc:
                logger.warning("profile_autofill_apply link failed: %s", exc)


    # 6. Profile avatar extracted from resume
    avatar_data_url = changes.get("avatar_data_url")
    if isinstance(avatar_data_url, str) and avatar_data_url.strip():
        try:
            decoded = decode_avatar_data_url(avatar_data_url)
            if decoded:
                raw_img, mime = decoded
                validated_mime = validate_avatar_upload(
                    "resume-portrait.jpg",
                    mime,
                    raw_img,
                    getattr(settings, "avatar_max_bytes", 3 * 1024 * 1024),
                    max_dimension=getattr(settings, "avatar_max_dimension", 2048),
                    max_pixels=getattr(settings, "avatar_max_pixels", 4_194_304),
                )
                ext = avatar_extension_for_mime(validated_mime)
                new_path = f"{user.id}/avatars/{uuid.uuid4()}{ext}"
                avatar_bucket = getattr(settings, "avatar_bucket", "career-copilot-avatars")
                current_rows = client.table("profiles").select("avatar_path").eq("id", str(user.id)).limit(1).execute().data or []
                old_path = (current_rows[0].get("avatar_path") if current_rows else None) or None
                client.storage.from_(avatar_bucket).upload(new_path, raw_img, {"content-type": validated_mime, "upsert": "false"})
                client.table("profiles").update({"avatar_path": new_path}).eq("id", str(user.id)).execute()
                if old_path and old_path != new_path:
                    try:
                        client.storage.from_(avatar_bucket).remove([old_path])
                    except Exception:
                        pass
                applied["avatar"] = True
        except Exception as exc:
            logger.warning("profile_autofill_apply avatar failed: %s", exc)

    # Recalculate completion and write activity
    recalculate_completion(client, user)
    write_activity(
        client,
        user,
        "profile_autofill_applied",
        "Profile updated from resume autofill",
        "resume",
        str(resume_id),
    )

    profile = ensure_profile_row(client, user)
    return {
        "applied": applied,
        "profile": attach_avatar_url(profile, client, settings),
    }
