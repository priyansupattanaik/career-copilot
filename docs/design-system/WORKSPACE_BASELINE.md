# The Career Workspace baseline

**Visual status: APPROVED AND FROZEN.** Provisional design score **93/100**.

This document records the application shell that Phase 2 implemented and this closure froze. It is documentation of the current local source. It is not a second runtime. Feature pages keep their own content styling until each feature is redesigned.

Live authenticated integration is **not verified**. Production release readiness remains **conditional**.

Historical evidence: [Phase 2 summary](../../audit-output/application-shell-phase-2/00_IMPLEMENTATION_SUMMARY.md), [scorecard](../../audit-output/application-shell-phase-2/23_FINAL_SCORECARD.md), [limitations](../../audit-output/application-shell-phase-2/24_REMAINING_LIMITATIONS.md), [release readiness](../../audit-output/application-shell-phase-2/25_RELEASE_READINESS.md), [closure](../../audit-output/application-shell-closure/00_CLOSURE_SUMMARY.md).

## Identity

The workspace is the application expression of Editorial Intelligence. Its name is The Career Workspace. Public landing remains Editorial Intelligence. Authentication remains The Career Entryway. Dashboard's provisional creative direction, Career Command Centre, is not part of this frozen shell.

Chrome uses Geist. Selected major headings use Instrument Serif. Numerical roles use Geist Mono with tabular figures. Surfaces are warm-neutral in light mode and obsidian in dark mode. Tokens live in `frontend/src/styles/workbench.css` under `.workspace.workbench-shell` and `[data-theme="dark"] :is(.workspace.workbench-shell, [data-workspace-overlay])`. The JSON copy is [WORKSPACE_TOKENS.json](WORKSPACE_TOKENS.json). Component contracts are [WORKSPACE_COMPONENT_GUIDELINES.md](WORKSPACE_COMPONENT_GUIDELINES.md).

## Architecture

One provider tree in `frontend/src/main.tsx`:

`QueryClientProvider` (`frontend/src/shared/lib/query-client.ts`) → `BrowserRouter` → `ThemeProvider` (`frontend/src/shared/theme.tsx`) → `App`.

Protected routes sit behind `ProtectedRoute` in `frontend/src/App.tsx`. Onboarding uses that guard and its own layout. Every other signed-in product route uses `WorkspaceRoute`:

`WorkspaceBootstrapProvider` → `WorkspaceShell` → `ErrorBoundary` → `Suspense` → route element.

Bootstrap is loaded by `frontend/src/features/workspace/api.ts` through the existing `apiRequest` client. Scope is `full` on `/dashboard` and `shell` elsewhere. There is no second shell, no second query client, and no second theme provider.

## Nested workspace routes

These 23 patterns are the `WorkspaceRoute` children in `frontend/src/App.tsx`. Onboarding is separate, at `/onboarding`.

| Path | Behavior |
| --- | --- |
| `/dashboard` | Dashboard |
| `/jobs` | Jobs home |
| `/jobs/saved` | Jobs home, saved only |
| `/jobs/:jobId` | Job detail |
| `/community` | Community profiles |
| `/learning` | Learning home |
| `/learning/:pathId` | Learning path |
| `/learning/topic/:topicId` | Redirect to `/learning` |
| `/mock-interview` | Interview home |
| `/mock-interview/preparation` | Preparation |
| `/mock-interview/setup` | Setup |
| `/mock-interview/report/:sessionId` | Report |
| `/mock-interview/session/:sessionId` | Session |
| `/resume-analysis` | Analysis history |
| `/resume-analysis/new` | New analysis |
| `/resume-analysis/report/:reportId` | ATS report |
| `/resume-studio` | Redirect to `/resume-analysis` |
| `/resume-analysis/review` | Redirect to `/resume-analysis?tab=upload` |
| `/settings` | Redirect to `/settings/profile` |
| `/settings/profile` | Profile settings |
| `/settings/account` | Account settings |
| `/settings/preferences` | Preference settings |
| `/settings/privacy` | Privacy settings |

Canonical destinations are `frontend/src/shared/routes.ts`. Navigation order in `frontend/src/features/workspace/components/workspace-shell.tsx` is Dashboard, Resume Analysis, Mock Interview, Learning Path, Recommended Jobs, Community. Settings is not in the primary list. Mobile primary is Dashboard, Resume, Interview, Jobs, then More. More contains Learning Path, Community, and Settings.

## Shell structure

Desktop (`min-width: 1024px`): sidebar 232px, sticky, full viewport height. Header 56px. Account trigger is a 44×44px button. Avatar art inside it is 32px.

Tablet (`768–1023px` and height at least 480px): the same sidebar becomes a 72px icon rail. Labels are visually hidden and remain accessible. Nav targets are at least 44×44px.

Compact (`max-width: 767px`, or height under 480px): the sidebar is not displayed. A fixed bottom bar shows four links and More. Bar height is `56px + safe-area inset`. Under 480px height the header and tab slots are 44px and labels hide.

Breadcrumbs render in the header from the category label plus an optional detail title. The current crumb uses `aria-current="page"`. Ancestor links remain links. Below 768px, or in the short frame, breadcrumbs are not displayed and a compact brand mark is shown instead.

Active navigation uses `aria-current="page"` for an exact href match and `aria-current="location"` for a descendant. Settings matches `/settings` and its children.

The document has one `main` landmark. A skip link targets it. After an in-app navigation the shell moves focus to `main` once route loading content is gone, unless an overlay still owns focus. Closing the account menu or More sheet returns focus to the control that opened it when that control is still on the same path.

## Theme

`frontend/index.html` sets `data-theme` before paint from `localStorage` key `career-copilot-theme`, or from `prefers-color-scheme` when nothing is stored. `ThemeProvider` keeps the same key. Portals that must inherit workspace colors are marked `data-workspace-overlay`.

## Content rails

`.workbench-shell` sets `--wb-rail: 1200px` and `--wb-gutter: 32px`. `[data-workspace-rail="wide"]` sets the rail to 1440px. No current route opts into the wide rail. `WorkspaceShell` defaults `rail` to `"standard"`.

Desktop content padding is 32px top, the gutter on the sides, and 40px bottom. Tablet gutter is 24px. Mobile gutter is 16px, with bottom padding `72px + safe-area inset` so content clears the bottom bar.

## Shared components, loading, and errors

Shared primitives are exported from `frontend/src/shared/ui/workbench.tsx` and styled in `workbench.css`. The shell wraps route content in `ErrorBoundary` (`frontend/src/components/ui/error-boundary.tsx`) and `ToastProvider`. Lazy route entry shows "Loading page…". A thrown route error keeps the shell and renders one error region inside `main`.

## Motion

Route content fades and rises 4px over 150ms when reduced motion is not requested. Sidebar width animates 190ms. Score rings animate only inside the shared `ScoreRing` component, not in the shell. `prefers-reduced-motion: reduce` removes shell, sheet, toast, button-press, and score-ring transitions.

## Access and demo boundaries

`ProtectedRoute` requires a session. Development demo mode is `career_copilot_demo=1` and is ignored when `import.meta.env.PROD` is true (`frontend/src/features/auth/demo-session.ts`, `frontend/src/shared/config.ts`). Production builds must not treat that cookie as an authenticated session.

Simulated checks use the development server and the demo cookie, or an audit fixture that never calls a real account. They are not live integration.

## Source paths

| Concern | Path |
| --- | --- |
| HTML theme boot | `frontend/index.html` |
| Providers and routes | `frontend/src/main.tsx`, `frontend/src/App.tsx` |
| Shell | `frontend/src/features/workspace/components/workspace-shell.tsx` |
| Bootstrap | `frontend/src/features/workspace/bootstrap-context.tsx`, `frontend/src/features/workspace/api.ts` |
| Workbench UI and CSS | `frontend/src/shared/ui/workbench.tsx`, `frontend/src/styles/workbench.css` |
| Errors | `frontend/src/components/ui/error-boundary.tsx`, `frontend/src/components/ui/error-6.tsx` |
| Shell regression | `frontend/e2e/workspace-shell.spec.ts` |
