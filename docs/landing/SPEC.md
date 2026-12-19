# Landing Design System — SPEC v2 ("Evidence, shown live")

**Scope:** Public landing page (`/`) and Teams page (`/teams`), landing-scoped tokens, and `frontend/index.html` font preload + theme-color boot script. Signed-in workspace, backend, auth, and API routes are untouched.

## 1. Concept & 5-Second Takeaway
The landing page is a live demonstration. Visitors learn by looking and touching: clicking a requirement traces a live connector to the resume line that backs it, scrubbing through the workspace stages reveals the match ring, report sheet, interview studio, roadmap, and pipeline, and every piece of sample data is explicitly labelled `Sample`.

**Core takeaway:** Career Copilot shows, line by line, which parts of your resume prove what a job asks for and what is missing, then helps you practise, learn the gaps, and track applications. **Evidence, not a verdict.**

## 2. Theme System — NEON / AMOLED (Scoped to `.landing-page`)
Tokens live strictly on `.landing-page` and `.teams-page` so the signed-in workspace tokens remain unchanged. System theme is respected by default, the header theme toggle persists user preference, and `color-scheme` + `<meta name="theme-color">` update to `#FFFFFF` (light) and `#000000` (dark).

### Light Mode — White + Neon
- **Canvas:** `#FFFFFF` (body, sections, footer)
- **Secondary fill (rare):** `#F5F5F5`
- **Hairlines:** `#E4E4E4`
- **Text:** Primary ink `#0A0A0A`, secondary `#5A5A5A`
- **Neon Lime `#C6FF1A`:** Used strictly as **fills** (primary CTA buttons, highlighter bands, active chips, active nodes) with `#0A0A0A` ink text on top (~16:1 contrast). Never used as a text colour or thin stroke directly on white.
- **Connectors on white:** `#0A0A0A` 2–3 px stroke with a `#C6FF1A` casing band behind/beside it so the neon reads clearly at AA/AAA contrast.
- **Confirmed evidence:** `#19E67A` fill with `#0A0A0A` ink text/icon.
- **Not found / Gap:** Dashed `#0A0A0A` underline + `#B07CFF` neon violet fill chip with `#0A0A0A` ink text.
- **Stage bands (Practice, Closing):** True black `#000000` with `#C6FF1A` accents and `#1F1F1F` / `#C6FF1A` hairlines, connected via scroll-scrubbed curtain transitions.
- **Glow:** None in light mode.

### Dark Mode — True Black AMOLED + Neon
- **Canvas & large surfaces:** Exactly `#000000` (`rgb(0, 0, 0)` on `body`, every `<section>`, and `<footer>`, >=60% pure `#000000` pixels per content viewport).
- **Raised cards:** `#050505` with `1px solid #1F1F1F` hairline borders. Never lighter grey fills, never navy, never white blocks.
- **Text:** `#EDEDED` primary (avoids OLED smearing, AAA contrast), `#9A9A9A` secondary.
- **Neon Lime `#C6FF1A`:** Actions, matched evidence, connectors, highlighter, active states (allowed as text & strokes on `#000000`, ~17:1 contrast).
- **Confirmed:** `#19FF8C` · **Not found:** `#B88CFF` (dashed) · **Links & focus rings:** `#3DE0FF`.
- **Stage bands:** `#000000` separated by `1px solid #C6FF1A` hairlines and curtain transitions.
- **Glow:** Active elements only in dark mode (`box-shadow: 0 0 0 1px #C6FF1A, 0 0 14px rgba(198, 255, 26, 0.25)` on primary CTA hover, active connector, active highlighter, active proof-rail node).
- **No `backdrop-filter`, no translucent grey overlays, no gradients, no blobs, no mesh backgrounds.**

### Both Modes — Neon Budget & Contrast
- Neon fills cover **<= 12%** of any viewport.
- One primary neon button per view.
- Every text/icon pair meets WCAG AA (AAA for body text in dark mode).
- Header connected bar: `#FFFFFF` + `#0A0A0A`/`#E4E4E4` hairline in light, `#000000` + `#1F1F1F` hairline in dark; neon only on `Get started` and the active hover blob.

## 3. Typography & Spacing Scale
- **Font:** `Onest Variable` (preloaded in `index.html`).
- **Display (Hero H1):** `72–84px` desktop / `40–48px` mobile.
- **H2:** `56–64px` desktop / `36px` mobile.
- **Manifesto:** `96–124px` desktop / `44px` mobile.
- **Lead:** `22px` desktop / `18px` mobile. **Body:** `18px` / `16px`. **Caption:** `14px` minimum (zero visible text below `14px`).
- **Spacing:** 8 px scale; section padding `128px` desktop / `80px` mobile; max content width `1200px`; 12-column grid with `24px` gap.
- **Radii:** `20px` cards, `12px` controls, `999px` pill for buttons and tabs only.
- **Highlighter:** `background-image: linear-gradient(...)` on inline text with `box-decoration-break: clone`, animated via `background-size`. Never an absolutely positioned overlay. One per section.

## 4. Text Diet (Enforced by `check-landing-layout.mjs`)
- H1 <= 6 words. Section headline <= 8 words. Sub-line <= 16 words.
- No paragraph > 25 words or > 2 lines on desktop.
- No section > 45 visible words total (FAQ exempt).
- Max 70 visible words in any single viewport (nav excluded).
- Bullet lists <= 3 items, <= 5 words each, with V10 stroke icons.
- FAQ: 4 questions, answers <= 30 words, collapsed by default.

## 5. Visual Inventory (V1–V12)
Every visual is code-drawn HTML/SVG with `>= 16px` text at 1440px (`>= 14px` on phones), accepts `progress` (`0–1`) and `playing`, renders a static final frame under `prefers-reduced-motion`, ships light (`#FFFFFF`) and dark (`#000000`) theme parity, and lives inside a `MediaFrame` with a dedicated non-overlapping `"Sample"` caption row:
- **V1** Proof board (hero): job post + inline requirement marks + resume lines + DOM-measured connector + counter.
- **V2** Match ring: counts to `64%`, caption `"Match, not a hiring prediction"`, 4-item streaming checklist.
- **V3** Report sheet: resume lines with lime marks, margin found/not-found chips, Docker gap with violet dashed underline.
- **V4** Interview scene: word-by-word question card, live SVG waveform, captions, Situation/Action/Result chips (no score).
- **V5** Roadmap: 4-node path (Docker basics → Write a Dockerfile → Build an image → Run a container).
- **V6** Pipeline: Saved, Applied, Interview, Offer columns with sliding job card & live counters.
- **V7** Readiness breakdown: 3 bars (Profile 20%, Resume 40%, Interview 40%) + ring total, caption `"A preparation summary"`.
- **V8** Profile card: sample public profile toggle that lifts into a directory row.
- **V9** Evidence vs verdict diagram: bare `"72% ?"` fading out as highlighted resume proof lines light up, caption `"A number or the proof?"`.
- **V10** Icon set: 16 consistent 2px round-cap SVG stroke icons (`document`, `line`, `search`, `mic`, `camera`, `wave`, `route`, `node`, `book`, `briefcase`, `bookmark`, `check`, `dash-missing`, `eye`, `spark`, `arrow`).
- **V11** Proof rail: continuous 2px vertical line linking sections on `>= 1440px`.
- **V12** Closing artwork: fan of three resume sheets with highlighter marks settling behind the closing headline.

## 6. Shared Components (`frontend/src/features/marketing/components/landing-kit.tsx`)
`Section`, `SectionHeader`, `Card`, `Chip`, `Button`, `Stage`, `MediaFrame`, `Reveal`, `KineticText`, `ProofLine`, `Counter`, `Connector`, plus `LandingIcon` (V10).

## 7. Budgets & Quality Gates
- Zero text/media overlaps, zero clipping, zero horizontal overflow across `320, 360, 390, 768, 1024, 1366, 1440, 1920, 2560`.
- Zero empty voids (`> 240px` desktop, `> 160px` mobile unless marked `data-space`).
- Total landing media `< 2.5 MB` (old screenshots deleted; interview clips lazy-loaded).
- Landing JS delta `< 60 KB` gzip; CLS `0`; axe-core zero critical/serious violations.
