# Landing page baseline

**Visual status: APPROVED AND FROZEN. Phase 3 score: 95/100.** The freeze covers navigation, hero copy and geometry, interview footage and presentation, product examples, closing CTA, footer, typography, palette, spacing, decorative grid and existing motion. Future changes to these elements require an explicitly approved design change or a narrowly scoped correction for a reproduced defect.

## Approved page and architecture

| Order | Surface | Existing component or pattern |
| --- | --- | --- |
| 1 | Sticky navigation and skip link | Shared `Navigation5` with `landing` enabled, `BrandMark`, and skip to `#main-content`. |
| 2 | Hero | `LandingPage` presents “Know your fit. Show up ready.” next to `InterviewDemo`. |
| 3 | Practice | `PracticePreview` shows an illustrative completed-session count, readiness, and session review. |
| 4 | Career workflow | Three ordered steps and `ResumeComparison`, with example exact-line matches and the missing Docker requirement. |
| 5 | Profile | `ProfilePreview` shows illustrative resume, practice, and saved-job activity. |
| 6 | Closing action | Shared `PrimaryLink` and sign-in link. |
| 7 | Footer | `LandingFooter` repeats brand and groups product/account links. |

`LandingPage` imports its scoped `landing.css` and uses `useReveal` for visibility-triggered section entry. `Navigation5` retains desktop Platform disclosure and a mobile dialog with expandable Platform choices, scroll containment, Escape, backdrop dismissal and focus return. Account and theme controls remain in their current positions and the theme preference persists.

| Action | Destination |
| --- | --- |
| Get started | `/sign-up` from navigation, hero, closing and footer |
| Sign in | `/sign-in` |
| See an example / Video practice | `#practice` |
| How it works | `#system` |
| Practice sign-in handoff | `/mock-interview/preparation` |
| Resume upload sign-in handoff | `/resume-analysis?tab=upload` |
| Team / Community | `/teams` / `/community` (Community in navigation) |
| Desktop Platform links | `/resume-analysis?tab=upload`, `/resume-analysis`, `/mock-interview/preparation`, `/learning` |
| Mobile Platform links | `/resume-analysis?tab=upload`, `/mock-interview/preparation`, `/learning`, `/jobs` |

Protected links keep their existing signed-out redirect behavior and preserve destination queries. The interview uses the existing muted portrait `/media/interview-practice.mp4` and `/media/interview-practice-poster.webp`. Its clock, four sample questions and response typing share an elapsed timeline. Visibility and viewport state suspend it. Reduced motion starts with a still; explicit play opts in. Explicit pause survives a visibility change. If footage fails, the original poster and text remain. The demo, practice, resume, and profile examples carry visible sample disclosures.

## Source and evidence

[LandingPage](../../frontend/src/features/marketing/components/landing.tsx) · [InterviewDemo](../../frontend/src/features/marketing/components/interview-demo.tsx) · [Landing CSS](../../frontend/src/features/marketing/landing.css) · [Section reveal](../../frontend/src/features/marketing/use-reveal.ts) · [Navigation5](../../frontend/src/components/ui/navigation-5.tsx) · [Optional warm-up](../../frontend/src/shared/route-prefetch.ts)

[Phase 3 scorecard](../../audit-output/landing-page-phase-3/13_FINAL_SCORECARD.md) · [Original issue matrix](../../audit-output/landing-page-phase-3/05_PHASE_2_REGRESSION_MATRIX.md) · [Screenshot manifest](../../audit-output/landing-page-phase-3/16_SCREENSHOT_MANIFEST.md) · [Closure limitations and technical scope](../../audit-output/landing-page-closure/05_REMAINING_LIMITATIONS.md)
