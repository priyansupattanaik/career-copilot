# Mock Interview baseline

**Identity:** The Interview Room  
**Navigation label:** Mock Interview  
**Visual status:** **APPROVED AND FROZEN** (Phase 5 design closure; reported Phase 5 scorecard in `audit-output/mock-interview-phase-5/29_FINAL_SCORECARD.md`).  
**Technical status:** Local release candidate only. Production activation is **not authorized**.  
**Feature flags:** `INTERVIEW_PERSONALIZATION_ENABLED=false`, `INTERVIEW_ASSESSMENT_ENABLED=false`, `ATS_CONFIRMED_SOURCES_ENABLED=false`. Numerical interview assessment remains disabled (`numerical_scores=false`).

This document records the approved Phase 5 design and interaction contract for **The Interview Room**. Visual design approval is separate from live integration, independent model evaluation, and production release readiness, which live in `audit-output/mock-interview-phase-5/31_PRODUCTION_RELEASE_GATE_REGISTER.md` (`MI-REL-01` … `MI-REL-14`).

## Relationship to the parent design system

The Interview Room sits inside **The Career Workspace** (`WORKSPACE_BASELINE.md`, `WORKSPACE_TOKENS.json`) under the **Editorial Intelligence** parent identity.

- **Chrome & Shell:** Unchanged. Uses the approved workspace sidebar, header, bottom navigation, More sheet, and account menu.
- **Global CSS:** Unchanged (`frontend/src/globals.css`).
- **Tokens:** All colors, surfaces, hairlines, focus rings, and font families resolve through the workspace shell variables (`--ink`, `--ink-2`, `--ink-3`, `--surface-1`, `--surface-2`, `--hairline`, `--accent`, `--accent-soft`, `--ok`, `--ok-soft`, `--warn`, `--warn-soft`, `--danger`, `--danger-soft`, `--font-display`, `--font-sans`, `--font-mono`). No competing theme values are introduced.
- **Typography:** Instrument Serif (`--font-display`) for major editorial headings and the active session question; Geist (`--font-sans`) for interface controls, forms, and dense report text; Geist Mono (`--font-mono`) with tabular numerals for step counters, overlines, and word/character counts.
- **Feature stylesheet:** Scoped under `.mi-page` in `frontend/src/features/interview/interview-phase-four.css`.

## Preserved routes

| Route | Purpose |
| --- | --- |
| `/mock-interview` | Practice Hub: primary action, recoverable local draft, preparation link, and session history |
| `/mock-interview/preparation` | Preparation Workspace: confirmed resume/JD overlap, study topics, and Learning Path link |
| `/mock-interview/setup` | Interview Setup: single authoritative form + derived round summary + optional device check |
| `/mock-interview/session/:sessionId` | The Interview Room: focused question H1, response composer, progress rail, optional camera preview |
| `/mock-interview/report/:sessionId` | Practice Report: evidence-only report, factual checks, AI coaching, or preserved legacy report |

## Hub (`/mock-interview`)

- **Hierarchy:** Editorial `PageHeader` ("Practice *interview*"), recoverable local draft card when present (showing role, focus, question count, Resume local draft, and Manage draft), Generic practice card with fixed-round facts, Preparation card, and Recent sessions aside.
- **History:** Displays role/mode title, explicit status chip (`Completed`, `Completed · evidence only`, `In progress`, `Failed`, `Draft`), mode, question count, locale date (when valid), Report/Open session link, and separated destructive Delete button with confirmation.
- **No fabricated metrics:** No practice streaks, readiness scores, or progress charts.

## Preparation (`/mock-interview/preparation`)

- **Confirmed documents ready:** Displays confirmed resume and job description selectors, document word overlap percentage (explicitly labeled as word overlap, not a hiring prediction), matched vs. not-found requirements, study plan with priority tags, Learning Path link, and categorized preparation questions.
- **Missing documents:** Concise two-document checklist linking to Resume Analysis and Jobs, paired with an immediate Generic practice action so candidates are never blocked.

## Setup (`/mock-interview/setup`)

- **Composition:** Two-column desktop layout (authoritative form on the left, sticky derived Round Summary on the right) stacking into a single column on narrow viewports.
- **Sources:** Native accessible `<select>` controls. When `personalization=false`, only generic practice is active. When `personalization=true`, supports `generic`, `role_topic`, `resume`, and `resume_jd`.
- **Focus:** `mixed`, `behavioural`, `technical`, `hr` (labeled Background).
- **Counts & Difficulty:** Fixed question counts `3`, `5`, `8`. Difficulty (`beginner`, `intermediate`, `advanced`) appears only for personalized plans, described by task characteristics (foundations, practical trade-offs, competing constraints).
- **Consent:** Explicit checkbox required for personalized question planning.

## Device states

- **Default:** Camera and microphone disabled on load; typed response always available.
- **Explicit actions:** Separate "Enable camera preview" and "Enable microphone check" buttons (`InterviewDeviceCheck`). Camera preview is local-only and never used as a scoring input.
- **Lifecycle:** Tracks stop on disable, route navigation, and `pagehide`.

## Session layout (`/mock-interview/session/:sessionId`)

- **Header bar:** Compact room bar with focus/role identity, `Question N of M` counter, status chip, and secondary `Leave round` button separated from the primary answer action.
- **Main composition:** 2-column desktop grid (~68–72% main question/response column, ~28–32% secondary context/device column) stacking below container breakpoint.
- **Question typography:** Active question is the sole `<h1>` (`var(--wb-display, "Instrument Serif", Georgia, serif)` at `clamp(28px, 2.8vw, 34px)` desktop / `clamp(24px, 6.5vw, 28px)` mobile, `max-width: 48ch`), never truncated, with on-demand `Play question` audio control (`idle`, `loading`, `playing` states) and optional one-time clarification replacement on the final slot for personalized plans.
- **Response controls:** Labeled `<textarea>` (`min-height: 184px` desktop, `144px` and `16px` font size mobile) with live character count (`20,000` max) and descriptive word count, optional browser speech input with explicit disclosure, and single primary progression button (`Accept answer and continue` / `Accept final answer`).
- **Draft & Leave:** Account-bound `sessionStorage` draft recovery across reloads; deliberate `Leave round` `<dialog>` offering `Continue interview`, `Leave and keep draft`, and `Discard round`.
- **Completion:** Atomic `Saving session…` commit to `/interviews/commit`; retains draft on error for safe retry.

## Report variants & assessment distinctions (`/mock-interview/report/:sessionId`)

- **Supported states:** Evidence-only report, Assessment eligible (not requested), Assessment pending, Assessment available, Partial assessment, Assessment failed, Legacy scored report (preserving `0/100` and legacy dimensions), Source unavailable, and Report missing/unauthorized.
- **Factual checks vs. AI coaching:** Visually and textually separated. `reviewed_reference` renders as "Reviewed factual check" with exact candidate quote; `model_coaching` renders as "AI coaching" with interpretation and optional "Try this" suggestion; missing/abstained items remain explicitly unavailable.
- **No numerical scores:** New reports never invent overall scores, readiness percentages, confidence meters, or hiring probabilities.

## Responsive rules, motion, and accessibility

- **Responsive:** Tested across 14 viewports (`320×568` to `2560×1440`) plus short landscape (`720×450`, `900×450`) in both light and dark themes (140/140 cells passing with zero horizontal overflow).
- **Motion:** Subtle, non-blocking transitions; `prefers-reduced-motion: reduce` respected.
- **Accessibility:** Single `<main>` landmark, single `<h1>` per route, >=44px mobile touch targets, verified WCAG 2.x AA contrast pairs, keyboard navigation, and status announcements (`role="status"`, `role="alert"`). Native browser-menu zoom and live screen-reader speech remain open for Phase 5 owner-operated verification.

## Unavailable functionality (explicitly preserved)

- No live external AI, TTS, or STT calls in default production configuration.
- No numerical interview scoring (`numerical_scores=false`).
- No physical camera/microphone recording or gaze-based assessment.
- No cross-device draft synchronization.
