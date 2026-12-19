# Career Copilot — Whole-Product Design System Specification (v3 Total Rehaul)

## 1. Art Direction & Typography (Pentagram + Muji + Aesop)
- **Typefaces:** `Onest Variable` (`@fontsource-variable/onest`) for display and UI; `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` for metadata labels (`SAMPLE`, `STEP 2 OF 4`, `CTRL K`) and tabular numbers (`font-variant-numeric: tabular-nums`).
- **Type Scale (Desktop / Mobile):**
  - Display: `96–120px` / `48–56px` (tight tracking `-0.04em`, line-height `1.0`)
  - H1: `72px` / `40px` (`-0.035em`, `1.04`)
  - H2: `48px` / `32px` (`-0.03em`, `1.08`)
  - H3: `28px` / `22px` (`-0.02em`, `1.2`)
  - Body: `18px` / `16px` (`1.55`)
  - UI: `15px` / `15px` (`1.45`)
  - Caption / Mono: `14px` minimum everywhere (never `< 14px`).
- **Grid:** 12-column grid, `1280px` max width, `8px` spacing baseline, `>= 16px` minimum viewport inset on all headers and content containers.
- **Voice:** Quiet, plain, specific. Max 6 words in an H1, 16 words in a sub-line, 25 words per paragraph, 45 visible words per landing section (FAQ exempt), 70 visible words per landing viewport.
- **Muji Cut List (Strictly Forbidden):** Gradients, glassmorphism (`backdrop-filter`), blur, blobs, glow on resting cards, decorative icons, nested cards, uppercase eyebrow badges everywhere, shadows on resting cards, decorative left rails, overhanging curtain overlays.

## 2. Unified Theme Tokens (`frontend/src/styles/tokens.css`)
One token file shared by public marketing (`/`, `/teams`, auth) and the entire signed-in workspace. `<meta name="theme-color">` and `color-scheme` sync dynamically (`#000000` dark, `#ffffff` light).

| Role | Light (Neon on White) | Dark (Neon on True Black AMOLED) |
|---|---|---|
| Page & Large Canvas | `#FFFFFF` | `#000000` (exact `rgb(0,0,0)`) |
| Raised Surface / Card | `#FFFFFF` (`1px solid #E4E4E4`) | `#050505` (`1px solid #1F1F1F`) |
| Subtle Secondary Surface | `#F5F5F5` | `#0A0A0A` |
| Hairline Border | `#E4E4E4` | `#1F1F1F` |
| Primary Ink | `#0A0A0A` | `#EDEDED` (AAA on `#000000`) |
| Secondary / Muted Ink | `#5A5A5A` | `#9A9A9A` (AA on `#000000`) |
| Neon Primary Action / Highlight | `#C6FF1A` fill with `#0A0A0A` ink ONLY (never text/thin stroke on white) | `#C6FF1A` fill (`#0A0A0A` ink) or accent text/stroke |
| Confirmed / Positive | `#19E67A` fill (`#0A0A0A` ink) | `#19FF8C` |
| Gap / Not Found | Dashed `#0A0A0A` underline + `#B07CFF` chip (`#0A0A0A` ink) | `#B88CFF` |
| Focus / Links | `#0A0A0A` focus ring | `#3DE0FF` cyan focus & links |
| Active-Only Glow | None | `0 0 0 1px #C6FF1A, 0 0 14px rgba(198,255,26,0.25)` |

- **Budgets:** Neon covers `<= 12%` of any viewport; dark content screenshots `>= 60%` exact `#000000` pixels; one primary neon button per view.
- **Highlighter:** Inline `background-image` gradient with `box-decoration-break: clone`, animated via `background-size`, never an absolutely positioned layer.

## 3. Product Architecture (Linear + Notion + Airbnb + Duolingo + Stripe + Apple + Framer)
- **App Shell (`workspace-shell.tsx`):** Collapsible left sidebar (`Today`, `Resume`, `Interview`, `Jobs`, `Learn`, `Community` + `Settings` & account footer), slim top bar with page title, global expanding search pill (`Search or jump to... Ctrl K`), theme toggle, and avatar. Mobile: 4-tab bottom bar (`Today`, `Resume`, `Jobs`, `More`) + full-screen search sheet.
- **Global Search & Command Palette:** `Cmd/Ctrl+K` opens centered sheet (full-screen on mobile) with segments `Go to`, `Actions`, `Jobs`, `People`, recent items, arrow/Enter/Esc keyboard nav, and shortcut hints. Single-key chords: `g d` (Today), `g r` (Resume), `g i` (Interview), `g j` (Jobs), `g l` (Learn), `?` (Shortcut list) — suppressed inside inputs/textareas/contenteditable.
- **Dashboard (`Today`):** Greeting + collapsible blocks (`Next step`, `Readiness` 20/40/40 tabular ring & breakdown, `Your work` with compact table/cards view toggle, `Plan`). New users see a first-run checklist with a progress ring.
- **Onboarding (Duolingo):** Full-screen step-by-step flow using only existing profile fields (`full_name`, `headline`, `current_role`, `location`, `phone`, `bio`), top progress bar, personal greeting by first name, back & skip always visible, step completion feedback, and final "Your profile is saved." next-actions screen.
- **Try-Before-Signup (Landing):** Clicking "Check my resume" opens a lightweight in-page sample flow: pick role pill + up to 3 one-tap sample selectors → animated sample report → `"This was a sample. Create an account to check your own resume."` (zero data stored or sent).
- **Landing & Teams:** Inset floating header (`>=16px` horizontal margin, `12px` top), unnested Hero Proof Board with 2deg cursor tilt, Apple-style single-stage morphing Story (Resume → Interview → Learn → Apply), Evidence vs Verdict, Practice stage, Readiness & Profile, Manifesto, 4-item collapsed FAQ, Closing + Footer, and 5-portrait `/teams` grid.
