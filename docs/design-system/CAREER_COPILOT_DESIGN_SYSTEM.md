# Career Copilot design system

**NEON / AMOLED · unified brand and workspace identity.** The brand is calm, direct, evidence-led, and high-contrast. Both public marketing surfaces and the signed-in workspace share one typographic voice, one NEON action system, a pure `#FFFFFF` light canvas, and a true-black `#000000` AMOLED dark canvas.

## Typography

- **Primary typeface:** `Onest Variable`, `system-ui`, `-apple-system`, `sans-serif` for both display headings (`--title-face`, `--wb-display`) and body/UI controls (`--body-face`, `--wb-interface`).
- **Monospace:** `ui-monospace`, `SFMono-Regular`, `Menlo`, `Monaco`, `Consolas`, `monospace` (`--wb-mono`) for timers, workflow indexes, and tabular readouts.
- **Hierarchy:** Tight display tracking (`-0.025em` to `-0.035em`), high legibility (`14px`–`16px` body floor on marketing surfaces; `15px`–`16px` readable copy across auth, onboarding, legal, and profile pages).

## Color tokens

Defined in `frontend/src/styles/tokens.css` and mirrored across `.landing-page` (`--lr-*`).

### Surfaces & neutral scale

| Token | Light (`[data-theme="light"]`) | Dark AMOLED (`[data-theme="dark"]`) | Role |
| --- | --- | --- | --- |
| `--wb-canvas` / `--mkt-canvas` | `#FFFFFF` | `#000000` | Page background canvas |
| `--wb-panel` / `--mkt-card` | `#FFFFFF` | `#050505` | Raised cards, panels, modals |
| `--wb-secondary` / `--mkt-recess` | `#F5F5F5` | `#0A0A0A` (mkt `#000000`) | Secondary / recessed surfaces |
| `--wb-divider` / `--mkt-line` | `#E4E4E4` | `#1F1F1F` | Hairline borders and dividers |
| `--wb-text` / `--mkt-ink` | `#0A0A0A` | `#EDEDED` | Primary text |
| `--wb-text-secondary` / `--wb-text-muted` | `#4B5563` (mkt `#5A5A5A`) | `#A3A3A3` (mkt `#9A9A9A`) | Secondary / muted text |
| `--wb-control` | `#5A5A5A` | `#9A9A9A` | Form control borders |

### Brand & semantic accents

| Role | Token | Value | Notes |
| --- | --- | --- | --- |
| Primary action | `--wb-action` / `--neon` | `#C6FF1A` | Paired with `--wb-action-text: #0A0A0A` |
| Action hover | `--wb-action-hover` | `#D4FF4D` | Hover state for primary CTAs |
| Action active | `--wb-action-active` | `#B2E614` | Pressed state for primary CTAs |
| Confirmed / success | `--wb-confirmed` | `#19FF8C` (dark) / `#19E67A` (light) | Success text: `#047857` light, `#19FF8C` dark |
| Gap / learning cue | `--wb-gap` | `#B88CFF` (dark) / `#B07CFF` (light) | Skill gaps and next-step callouts |
| Focus / active ring | `--wb-focus` | `#3DE0FF` (dark) / `#0A0A0A` (light) | Keyboard focus-visible indicator |
| Warning | `--wb-warning` | `#92400E` (light) / `#FBBF24` (dark) | Light surface `#FFFBEB`, dark `#050505` |
| Error | `--wb-error` | `#B91C1C` (light) / `#F87171` (dark) | Light surface `#FEF2F2`, dark `#050505` |

Dark mode uses `--wb-shadow: none` with crisp `1px solid #1F1F1F` structural borders and optional neon active glow (`0 0 0 1px #C6FF1A, 0 0 14px rgba(198, 255, 26, 0.25)`).

## Layout & radius scale

| Property | Unified value |
| --- | --- |
| Marketing & workspace max-width | `1200px` (`min(1200px, 100% - 2 * gutter)`) |
| Controls & buttons (`--radius-control`) | `12px` |
| Cards (`--radius-card`) | `16px` |
| Panels & modals (`--radius-panel`) | `20px` |
| Pills, tabs & badges | `999px` |

## Motion & accessibility

- Easing: `--ease-out: cubic-bezier(0.16, 1, 0.3, 1)` and `--ease-in-out: cubic-bezier(0.65, 0, 0.35, 1)`.
- Durations: `--dur-fast: 150ms`, `--dur-base: 300ms`, `--dur-slow: 600ms`, `--dur-cinematic: 900ms`.
- Respect `prefers-reduced-motion: reduce` on every surface (auth, onboarding, public profile, marketing, workspace).
- Maintain WCAG 2.2 AA contrast (`≥ 4.5:1` for normal text, `≥ 3:1` for large text and UI graphics), visible focus outlines (`2px`–`3px`), `44px` minimum interactive target heights, and crisp dark-mode surfaces without legibility-reducing frosted blur.

## Surface alignment

- **Marketing & Legal** (`/`, `/teams`, `/privacy`, `/terms`): `MarketingLayout` with `.lr-frame` (`1200px`), `--mkt-*` / `--lr-*` tokens, and NEON highlights.
- **Auth** (`/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password`): True-black AMOLED `#000000` canvas, `#050505` panel, `#1F1F1F` borders, `--wb-action` CTA.
- **Onboarding** (`/onboarding`): `--wb-action` primary button, `20px` panel radius, `12px` control radius.
- **Public Profile** (`/:username`): Theme-aware editorial hero (`#0A0A0A` in light mode, `#050505` with `1px solid #1F1F1F` border in dark mode), `#FFFFFF`/`#EDEDED` ink, `#A3A3A3` muted, `#C6FF1A` accent, `16px` cards, `12px` buttons.

[Source tokens](../../frontend/src/styles/tokens.css) · [Auth stylesheet](../../frontend/src/features/auth/auth.css) · [Onboarding stylesheet](../../frontend/src/features/onboarding/onboarding.css) · [Public profile stylesheet](../../frontend/src/features/profile/public-profile.css) · [Marketing stylesheet](../../frontend/src/features/marketing/landing-rehaul.css)
