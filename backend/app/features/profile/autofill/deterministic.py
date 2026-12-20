from __future__ import annotations

import re
from typing import Any

from app.features.profile.autofill.schema import (
    CertificationItem,
    EducationItem,
    EvidenceSpan,
    ExperienceItem,
    LinkItem,
    LocationEvidence,
    ProjectItem,
    ResumeAutofillExtraction,
)

MONTH_MAP: dict[str, str] = {
    "jan": "01",
    "january": "01",
    "feb": "02",
    "february": "02",
    "mar": "03",
    "march": "03",
    "apr": "04",
    "april": "04",
    "may": "05",
    "jun": "06",
    "june": "06",
    "jul": "07",
    "july": "07",
    "aug": "08",
    "august": "08",
    "sep": "09",
    "sept": "09",
    "september": "09",
    "oct": "10",
    "october": "10",
    "nov": "11",
    "november": "11",
    "dec": "12",
    "december": "12",
}

SECTION_PATTERNS: dict[str, re.Pattern[str]] = {
    "summary": re.compile(
        r"^(?:professional\s+summary|executive\s+summary|career\s+summary|summary|profile|about(?:\s+me)?|objective|career\s+objective)$",
        re.IGNORECASE,
    ),
    "skills": re.compile(
        r"^(?:technical\s+skills|core\s+competencies|skills(?:\s*&\s*tools|\s+and\s+tools|\s*&\s*technologies)?|technologies|tools(?:\s*&\s*technologies)?|expertise|competencies|key\s+skills|skills\s+summary)$",
        re.IGNORECASE,
    ),
    "experience": re.compile(
        r"^(?:work\s+experience|professional\s+experience|employment(?:\s+history)?|experience|career\s+history|relevant\s+experience|internships?(?:\s*&\s*experience)?)$",
        re.IGNORECASE,
    ),
    "education": re.compile(
        r"^(?:education|academic\s+background|academic\s+qualifications|qualifications|education\s*&\s*training)$",
        re.IGNORECASE,
    ),
    "projects": re.compile(
        r"^(?:projects|selected\s+projects|key\s+projects|personal\s+projects|academic\s+projects|notable\s+projects)$",
        re.IGNORECASE,
    ),
    "certifications": re.compile(
        r"^(?:certifications?|licenses?\s*(?:&|and)\s*certifications?|credentials|courses?\s*(?:&|and)\s*certifications?)$",
        re.IGNORECASE,
    ),
    "other": re.compile(
        r"^(?:awards?|honors?|publications?|languages?|interests?|hobbies|volunteer(?:ing)?|references?|achievements?|extracurriculars?)$",
        re.IGNORECASE,
    ),
}

BULLET_PREFIX_RE = re.compile(r"^[\s•●○◦▪▸\-*–—·]+")
TABLE_ROW_PREFIX_RE = re.compile(r"^\[Table Row\]\s*", re.IGNORECASE)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?:\+?\d[\d\s\-().]{7,}\d)")
URL_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:linkedin\.com/in/[A-Za-z0-9_.\-%]+/?|github\.com/[A-Za-z0-9_.\-]+(?:/[A-Za-z0-9_.\-]+)?/?|gitlab\.com/[A-Za-z0-9_.\-]+/?|behance\.net/[A-Za-z0-9_.\-]+/?|dribbble\.com/[A-Za-z0-9_.\-]+/?|kaggle\.com/[A-Za-z0-9_.\-]+/?|(?:https?://)[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:/[^\s|,;)]*)?)",
    re.IGNORECASE,
)

DATE_TOKEN = (
    r"(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{4}|"
    r"\d{1,2}/\d{4}|\d{4}-\d{2}|\d{4})"
)
DATE_RANGE_RE = re.compile(
    rf"(?P<start>{DATE_TOKEN})\s*(?:[-–—]|to)\s*(?P<end>{DATE_TOKEN}|Present|Current|Now|Till\s+Date|Ongoing)",
    re.IGNORECASE,
)
SINGLE_YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")

DEGREE_RE = re.compile(
    r"\b(?:Ph\.?D\.?|Doctor\s+of\s+[A-Za-z\s]+|M\.?B\.?A\.?|M\.?Tech\.?|M\.?E\.?|M\.?S\.?c?\.?|Master(?:'s)?\s+of\s+[A-Za-z\s]+|B\.?Tech\.?|B\.?E\.?|B\.?S\.?c?\.?|B\.?A\.?|B\.?Com\.?|Bachelor(?:'s)?\s+of\s+[A-Za-z\s]+|Associate(?:'s)?\s+Degree|Diploma\s+in\s+[A-Za-z\s]+|Post\s+Graduate\s+Certificate(?:\s+Program)?|PGCP(?:-[A-Za-z]+)?|Certificate\s+Program)\b",
    re.IGNORECASE,
)
INSTITUTION_RE = re.compile(
    r"\b(?:University|Institute|College|School|Academy|Polytechnic|Centre|Center|CDAC|IIT|NIT|IIIT|BITS|MIT|Stanford|Harvard|Berkeley|CMU|Oxford|Cambridge)\b",
    re.IGNORECASE,
)
GRADE_RE = re.compile(
    r"\b(?:(?:C?GPA)\s*[:\-]?\s*\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)?|\d+(?:\.\d+)?\s*/\s*(?:4\.0|10(?:\.0)?)\s*(?:C?GPA)?|\d{2}(?:\.\d+)?%)\b",
    re.IGNORECASE,
)
ROLE_HINT_RE = re.compile(
    r"\b(?:Engineer|Developer|Architect|Manager|Lead|Director|Analyst|Scientist|Designer|Consultant|Specialist|Coordinator|Administrator|Intern|Trainee|Associate|Founder|VP|CTO|CEO|Product|Marketing|Finance|Operations|QA|Tester|DevOps|SRE|Full[\s-]?Stack|Backend|Frontend|Software|Data|ML|AI)\b",
    re.IGNORECASE,
)
LOCATION_HINT_RE = re.compile(
    r"^[A-Z][A-Za-z.\s-]{1,32},\s*(?:[A-Z]{2}|[A-Z][A-Za-z.\s-]{1,32})(?:,\s*[A-Z][A-Za-z.\s-]{1,24})?$"
)


def _clean_line(line: str) -> str:
    line = TABLE_ROW_PREFIX_RE.sub("", line or "")
    line = re.sub(r"\s+", " ", line).strip()
    return line


def _clip_evidence(text: str) -> str:
    s = re.sub(r"\s+", " ", (text or "")).strip()
    if len(s) > 155:
        s = s[:155].rsplit(" ", 1)[0].strip() or s[:155]
    return s


def _parse_date_token(token: str) -> str | None:
    raw = (token or "").strip().rstrip(".")
    if not raw:
        return None
    m_ym = re.fullmatch(r"(\d{4})-(\d{2})", raw)
    if m_ym:
        return f"{m_ym.group(1)}-{m_ym.group(2)}"
    m_slash = re.fullmatch(r"(\d{1,2})/(\d{4})", raw)
    if m_slash:
        mo = int(m_slash.group(1))
        if 1 <= mo <= 12:
            return f"{m_slash.group(2)}-{mo:02d}"
        return m_slash.group(2)
    m_mon = re.fullmatch(r"([A-Za-z]+)\.?\s+(\d{4})", raw)
    if m_mon:
        mon = MONTH_MAP.get(m_mon.group(1).lower())
        if mon:
            return f"{m_mon.group(2)}-{mon}"
        return m_mon.group(2)
    m_yr = re.fullmatch(r"(\d{4})", raw)
    if m_yr:
        return m_yr.group(1)
    return None


def _detect_section_heading(line: str) -> str | None:
    cleaned = BULLET_PREFIX_RE.sub("", line).strip().rstrip(":").strip()
    if not cleaned or len(cleaned) > 45:
        return None
    for sec_name, pattern in SECTION_PATTERNS.items():
        if pattern.fullmatch(cleaned):
            return sec_name
    return None


def _split_into_sections(source_text: str) -> tuple[list[str], dict[str, list[str]]]:
    raw_lines = [_clean_line(ln) for ln in source_text.splitlines()]
    header_lines: list[str] = []
    sections: dict[str, list[str]] = {k: [] for k in SECTION_PATTERNS}
    current_section: str | None = None

    for ln in raw_lines:
        if not ln:
            if current_section:
                sections[current_section].append("")
            continue
        sec = _detect_section_heading(ln)
        if sec is not None:
            current_section = sec
            continue
        # Handle inline "Skills: Python, SQL..." or "Summary: ..."
        if ":" in ln:
            prefix, rest = ln.split(":", 1)
            inline_sec = _detect_section_heading(prefix)
            # Never let a sub-category like "Languages: Python, TypeScript" inside Skills switch to "other"
            if inline_sec is not None and rest.strip() and not (current_section == "skills" and inline_sec == "other"):
                current_section = inline_sec
                sections[current_section].append(rest.strip())
                continue
        if current_section is None:
            header_lines.append(ln)
        else:
            sections[current_section].append(ln)

    return header_lines, sections


def _extract_links(source_text: str) -> list[LinkItem]:
    links: list[LinkItem] = []
    seen: set[str] = set()
    for m in URL_RE.finditer(source_text):
        raw = m.group(0).strip().rstrip(".,;)")
        if not raw or "@" in raw:
            continue
        low = raw.lower()
        if "linkedin.com" in low:
            ltype: Any = "linkedin"
        elif "github.com" in low or "gitlab.com" in low:
            ltype = "github"
        elif any(k in low for k in ("behance.net", "dribbble.com", "portfolio", "vercel.app", "netlify.app")):
            ltype = "portfolio"
        else:
            ltype = "website"
        url = raw if raw.startswith(("http://", "https://")) else f"https://{raw}"
        norm_key = re.sub(r"^https?://(www\.)?", "", url.lower()).rstrip("/")
        if norm_key in seen:
            continue
        seen.add(norm_key)
        links.append(LinkItem(type=ltype, url=url, evidence=_clip_evidence(raw)))
        if len(links) >= 10:
            break
    return links


def _extract_full_name_and_header(
    header_lines: list[str],
) -> tuple[EvidenceSpan | None, EvidenceSpan | None, LocationEvidence | None]:
    full_name: EvidenceSpan | None = None
    headline: EvidenceSpan | None = None
    location: LocationEvidence | None = None

    # Flatten pipe/bullet-separated top contact lines to check pieces
    top_candidates: list[str] = []
    for ln in header_lines[:10]:
        parts = [p.strip() for p in re.split(r"\s*[|•·]\s*", ln) if p.strip()]
        if len(parts) == 1:
            top_candidates.append(ln)
        else:
            top_candidates.extend(parts)

    skip_header_words = {"resume", "curriculum vitae", "cv", "contact", "profile"}
    name_line_idx = -1

    for idx, ln in enumerate(header_lines[:6]):
        # First segment before | or • may be the name (e.g. "Priya Sharma | priya@email.com")
        first_seg = re.split(r"\s*[|•·]\s*", ln)[0].strip()
        if not first_seg or first_seg.lower() in skip_header_words:
            continue
        if EMAIL_RE.search(first_seg) or URL_RE.search(first_seg) or re.search(r"\d", first_seg):
            continue
        words = first_seg.split()
        if 2 <= len(words) <= 4 and all(re.fullmatch(r"[A-Za-z][A-Za-z'.-]*", w) for w in words):
            if not ROLE_HINT_RE.search(first_seg):
                full_name = EvidenceSpan(value=first_seg, evidence=_clip_evidence(ln))
                name_line_idx = idx
                break

    # Headline: concise role line near top (not email/phone/url/location/name)
    for idx, ln in enumerate(header_lines[:8]):
        if idx == name_line_idx:
            # Check if same line has "Name | Headline"
            parts = [p.strip() for p in re.split(r"\s*[|•·]\s*", ln) if p.strip()]
            if len(parts) >= 2 and ROLE_HINT_RE.search(parts[1]) and not EMAIL_RE.search(parts[1]) and not URL_RE.search(parts[1]):
                headline = EvidenceSpan(value=parts[1][:180], evidence=_clip_evidence(parts[1]))
                break
            continue
        if EMAIL_RE.search(ln) or PHONE_RE.search(ln) or URL_RE.search(ln):
            continue
        if LOCATION_HINT_RE.fullmatch(ln):
            continue
        if 4 <= len(ln) <= 140 and ROLE_HINT_RE.search(ln):
            headline = EvidenceSpan(value=ln, evidence=_clip_evidence(ln))
            break

    # Location: check segmented header parts for City, Region/Country
    for seg in top_candidates:
        if EMAIL_RE.search(seg) or PHONE_RE.search(seg) or URL_RE.search(seg):
            continue
        if full_name and seg.lower() == full_name.value.lower():
            continue
        if headline and seg.lower() == headline.value.lower():
            continue
        if LOCATION_HINT_RE.fullmatch(seg):
            parts = [p.strip() for p in seg.split(",") if p.strip()]
            city = parts[0] if len(parts) >= 1 else None
            region = parts[1] if len(parts) >= 2 else None
            country = parts[2] if len(parts) >= 3 else None
            if len(parts) == 2 and parts[1].lower() in {
                "india", "usa", "uk", "united states", "united kingdom", "canada",
                "germany", "singapore", "australia", "france", "netherlands", "uae",
            }:
                country = parts[1]
                region = None
            location = LocationEvidence(city=city, region=region, country=country, evidence=_clip_evidence(seg))
            break

    return full_name, headline, location


def _extract_summary(lines: list[str]) -> EvidenceSpan | None:
    cleaned = [BULLET_PREFIX_RE.sub("", ln).strip() for ln in lines if ln.strip()]
    if not cleaned:
        return None
    joined = " ".join(cleaned).strip()
    if len(joined) < 15:
        return None
    val = joined[:600].strip()
    ev = _clip_evidence(cleaned[0] if len(cleaned[0]) >= 3 else val)
    return EvidenceSpan(value=val, evidence=ev)


def _extract_skills(lines: list[str]) -> list[str]:
    skills: list[str] = []
    seen: set[str] = set()
    for ln in lines:
        s = BULLET_PREFIX_RE.sub("", ln).strip()
        if not s:
            continue
        # Split table-row pipe segments first so each "Category: a, b" cell strips its own prefix
        for seg in re.split(r"[|•·;]+", s):
            seg_clean = seg.strip()
            if not seg_clean:
                continue
            if ":" in seg_clean:
                prefix, rest = seg_clean.split(":", 1)
                if len(prefix.strip()) <= 32 and rest.strip():
                    seg_clean = rest.strip()
            for token in seg_clean.split(","):
                item = token.strip().strip(".").strip()
                if not item or len(item) < 1 or len(item) > 48:
                    continue
                if len(item.split()) > 5:
                    continue
                low = item.lower()
                if low in seen:
                    continue
                seen.add(low)
                skills.append(item)
                if len(skills) >= 60:
                    return skills
    return skills


def _extract_experience(lines: list[str]) -> list[ExperienceItem]:
    entries: list[ExperienceItem] = []
    non_empty = [ln for ln in lines if ln.strip()]
    if not non_empty:
        return entries

    # Identify entry header indices (lines containing a date range)
    blocks: list[tuple[int, int, re.Match[str]]] = []
    for idx, ln in enumerate(non_empty):
        m = DATE_RANGE_RE.search(ln)
        if m:
            blocks.append((idx, idx, m))

    if not blocks:
        return entries

    for b_idx, (line_idx, _, m) in enumerate(blocks):
        header_line = non_empty[line_idx]
        start_tok = _parse_date_token(m.group("start"))
        end_raw = m.group("end").strip()
        is_current = bool(re.fullmatch(r"present|current|now|till\s+date|ongoing", end_raw, re.IGNORECASE))
        end_tok = None if is_current else _parse_date_token(end_raw)

        # Strip date range from header_line to isolate title / company
        before_date = header_line[: m.start()].strip(" |–—-•·,()")
        after_date = header_line[m.end() :].strip(" |–—-•·,()")
        head_text = before_date or after_date

        # If header_line was ONLY a date or single field, check previous line (if not a bullet and not part of previous block)
        prev_line = ""
        if line_idx > 0:
            prev_idx = line_idx - 1
            prev_block_end = blocks[b_idx - 1][0] if b_idx > 0 else -1
            if prev_idx > prev_block_end and not BULLET_PREFIX_RE.match(non_empty[prev_idx]):
                cand_prev = non_empty[prev_idx].strip()
                if len(cand_prev) <= 100 and not DATE_RANGE_RE.search(cand_prev):
                    prev_line = cand_prev

        title: str | None = None
        company: str | None = None
        location_text: str | None = None
        if after_date and LOCATION_HINT_RE.fullmatch(after_date):
            location_text = after_date

        parts = [p.strip() for p in re.split(r"\s*(?:\||—|–| - | @ | at )\s*", head_text) if p.strip()]
        if len(parts) == 1 and ", " in parts[0]:
            c_parts = [p.strip() for p in parts[0].split(",") if p.strip()]
            if len(c_parts) == 2 and (ROLE_HINT_RE.search(c_parts[0]) or ROLE_HINT_RE.search(c_parts[1])):
                parts = c_parts
        if len(parts) >= 2:
            if ROLE_HINT_RE.search(parts[0]) and not ROLE_HINT_RE.search(parts[1]):
                title, company = parts[0], parts[1]
            elif ROLE_HINT_RE.search(parts[1]) and not ROLE_HINT_RE.search(parts[0]):
                company, title = parts[0], parts[1]
            else:
                title, company = parts[0], parts[1]
            if len(parts) >= 3 and LOCATION_HINT_RE.fullmatch(parts[2]):
                location_text = parts[2]
        elif len(parts) == 1:
            if prev_line:
                if ROLE_HINT_RE.search(prev_line) and not ROLE_HINT_RE.search(parts[0]):
                    title, company = prev_line, parts[0]
                else:
                    company, title = prev_line, parts[0]
            else:
                # Check next line if not a bullet and not a date
                next_line = non_empty[line_idx + 1] if line_idx + 1 < len(non_empty) else ""
                if next_line and not BULLET_PREFIX_RE.match(next_line) and not DATE_RANGE_RE.search(next_line) and len(next_line) <= 90:
                    if ROLE_HINT_RE.search(parts[0]):
                        title, company = parts[0], next_line
                    else:
                        company, title = parts[0], next_line
                else:
                    if ROLE_HINT_RE.search(parts[0]):
                        title = parts[0]
                    else:
                        company = parts[0]
        elif prev_line:
            p2 = [p.strip() for p in re.split(r"\s*(?:\||—|–| - | @ | at )\s*", prev_line) if p.strip()]
            if len(p2) >= 2:
                title, company = p2[0], p2[1]
            elif p2:
                title = p2[0]

        if not title and not company:
            continue

        # Collect bullet/summary lines until next block
        next_block_start = blocks[b_idx + 1][0] if b_idx + 1 < len(blocks) else len(non_empty)
        summary_lines: list[str] = []
        for s_idx in range(line_idx + 1, next_block_start):
            cand = non_empty[s_idx]
            # Stop if this line is actually the title/company header for the next block
            if s_idx == next_block_start - 1 and not BULLET_PREFIX_RE.match(cand) and len(cand) <= 100:
                continue
            if company and cand.strip() == company:
                continue
            if title and cand.strip() == title:
                continue
            summary_lines.append(BULLET_PREFIX_RE.sub("", cand).strip())

        summary = " ".join(s for s in summary_lines if s)[:800].strip() or None
        emp_type: Any = "internship" if re.search(r"\bintern(?:ship)?\b", f"{title or ''} {header_line}", re.IGNORECASE) else "full_time"
        evidence = _clip_evidence(header_line if len(header_line) >= 3 else f"{title or ''} {company or ''}")

        entries.append(
            ExperienceItem(
                company=company[:160] if company else None,
                title=title[:160] if title else None,
                employment_type=emp_type,
                location_text=location_text,
                start=start_tok,
                end=end_tok,
                is_current=is_current,
                summary=summary,
                evidence=evidence,
            )
        )
        if len(entries) >= 15:
            break

    return entries


def _extract_education(lines: list[str]) -> list[EducationItem]:
    items: list[EducationItem] = []
    # Group non-empty lines into logical chunks separated by blank lines or new institution/degree lines
    chunks: list[list[str]] = []
    current: list[str] = []
    for ln in lines:
        if not ln.strip():
            if current:
                chunks.append(current)
                current = []
            continue
        if current:
            has_inst = any(INSTITUTION_RE.search(c) for c in current)
            has_deg = any(DEGREE_RE.search(c) for c in current)
            starts_new_deg = bool(DEGREE_RE.search(ln)) and has_deg
            starts_new_inst = bool(INSTITUTION_RE.search(ln)) and has_inst and not DEGREE_RE.search(ln)
            if (has_inst and has_deg and (INSTITUTION_RE.search(ln) or DEGREE_RE.search(ln))) or starts_new_deg or starts_new_inst:
                chunks.append(current)
                current = [ln]
                continue
        current.append(ln)
    if current:
        chunks.append(current)

    for ch in chunks:
        joined = " | ".join(ch)
        institution: str | None = None
        degree: str | None = None
        field_of_study: str | None = None
        grade_text: str | None = None

        # Extract years
        years = SINGLE_YEAR_RE.findall(joined)
        start_year = years[0] if len(years) >= 2 else None
        end_year = years[-1] if years else None

        # Extract grade
        mg = GRADE_RE.search(joined)
        if mg:
            grade_text = mg.group(0).strip()

        # Split pieces across lines and pipes/dashes
        pieces: list[str] = []
        for ln in ch:
            for seg in re.split(r"\s*(?:\||—|–)\s*", ln):
                seg_clean = DATE_RANGE_RE.sub("", seg).strip(" ,|-•·()")
                if seg_clean:
                    pieces.append(seg_clean)

        for seg in pieces:
            if not institution and INSTITUTION_RE.search(seg):
                # Strip degree if glued with comma
                if "," in seg and DEGREE_RE.search(seg):
                    subparts = [p.strip() for p in seg.split(",")]
                    for sp in subparts:
                        if INSTITUTION_RE.search(sp) and not institution:
                            institution = sp
                        elif DEGREE_RE.search(sp) and not degree:
                            degree = sp
                else:
                    institution = seg
            elif not degree and DEGREE_RE.search(seg):
                seg_no_yr = SINGLE_YEAR_RE.sub("", seg).strip(" ,.-–—|")
                m_in = re.search(r"\bin\s+([A-Za-z][A-Za-z\s&/()-]{2,80})", seg_no_yr, re.IGNORECASE)
                if m_in:
                    field_of_study = m_in.group(1).strip(" ,.-")
                    degree = seg_no_yr[: m_in.start()].strip(" ,.-") or seg_no_yr
                elif "," in seg_no_yr:
                    d_left, d_right = [p.strip(" ,.-") for p in seg_no_yr.split(",", 1)]
                    degree = d_left or seg_no_yr
                    if d_right and len(d_right) >= 3:
                        field_of_study = d_right
                else:
                    degree = seg_no_yr or seg

        if not institution:
            continue

        evidence = _clip_evidence(ch[0] if len(ch[0]) >= 3 else joined)
        items.append(
            EducationItem(
                institution=institution[:180],
                degree=degree[:140] if degree else None,
                field_of_study=field_of_study[:140] if field_of_study else None,
                start_year=start_year,
                end_year=end_year,
                grade_text=grade_text,
                evidence=evidence,
            )
        )
        if len(items) >= 6:
            break

    return items


def _extract_projects(lines: list[str]) -> list[ProjectItem]:
    items: list[ProjectItem] = []
    non_empty = [ln for ln in lines if ln.strip()]
    idx = 0
    while idx < len(non_empty) and len(items) < 12:
        ln = non_empty[idx]
        if BULLET_PREFIX_RE.match(ln) or ln.strip() in {"•", "-", "*", "·"}:
            idx += 1
            continue
        # Skip plain sentence / wrapped bullet lines that are not project headers
        if (ln[0].islower() or (ln.endswith(".") and "|" not in ln and "—" not in ln and "–" not in ln and len(ln) > 45)):
            idx += 1
            continue
        title = re.split(r"\s*(?:\||—|–)\s*", ln)[0].strip()
        if not title or len(title) > 90 or title.endswith("."):
            idx += 1
            continue
        desc_parts: list[str] = []
        j = idx + 1
        while j < len(non_empty):
            nxt = non_empty[j]
            if nxt.strip() in {"•", "-", "*", "·"}:
                j += 1
                continue
            is_bullet = bool(BULLET_PREFIX_RE.match(nxt))
            is_sentence = (
                nxt[0].islower()
                or (nxt.endswith(".") and "|" not in nxt and "—" not in nxt and "–" not in nxt)
                or (len(nxt) > 70 and "|" not in nxt)
            )
            if is_bullet or is_sentence:
                desc_parts.append(BULLET_PREFIX_RE.sub("", nxt).strip())
                j += 1
            else:
                break
        url_m = URL_RE.search(ln)
        url = url_m.group(0) if url_m else None
        items.append(
            ProjectItem(
                name=title,
                summary=" ".join(desc_parts)[:400].strip() or None,
                technologies=[],
                url=url,
                evidence=_clip_evidence(ln),
            )
        )
        idx = j if j > idx + 1 else idx + 1
    return items


def _extract_certifications(lines: list[str]) -> list[CertificationItem]:
    items: list[CertificationItem] = []
    for ln in lines:
        s = BULLET_PREFIX_RE.sub("", ln).strip()
        if not s or len(s) < 3:
            continue
        yr_m = SINGLE_YEAR_RE.search(s)
        year = yr_m.group(1) if yr_m else None
        parts = [p.strip() for p in re.split(r"\s*(?:\||—|–| - )\s*", s) if p.strip()]
        name = parts[0]
        issuer = parts[1] if len(parts) >= 2 and not SINGLE_YEAR_RE.fullmatch(parts[1]) else None
        items.append(
            CertificationItem(
                name=name[:160],
                issuer=issuer[:120] if issuer else None,
                year=year,
                evidence=_clip_evidence(s),
            )
        )
        if len(items) >= 12:
            break
    return items


def extract_resume_deterministic(source_text: str) -> ResumeAutofillExtraction:
    """Zero-hallucination deterministic parser extracting strictly verbatim resume facts."""
    if not source_text or not source_text.strip():
        return ResumeAutofillExtraction()

    header_lines, sections = _split_into_sections(source_text)
    full_name, headline, location = _extract_full_name_and_header(header_lines)
    summary_text = _extract_summary(sections.get("summary", []))
    skills = _extract_skills(sections.get("skills", []))
    experience = _extract_experience(sections.get("experience", []))
    education = _extract_education(sections.get("education", []))
    projects = _extract_projects(sections.get("projects", []))
    certifications = _extract_certifications(sections.get("certifications", []))
    links = _extract_links(source_text)

    if location is None:
        loc_cand: str | None = None
        for exp in experience:
            if exp.location_text and LOCATION_HINT_RE.fullmatch(exp.location_text):
                loc_cand = exp.location_text
                break
        if loc_cand is None:
            for ln in sections.get("education", []):
                for seg in re.split(r"\s*[|•·]\s*", ln):
                    seg_c = seg.strip()
                    if LOCATION_HINT_RE.fullmatch(seg_c):
                        loc_cand = seg_c
                        break
                if loc_cand:
                    break
        if loc_cand:
            parts = [p.strip() for p in loc_cand.split(",") if p.strip()]
            city = parts[0] if len(parts) >= 1 else None
            region = parts[1] if len(parts) >= 2 else None
            country = parts[2] if len(parts) >= 3 else None
            if len(parts) == 2 and parts[1].lower() in {
                "india", "usa", "uk", "united states", "united kingdom", "canada",
                "germany", "singapore", "australia", "france", "netherlands", "uae",
            }:
                country = parts[1]
                region = None
            location = LocationEvidence(city=city, region=region, country=country, evidence=_clip_evidence(loc_cand))

    return ResumeAutofillExtraction(
        schema_version="1",
        full_name=full_name,
        headline=headline,
        summary_text=summary_text,
        location=location,
        skills=skills,
        experience=experience,
        education=education,
        projects=projects,
        certifications=certifications,
        links=links,
    )
