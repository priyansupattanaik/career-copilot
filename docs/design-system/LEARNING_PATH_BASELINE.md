# Learning Path baseline

**Identity:** The Growth Studio  
**Navigation label:** Learning Path  
**Visual status:** **VISUAL DESIGN APPROVED AND FROZEN** (Phase 5 design closure; final weighted scorecard in `audit-output/learning-path-phase-5/26_FINAL_SCORECARD.md`).  
**Technical status:** Local implementation and verification complete. Production release remains separately **BLOCKED** under `audit-output/learning-path-phase-5/28_PRODUCTION_RELEASE_GATE_REGISTER.md` (`LP-REL-01` … `LP-REL-13`).  
**Feature flags:** `ATS_CONFIRMED_SOURCES_ENABLED=false`, `INTERVIEW_PERSONALIZATION_ENABLED=false`, `INTERVIEW_ASSESSMENT_ENABLED=false`.

This document defines the approved Phase 5 design and interaction contract for **The Growth Studio** inside **The Career Workspace** (`WORKSPACE_BASELINE.md`, `WORKSPACE_TOKENS.json`) under **Editorial Intelligence**.

## Preserved routes & chrome

| Route | Purpose |
| --- | --- |
| `/learning` | Growth Studio overview: Continue learning hero, saved paths (Active / Completed), 4-mode goal planner (`learn_skill`, `prepare_role`, `ats_report`, `job_handoff`), curriculum preview, and completed Resume Analysis selector |
| `/learning/:pathId` | Study workspace: desktop roadmap rail + active lesson player/resource pane, practice task, self-check disclosure, and mobile roadmap bottom sheet |

- **Chrome & Global CSS:** Unchanged (`frontend/src/globals.css`, `frontend/src/styles/workbench.css`).
- **Feature stylesheet:** Strictly scoped under `.lp-page` in `frontend/src/features/learning/learning.css`.

## Overview architecture (`/learning`)

- **Editorial header:** `PageHeader` with eyebrow `"The Growth Studio"`, `Instrument Serif` H1 (`"Build your next skill."`), concise supporting copy, and primary `"Continue learning"` / `"Review path"` action when paths exist.
- **Continue learning hero (`.lp-continue-card`):** Shown prominently when at least one saved path exists; displays creation mode, path title, truthful `v3` topic count (`"X of Y required topics complete"`) or `v2` recorded progress (`"Recorded activity progress: Z%"`), next incomplete topic, and resume CTA.
- **Saved learning paths:** Grouped Active then Completed using `.lp-path-card` with restrained progress pill (no redundant inline progress bars), creation source context, and explicit inline delete confirmation (`Confirm delete` / `Cancel`).
- **Start a new learning goal:** Unified planner with `Learn a skill`, `Prepare for a role`, `From resume check`, and `Job-context learning` (when `?job_id=` handoff is active), `Starting level`, `Familiar foundations (optional)` omitting already-familiar foundations from `prepare_role`, and `Preview curriculum` with topic selection checkboxes, `~X min estimate` labels, and `Confirm & save plan` / `Edit goal`.
- **From Resume Analysis:** Directly lists completed ATS runs with tabular-nums scores and linked-path indicator.

## Study workspace (`/learning/:pathId`)

- **Desktop split (`.lp-studio`):** 29% / 71% two-column grid (`minmax(280px, 340px) minmax(0, 1fr)`) within `1200px` max-width.
- **Roadmap rail (`.lp-curriculum`):** Displays truthful `v3 required topics` vs `Recorded activity progress` card, creation source snapshot, and topic list with active spring indicator (respecting `prefers-reduced-motion`).
- **Mobile roadmap sheet (`<=900px`):** `.lp-mobile-roadmap-bar` opens `.lp-sheet-backdrop` / `.lp-sheet-panel` (`role="dialog"`, `aria-modal="true"`, Escape key + backdrop close + focus restoration to trigger).
- **Topic detail & practice:** `Instrument Serif` topic title (`.lp-topic-title`), advisory prerequisites, self-guided Practice task card (`.lp-card-box`), expandable Self-check reference answer (`<details>`), and resource list with truthful badges (`Curated reference`, `Provider video`, `Suggested search`), watch-coverage / completion controls, and explicit `"Not started"` reset semantics.

## Responsive, accessibility & truthfulness

- **Responsive:** Verified across 96+ cells (`320×568` to `2560×1440` + `720×450`, `900×450`) across overview, populated v3 detail, and curriculum preview; `16px` mobile inputs (`font-size: 16px` at `<=640px`); `>=44px` mobile interactive targets.
- **Truthfulness:** No fake live video playback verification, no fake resource grading, no fabricated ATS skill auto-updates, and no disguised `v2` activity percentage as `v3` topic mastery.
