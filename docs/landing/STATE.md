# Landing fix loop — state

Branch: `feat/landing-proof-redesign` (base `1dd8b46` on `main`). No push, no deploy.
Task: consistency and proof redesign for `/` and `/teams` only. Scope kept to `frontend/src/features/marketing/` plus docs, tests and capture scripts.

## Current state (this run)
- Design system written first: `docs/landing/SPEC.md`; motion contract rewritten in `docs/landing/MOTION.md`.
- Shared components in `landing-kit.tsx`: Section, SectionHeader, Card, Chip, Button (magnetic wrapper), Stage, ProofNode, ProofRail. No section hand-rolls its own card/section shell.
- Hero (`landing-hero.tsx`): "What does your resume prove?", one interactive sample board, inline requirement marks in the job post, resume lines at one scale, lime SVG trace (600 ms) to the matched line, dimmed non-active requirements/lines, violet dashed Docker with honest copy, counting result strip, segmented role control with sheet flip, autoplay once at 40% visibility and stop on interaction, Replay, Sample label, mobile inline expand, sticky phone "Check my resume" bar after the hero.
- Journey (`landing-sections.tsx`): pinned 320vh scroll-scrubbed desktop stage with four real app views (resume report, interview waveform, study roadmap, saved jobs pipeline), mobile stacked scenes with inline copy, each labelled Sample. Steps are keyboard buttons that scroll the track.
- Practice: inverted stage band, keeps the interview film/captions/evidence labels/picker, pause control moved into the card header with full aria-label, compact visible text, 44 px target.
- Manifesto: large word-brighten title plus three drawn icons and honest statements.
- Features: asymmetric 12-col layout (7/5 then 4/8) with four live sample loops, one card style, no invented data.
- Close: second inverted stage, kinetic two-line "Know your fit. Show up ready.", magnetic primary (max 8 px), sign-up reassurance, rich four-column footer in the same system.
- Header: solid theme surface pill, hidden legacy smear layers, goo confined to hover blob and Get started droplet, 12 px top offset, phone logo + round menu button, static header logo using `#still` asset.
- Proof line: fixed left margin rail on wide screens that draws with scroll, nodes Resume, Interview, Learn, Apply, ends at close; hidden below 1440 px where section headers show inline nodes. Node labels keep a 32 px minimum gap so Learn/Apply never overlap.
- `/teams`: same header, even 5-up portrait grid, same H2 scale, rich footer.

## Loop notes
- Self-review round 1 (1440/390 light+dark screenshots): fixed dark-on-dark practice H2, overlapping Learn/Apply rail labels, tall feature card dead space, journey mobile duplicate step list, trace stroke not lime, missing requirement dimming, word spacing in manifesto/close.
- Self-review round 2 (recapture): fixed feature grid placement (7/5 + 4/8), pause button wrapping, teams capture waiting for image decode, verified header logo in both themes.
- Check-fix round: `landing-regression` font stack check required hero span to inherit the same Onest stack; lint `react-hooks/refs` required inlining the magnetic ref/handlers in `Button`; new e2e spec corrected keyboard path and checked the 0.6 s animation duration.
- Performance round: hero action grid and equal segmented columns removed two CLS sources; remaining CLS is 0.00665 from the late Onest swap resizing inline marks. LCP 2.0 s and INP 24–32 ms under simulated slow 4G + 4x CPU on the production build.
- Commands (final run, logs in `audit-output/landing-fix/gallery/logs/`): lint 0 errors, typecheck pass, typecheck:test pass, unit tests 196/196, build pass, `validate:landing` 37/37, Playwright 19/19 (landing-revamp 3, liquid-header 11, landing-fix 5).
- Deliverable built as `audit-output/landing-fix.zip` with gallery, screenshots, recordings, SPEC, MOTION, REPORT, raw logs and `changes.bundle`. See REPORT for the one OPEN item (CLS target 0) and NOT VERIFIED items.
