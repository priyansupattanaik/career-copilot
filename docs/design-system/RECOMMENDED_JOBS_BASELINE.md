# Recommended Jobs baseline

**Identity:** Opportunity Studio  
**Navigation label:** Recommended Jobs  
**Visual status:** **APPROVED AND FROZEN** (Phase 5 design closure; reported Phase 5 scorecard in `audit-output/recommended-jobs-phase-5/26_FINAL_SCORECARD.md`).  
**Technical status:** Local implementation pass only. Production release remains separately **BLOCKED** under `audit-output/recommended-jobs-phase-5/28_PRODUCTION_RELEASE_GATE_REGISTER.md` (`RJ-REL-01` … `RJ-REL-14`).  
**Feature flags:** `INTERVIEW_PERSONALIZATION_ENABLED=false`, `INTERVIEW_ASSESSMENT_ENABLED=false`, `ATS_CONFIRMED_SOURCES_ENABLED=false`.

This document defines the approved Phase 5 design and interaction contract for **Opportunity Studio** inside **The Career Workspace** (`WORKSPACE_BASELINE.md`, `WORKSPACE_TOKENS.json`) under **Editorial Intelligence**.

## Preserved routes & chrome

| Route | Purpose |
| --- | --- |
| `/jobs` | Discovery feed (`mode=explore` default without resume prerequisite; `mode=recommended` with confirmed resume) |
| `/jobs/saved` | Saved jobs pipeline (`All tracked`, `Saved`, `Applied`, `Rejected`) and snapshot preservation |
| `/jobs/:jobId` | Direct job detail view sharing `JobFacts` and `JobPreparation` with the modal overlay |

- **Chrome & Global CSS:** Unchanged (`frontend/src/globals.css`, `frontend/src/styles/workbench.css`).
- **Feature stylesheet:** Scoped under `.jobs-radar-page`, `.jobs-dialog`, `.jobs-dialog-overlay` in `frontend/src/features/jobs/components/jobs.css`.

## Discovery header & toolbar

- **Header:** Editorial `PageHeader` (`Instrument Serif` H1: `"Explore jobs"`, `"Recommended jobs"`, or `"Saved jobs"`) with compact `Refresh listings` and `View saved (N)` (`tabular-nums`) actions.
- **Discovery modes:** Segmented tabs (`Explore`, `Recommendations`) inside `.jobs-toolbar`. Explore never requires a confirmed resume; Recommendations requires an active confirmed resume verified before and after generation.
- **Search & filters:** Unified PostgreSQL-backed search (`q` capped at 160 chars / 12 tokens), `Sort by` (`relevance`, `published`, `retrieved`), expandable `Filters` grid (`location`, `work_mode`, `employment`, `experience`, `sponsorship`, `posted_days`, `availability`), removable active filter chips, and `Clear search and filters`.
- **Preferences:** Visually subordinate `Discovery preferences` disclosure (`target_role`, `relevant_years`, `mandatory_location`, `sponsorship_country`, `requires_sponsorship`, `hide_conflicts`), persisted per owner, arranged side-by-side with `How recommendations work` on desktop (`>=720px`) when collapsed.

## Job cards & desktop layout

- **Layout decision:** Single-column discovery feed with accessible Radix `Dialog` modal (`JobModal`) and direct `/jobs/:jobId` route. Desktop split-view was evaluated and deferred because narrow desktop rails (`1024px`–`1280px`) compress card titles and auto-selection alters route/focus semantics.
- **Card hierarchy:** Neutral monogram tile (`40×40px` desktop, `32×32px` mobile), independent `Geist` 16px title button, employer/location/work-mode/employment/posted metadata line, optional requirement evidence line, and right-aligned `.jobs-listing-aside` on desktop (`>=720px`) housing restrained semantic chips (compatible salary, eligibility status, mandatory experience, sponsorship statement, availability) and independent `Save` / `Saved` button (`>=44px` mobile).
- **No fabricated metrics:** No universal match percentages, no 55/45 internal score exposure, no fake employer logos.

## Job detail, eligibility, provenance & handoffs

- **Top decision band:** Key metadata + `salaryStatus` (`Salary not disclosed` / `Salary information incomplete` / compatible units) + `JobActions` (`Open application site · host` / `Open provider listing · host`, `Save`/`Unsave`, `Mark applied`, `Mark rejected`, `Dismiss listing`, `Recorded status`). Opening an external destination never marks applied.
- **Eligibility & Resume evidence grid:** Separate `Eligibility` and `Resume evidence` panels. Unknown sponsorship remains unknown; `explicit_conflict` is never hidden by skill overlap.
- **Preparation handoffs:** `Prepare for this listing` disclosure with guarded `Copy job description` (revalidates `GET /jobs/:jobId` freshness before copying), `Open Resume Analysis` (`/resume-analysis/new`), and `Open generic interview practice` (`/mock-interview/setup`) consuming `/interviews/capabilities`.
- **Provenance footer:** Separates `source`, `published_at`, `retrieved_at`, `last_observed_at`, `expires_at`, and `availability`.

## Saved jobs, loading, responsive & accessibility

- **Saved jobs (`/jobs/saved`):** Authoritative pipeline tabs with `tabular-nums`, snapshot preservation (`catalog_unavailable`), and explicit status tracking.
- **Loading & recovery:** Skeleton cards (`JobCardSkeleton`), empty state (`EmptyState`), unconfirmed-resume alert with `Explore jobs` fallback, provider-failure preservation, and per-job pending mutation lock.
- **Responsive & motion:** Tested across 96 base cells (`320×568` to `2560×1440` + `720×450`, `900×450`); `16px` mobile inputs; `>=44px` mobile touch targets; `prefers-reduced-motion: reduce` respected.
- **Unavailable capabilities:** No live FreeHire calls, no AI reranking, no automatic JD import (`ATS_CONFIRMED_SOURCES_ENABLED=false`), no personalized interview plans (`INTERVIEW_PERSONALIZATION_ENABLED=false`).
