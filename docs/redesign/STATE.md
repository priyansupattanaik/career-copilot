# Career Copilot — End-to-End Total Rehaul State

- **Branch:** `feat/total-rehaul`
- **BASE Commit:** `183278f` (`a11y(landing): achieve 0 axe violations and fit hero within 1366x768`, tip of `feat/landing-rehaul`)
- **Why `183278f`:** Newest branch in this clone that passes `npm run lint`, `npm run typecheck`, `npm run typecheck:test`, `npm run test -- --run` (29/29 files, 198/198 tests), `scripts/verify-boundaries.mjs`, and `npm run build`, and already carries the code-drawn V1–V12 visuals and NEON/AMOLED landing base.
- **New Dependencies Added:** None (`@fontsource-variable/onest`, `motion`, `lucide-react`, `@phosphor-icons/react`, `radix-ui`, `react-router-dom`, `@tanstack/react-query` are already installed).

## Observed Pre-Rehaul Defects to Fix & Never Reintroduce
1. Header edge-touching / navy dark background in `liquid-header.css` — must float inset `>= 16px` from left/right viewport edges and `>= 12px` from top, pure `#000000` in dark, `#FFFFFF` + `#E4E4E4` hairline in light.
2. Hero board card-inside-card nesting — replace with a single clean unnested split Proof Board (`1px` hairline, no nested box chrome) + cursor-aware subtle tilt (max 2deg).
3. Black curtain `clip-path` overlapping light-mode Readiness section — remove overhanging curtain overlaps so zero positioned/sticky/clip-path elements ever cover text or controls.
4. Left vertical proof rail with dots — remove decorative rail entirely (Muji cut list).
5. Signed-in app still uses old navy/gray `--wb-*` tokens (`#10131B`, `#1C2130`, `#3157FF`) instead of unified true-black AMOLED `#000000` / white `#FFFFFF` + `#C6FF1A` NEON system.
6. No global search pill / `Cmd+K` command palette / `g+d/r/i/j/l` + `?` single-key navigation; Dashboard not yet block-based; Onboarding is a single static form instead of a step-by-step Duolingo-style flow; Landing lacks a try-before-signup sample flow.

## 12-Step Progress Loop
- [x] **Step 0:** Baseline inspection, `feat/total-rehaul` created from `183278f`, `SPEC.md`, `MOTION.md`, `CLAIMS.md`, Gates 1–3 built.
- [ ] **Step 1:** Unified NEON/AMOLED tokens (`tokens.css`), Onest Variable + monospace type scale, 12-col 1280px grid, shared primitives.
- [ ] **Step 2:** App shell (collapsible sidebar, slim topbar, mobile 4-tab + More bar), global Search pill & Command Palette (`Ctrl/Cmd+K`), single-key shortcuts (`g+d/r/i/j/l`, `?`).
- [ ] **Step 3:** Dashboard ("Today") block page + hover collapse handles + new-user checklist ring; Duolingo-style full-screen step-by-step Onboarding.
- [ ] **Step 4:** Landing page overhaul (inset floating header, unnested Hero Proof Board + 2deg tilt, try-before-signup sample flow, Apple-style pinned morphing Story, Evidence vs Verdict, Practice, Readiness & Profile, Manifesto, FAQ, Closing + Footer, remove left rail & curtain overlap).
- [ ] **Step 5:** Resume screens (hub, upload, review, report, improve).
- [ ] **Step 6:** Interview screens (hub, setup, prep, device check, full-screen focus live session, report).
- [ ] **Step 7:** Jobs screens (Airbnb expanding search pill, detail, saved pipeline list/board/table views).
- [ ] **Step 8:** Learning screens (home, new goal, path, topic player, delete dialog).
- [ ] **Step 9:** Community directory (Airbnb expanding search pill) & Public Profile (`/:username`, `/u/:username`).
- [ ] **Step 10:** Settings (profile, account, preferences, privacy, dialogs), Auth (sign in/up/forgot/reset/verify), Teams, 404/Error/Empty/Loading states.
- [ ] **Step 11:** Dead code/CSS/asset cleanup, performance & accessibility pass, cross-browser check.
- [ ] **Step 12:** Final verification, contact sheets (390 & 1440), scroll recordings, full-flow fixture walk, honest `REPORT.md`, `audit-output/total-rehaul.zip`.
