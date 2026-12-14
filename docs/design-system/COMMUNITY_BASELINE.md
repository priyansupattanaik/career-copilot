# Community baseline

**Identity:** The Career Commons  
**Navigation label:** Community  
**Visual status:** **VISUAL DESIGN APPROVED AND FROZEN** (Phase 4 complete).  
**Reported score:** 58 → 90 (Phase 2) → 90 provisional (Phase 3) → Phase 4 final assurance complete in `audit-output/community-phase-4/`.  
**Technical status:** Local implementation, account-deletion safety (`6/6` unit tests + `13/13` real PostgreSQL/PostgREST reduced & complete 15-migration schema regressions), real-browser privacy/isolation (`11/11` checks), and responsive/cross-browser visual assurance (`96/96` matrix cells, `13` screenshots, `3/3` engines, `5` performance traces) verified. Production release remains separately **BLOCKED** under live-environment gates (`COM-REL-01` … `COM-REL-13`).  
**Feature flags:** `ATS_CONFIRMED_SOURCES_ENABLED=false`, `INTERVIEW_PERSONALIZATION_ENABLED=false`, `INTERVIEW_ASSESSMENT_ENABLED=false`.

This document defines the approved and frozen Phase 4 design and interaction contract for **The Career Commons** inside **The Career Workspace** (`WORKSPACE_BASELINE.md`, `WORKSPACE_TOKENS.json`) under **Editorial Intelligence**.

Community is a **read-only professional discovery directory**. It is not a social network: no feed, posts, comments, reactions, messaging, follows, connections, reputation scores, AI matching, embeddings, vector databases or agent frameworks are introduced.

## Preserved routes & chrome

| Route | Purpose |
| --- | --- |
| `/community` | Authenticated directory search (idle until a meaningful query) |
| `/:username` | Public individual profile (intentionally public) |
| `/u/:username` | Public individual profile alias |
| `/settings/profile` | Owner profile management |
| `/settings/privacy` | Owner publication preferences |

- **Chrome & Global CSS:** Unchanged (`frontend/src/globals.css`, `frontend/src/styles/workbench.css`).
- **Feature stylesheet:** Scoped under `.community-page` in `frontend/src/features/community/community.css`.

## Publication boundary

A profile is discoverable only when all of the following hold:

- a valid username exists;
- an authoritative privacy record exists;
- `public_profile` is `true`;
- `profile_visibility` equals `public`.

Private, limited, conflicting, missing or invalid states remain hidden. Anonymous directory requests return HTTP 401. Private direct profile requests return the same non-disclosing unavailable response used for nonexistent public profiles. Legacy profiles are never auto-published.

## Search contract

Searchable published fields (authoritative, identical across database, helper and frontend):

- `username`
- `full_name`
- `target_role`
- `location`

Fields that do not exist on `public.profiles` (`headline`, `current_role`, `career_level`, `career_goal`) are **not** searchable and are not advertised. Queries shorter than 2 characters return no results. Leading `@` is stripped. All whitespace-separated tokens must match (AND). Literal `%` and `_` are escaped.

## Professional role semantics

- `target_role` is an aspiration stored in `public.profiles.target_role`. It is never re-labelled as current employment.
- `current_role` is derived only from exactly one owner-declared `is_current` experience row with a non-empty role. Zero or several such rows yield `NULL` (unknown), never "most recent wins".
- The UI omits an unknown current occupation and never fabricates one.
- Result cards label `Current role` and `Target role` separately and never repeat the same role under both labels.

## Editorial header

- Eyebrow: `THE CAREER COMMONS`
- Display heading: `Careers grow better together.` (Instrument Serif)
- Supporting copy: `Discover professionals through the information they choose to share.`
- Sidebar and breadcrumbs remain labeled `Community`. No competing brand.
- Primary action is professional discovery. No connect/follow/message affordances.

## Search workspace

- Visible accessible label `Search published profiles`.
- Search icon, search input, `Search` action, clear search.
- Placeholder: `Name, username, target role or location`.
- Debounce 320 ms; explicit submit skips debounce only when the query is not already in flight (no duplicate requests).
- Search is not auto-loaded on entry; the directory stays idle until a meaningful query.

## Search suggestions

Compact truthful suggestion chips (target roles and locations only):

- `AI engineer`, `Backend engineer`, `Data engineer`, `Product designer`, `Bengaluru`, `Remote`.

No career-level or skill suggestions. Chips wrap naturally; no horizontally clipped carousels. Mobile touch areas apply.

## Idle state

No fetch and no fabricated results. Intentional discovery state explaining supported search fields. Restrained compass mark. Privacy information accessible. Path to managing publication preferences.

## Professional result cards

Permitted fields only:

- display name, username, safe published avatar or neutral initials, professional headline where supported, current role (if established), target role (accurately labeled), location.
- No fake years of experience, no inferred seniority, no fake metrics.
- One genuine navigation action per card (`/:username`).
- Keyboard navigation and visible focus.

## Results summary and pagination

- Truthful count of shown profiles (`N published profiles shown`, `more matching profiles available`).
- No exhaustive total unless authoritative; no private profiles in counts.
- Existing `Load more results` interaction with pending state, duplicate prevention, retry on failure, and query-bound cursor.
- Late pagination responses that belong to a different owner or superseded query are rejected.

## No-results and error states

Coherent states: no matching published profiles, invalid search, authentication expired, search service unavailable, rate limited, pagination failure, profile unavailable. Accurate recovery actions. Query preserved where appropriate. Private and nonexistent public profiles indistinguishable externally.

## Privacy guidance

- `Your profile, your choice.`
- Only explicitly published profiles are discoverable.
- Private career-preparation information is not included.
- Existing `Manage profile visibility` destination.
- Publication status derived from authoritative owner settings, handled conservatively when missing.

## Public-profile navigation

Preserves `/:username` and `/u/:username`. Narrow corrections only: role labeling, safe public projection, unavailable-profile presentation, visibility correctness, navigation compatibility, private owner access. Verified: search, open profile, back, forward, refresh, old username, private profile, expired authentication.

## Responsive composition

- Desktop: existing workspace rail; editorial header and search region aligned; compact result rows; no unnecessary card stretching. Max rail 1200 px; 24 px major spacing; 16 px surface radius.
- Tablet: readable single-column discovery; shared sidebar behavior.
- Mobile: 16 px gutters; heading, search input and results prioritized; privacy actions secondary but accessible; bottom-navigation and safe-area clearance; content-driven heights.

## Typography

- Major Community display headings: Instrument Serif.
- Interface text: Geist.
- Page display heading: 38–40 px desktop, 28–32 px mobile.
- Section headings: 18–20 px. Result names: 16–18 px. Professional metadata: 13–14 px. Mobile search input: at least 16 px.
- Fonts verified through actual computed measurements, not CSS declarations alone.

## Motion and feedback

- Restrained existing workspace motion. Control feedback 120–160 ms; small transitions 160–200 ms. `prefers-reduced-motion` respected. No continuous animation; no fake engagement statistics; no delayed search results.

## Accessibility

- One main landmark, one meaningful H1, logical heading hierarchy, search landmark, accessible input and clear-search names, suggestion labels, profile-card links, pagination action, loading/error announcements, visible keyboard focus.
- Normal text ≥ 4.5:1, large text ≥ 3:1, functional controls ≥ 3:1, resolved per element (not page root), both themes.
- Preferred mobile target 44 px. Public-profile mobile controls remain 36 px and are excluded from the Community 44 px requirement (documented limitation).

## Unavailable social functionality

No social feed, posts, comments, reactions, messaging, follows, connections, reputation scores, AI matching, embeddings or vector databases. No connection/follow/message affordances are rendered.

## Status

**VISUAL DESIGN APPROVED AND FROZEN (Phase 4).** Visual and interaction assurance verified in Phase 4 (`96/96` responsive cells across `16` viewports × `3` scenes × `2` themes with dark-mode `.cc-button-primary` contrast fixed via `var(--accent-ink, #fff)`, `13` full-page screenshots, `3/3` cross-browser workflows on Chromium/Firefox/WebKit, `5` performance traces, and `11/11` real-browser privacy/isolation checks). Production release remains gated on live environment verification (`COM-REL-01`+). All eight previously approved visual surfaces remain preserved.
