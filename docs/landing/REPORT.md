# Landing fix report — `feat/landing-proof-redesign`

Status: **PARTIAL PASS** — every section has screenshot/video evidence and every command is green. One budget item is OPEN: CLS is 0.00665 against a target of 0.

## What changed
- New design system in `docs/landing/SPEC.md`; motion rules in `docs/landing/MOTION.md`.
- Shared components: `landing-kit.tsx` (Section, SectionHeader, Card, Chip, Button, Stage, ProofNode, ProofRail), `landing-hero.tsx` (HeroBoard, MobileCheckBar), `landing-sections.tsx` (Journey, Practice, Manifesto, Features, Close).
- One inverted stage band is repeated for Practice and Close; all other bands use canvas + raised cards.
- Hero: "What does your resume prove?" interactive sample board. Inline requirement marks in the job post; single-scale resume; lime SVG trace (600 ms, checked in e2e) to the proving line; others dim to 0.55 opacity; Docker has no trace, violet dashed underline and "Only add it if you can point to work you did."; result strip counts "3 of 4 requirements found"; segmented role control swaps both sheets; autoplay once at 40% visibility and stops on interaction; Replay; Sample labels; mobile inline expansion; sticky phone bar after the hero.
- Journey: pinned scroll-scrubbed desktop stage with four real product views (resume report, interview waveform, roadmap, saved jobs pipeline) and mobile stacked scenes.
- Practice: pause control in the card header, compact "Pause"/"Resume" text with full accessible name; film, captions, evidence labels and picker preserved.
- Manifesto: word-by-word brighten title plus three drawn icons and honest statements.
- Features: asymmetric 7/5 + 4/8 layout with four live sample loops, one card style.
- Close: inverted stage, kinetic title, magnetic button (max 8 px), sign-up reassurance, four-column footer.
- Header: connected solid theme pill, 12 px top offset, hidden legacy smear layers, theme-aware static logo, phone logo + round menu; all links, Platform menu, keyboard and full-screen sheet behaviour kept.
- `/teams`: same header, even 5-up portrait grid, same type scale.
- Proof rail: margin line on wide screens with Resume, Interview, Learn, Apply nodes and 32 px minimum label gap; inline nodes on small screens.

## Evidence in this package
- `screenshots/`: 100+ captures. Full pages, sections and `/teams` at 320, 390, 768, 1440, 1920 in light and dark; states (`mid-trace`, `hero-missing`, `hero-tap`) at 1440/390; journey steps 2–4 at 1440; contact sheets at 390 and 1440; 2560 is covered by the automated overflow test only.
- `recordings/tour-1440.webm` and `recordings/tour-390.webm`: interaction and scroll tour of both pages.
- `logs/`: lint, typecheck, typecheck:test, unit tests, build, `validate:landing`, Playwright and throttled mobile performance raw logs.

## Final check results (this run)
| Check | Result |
| --- | --- |
| `npm run lint` | exit 0, 0 errors (warnings remain from pre-existing patterns) |
| `npm run typecheck` | exit 0 |
| `npm run typecheck:test` | exit 0 |
| `npm test` | 28 files, 196/196 tests passed |
| `npm run build` | pass; index `295.62 kB`, gzip `89.32 kB` |
| `node scripts/validate-landing.mjs` | 37/37 PASS (pause/resume, autoplay, reduced motion, candidate picker, header menu assertions kept) |
| Playwright (`landing-revamp`, `liquid-header`, `landing-fix`) | 19/19 passed |
| New Playwright tests | keyboard trace and dimming, reduced motion static frames, sticky mobile bar, no overflow light/dark at 320–2560 on `/` and `/teams` |

## Measured budgets (production build, Chromium, 390×844, simulated slow 4G: 150 ms RTT, 1.6 Mbps down, CPU 4×)
- LCP: 2012 ms and 2044 ms in two runs (budget < 2500 ms) — PASS.
- INP proxy (max event duration during Replay and role switch): 32 ms and 24 ms (budget < 200 ms) — PASS.
- CLS: 0.00665 in both runs (target 0) — **OPEN**. Cause: Onest finishes loading after React mounts and resizes inline requirement marks/labels. Fixing it needs the font preload in the HTML head before JS, which is outside the marketing scope. It is well inside the "good" field threshold (0.1).
- Landing JS increase: baseline `index` gzip 85.14 kB at `1dd8b46` → 89.32 kB now, **+4.18 kB gzip** (budget < 60 kB) — PASS. Baseline built from a temporary worktree of `1dd8b46` with the same toolchain.
- Interview media remains lazy/gated; no new videos or images were added.

## Self-review rounds
1. Round 1: fixed practice heading contrast on stage, rail label collision, tall feature card empty space, duplicate mobile journey steps, non-lime trace, missing dimming, word spacing.
2. Round 2: fixed feature grid row placement, compacted pause control, fixed capture wait for team photos, verified header logo both themes.
3. Check-fix round: hero span font stack for the regression check, lint-clean magnetic ref handlers, e2e keyboard path and animation-duration assertion.
4. Performance round: fixed two CLS sources (hero button row and segmented role columns) by using fixed tracks.

## OPEN
- CLS target 0 vs measured 0.00665 (font swap; see above).

## NOT VERIFIED
- Real-user field metrics (no RUM); numbers are lab measurements on the local preview build.
- Safari and Firefox rendering; all browser checks ran in Chromium.
- Manual screen-reader pass; automated accessibility/keyboard checks passed.
- 2560 px was checked for overflow in tests but not visually reviewed as a screenshot.
- Provenance of the existing interview clips is unchanged and not independently confirmed here.
