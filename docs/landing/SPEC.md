# Landing design system — SPEC

Scope: `/` and `/teams` only. Shared tokens, no signed-in app, auth, API or backend changes.

## Product message
Career Copilot shows a fresher, line by line, which parts of their resume prove what a job asks for, and what is missing. It then helps them practise explaining that work, follow a study plan for the gaps, and track the roles they apply to. It gives evidence, not verdicts: no hiring-chance score; "missing" means "not found"; interview reports show evidence only.

## Surfaces
- Page canvas (`--lp-bg`) and white cards (`--lp-surface`; dark theme raised `--lp-surface-raised`).
- One inverted "stage" band (`--lp-stage-bg`, fixed dark navy in both themes) used twice: Practice and Close.
- No other background colours.

## Colour
- Keep current tokens. Lime `--marker`: primary action and matched evidence only.
- Mint `--mint`: confirmed evidence. Violet `--violet` dashed underline: not found.
- Blue `--lp-focus`: links and focus. No red, no extra accents.

## Type (Onest)
- Display: 72 px from 1024 px, 48 px below that. Never above 72 px, including short viewports.
- H2: 60 px from 1280 px, 56 px from 768 px, 36 px below that.
- Manifesto sentence: 112–120 px desktop, 48 px mobile, on the stage surface.
- Lead: 22–24 px desktop, 18 px mobile. Body: 18. Card text: 16. Caption: 14. Nothing under 14 px.
- Max 2 weights per section. No eyebrow style; node labels are the only small labels.
- One hand-drawn lime highlighter stroke under a single phrase in each section. Same SVG everywhere. No other decoration.

## Layout
- 12-column grid, 1200 px content width.
- Section padding: 128 px desktop, 80 px mobile.
- 8 px spacing scale. Radius: 20 px cards, 12 px controls, pill for actions only.
- Hairline borders. No shadows except floating layers (header, panel, sheet).

## Shared components (`components/landing-kit.tsx`)
`Section`, `SectionHeader`, `Card`, `Chip`, `Button`, `Stage`, `ProofNode`, `SampleBadge`, `ProofRail`.
No section hand-rolls its own card, chip, button, heading or sample label.

## The proof line
One continuous 2 px line in the page margin (desktop ≥ 1440 px), aligned to the content grid. Nodes labelled Resume, Interview, Learn, Apply light as their sections pass. Hidden below 1440 px, where each section shows its node inline.

## Sections
1. Hero: "What does your resume prove?" — one interactive sample board. Job post paragraph with inline requirement marks; resume lines at one scale. Hover/focus/tap a requirement draws an SVG line (600 ms) to its resume line; matched line lights lime, others dim. Docker: violet dashed underline, "Only add it if you can point to work you did." Result strip: "3 of 4 requirements found". Segmented role control swaps both sheets with a short flip. Mobile stacks documents and shows the matched line inline; no line drawing. Autoplay once at 40 % visible, stops on first interaction. Buttons: Check my resume (primary), Replay (quiet). Board labelled Sample.
2. Journey (`#system`): pinned, scroll-scrubbed desktop stage with four sample product views (resume report, interview question with waveform, roadmap, saved-jobs pipeline). Mobile: four stacked scenes that animate in once. Each view labelled Sample.
3. Practice (`#practice`): inverted stage. Keeps the interview film. Question writes word by word, example answer captions, evidence marks (no scores), candidate picker. Pause control lives in the card header with AA contrast.
4. Evidence, not a verdict: manifesto in large type; words brighten with scroll. Three honest statements with small drawn icons.
5. What you get: asymmetric layout of four real features, each a different size/shape with a sample loop: resume match, interview practice, study plan, job tracking. Only labelled sample content.
6. Close: inverted stage. Kinetic "Know your fit. Show up ready." Magnetic primary button (max 8 px). Reassurance matches sign-up: create an account, then sign in to check a resume. Rich footer in the same system.
7. `/teams`: same header, even portrait grid, same type scale.

## Header
One connected bar with a solid surface that follows the theme, 12 px from the top. Sliding hover blob; goo filter limited visually to the hover blob and the lime Get started droplet. Phones: logo left, round menu button right, no connecting line. All links, Platform menu, keyboard behaviour and the full-screen sheet unchanged.

## Responsive and quality
- Breakpoints checked: 320, 390, 768, 1024, 1440, 1920, 2560.
- Mobile first screen: headline, board, primary button. Sticky Check my resume bar appears after the hero on phones.
- 44 px targets, 16 px minimum text, no horizontal scroll, safe-area aware.
- AA contrast both themes, visible focus, real headings and landmarks.
- LCP target < 2.5 s throttled mobile, CLS 0, INP < 200 ms, landing JS increase < 60 KB gzip, media lazy-loaded.

## Generic tells — banned
Stacked same-looking card grids (< 40 % of sections), three or four identical feature cards, centred hero with glow/gradient, filler fake UI panels, invented stats/logos/testimonials, stock imagery, typing animations as decoration, hype copy, generic headlines.
