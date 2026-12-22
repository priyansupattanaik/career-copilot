# Career Copilot — Locked Design System (`.interface-design/system.md`)

> Single source of truth for UI implementation. Derived from `frontend/src/styles/tokens.css` and `docs/design-system/CAREER_COPILOT_DESIGN_SYSTEM.md`.
> **Product Principle:** 100% Free — never introduce paywalls, billing copy, or paid tiers.

## 1. Color Tokens

### Action / Accent (Canonical)
- **Primary Action Fill:** `#C6FF1A` (never use legacy lime hexes: `#c9f53b`, `#dcff79`, `#bded51`, `#b5df31`, `#bce52e`, `#d7f8a6`)
- **Primary Action Ink:** `#0A0A0A` (always dark ink on `#C6FF1A`; never use lime text on white backgrounds)

### Dark AMOLED Mode
- **Canvas:** `#000000`
- **Surface:** `#0A0A0A` / `#111111`
- **Elevated Surface:** `#161616`
- **Primary Ink:** `#F5F5F5`
- **Secondary / Muted Ink:** `#A3A3A3`
- **Divider / Border:** `rgba(255, 255, 255, 0.08)`

### Light Mode
- **Canvas:** `#FAFAFA` / `#FFFFFF`
- **Surface:** `#FFFFFF`
- **Primary Ink:** `#0A0A0A`
- **Secondary / Muted Ink:** `#52525B`
- **Divider / Border:** `rgba(10, 10, 10, 0.08)`

### Semantic Status
- **Success:** Emerald / green accessible contrast on both light and dark surfaces
- **Warning:** Amber
- **Error / Destructive:** Red / rose

## 2. Typography
- **Font Family:** `Onest Variable` (`@fontsource-variable/onest`)
- **Numeric Alignment:** Always apply `font-variant-numeric: tabular-nums` to scores, KPIs, counts, percentages, and timers.

## 3. Layout & Spacing
- **Spacing Grid:** `4px` base unit
- **Workspace Max-Width:** `1200px`
- **Radii:** `12px` (inputs/controls), `16px` (cards/panels), `20px` (hero/shells), `999px` (pills/avatars)
- **Concentric Formula:** `outer-radius = inner-radius + inset`

## 4. Motion & Accessibility
- **GPU-Only Properties:** Animate `transform` and `opacity` only; avoid animating layout properties (`width`, `height`, `top`, `left`).
- **Curves:**
  - Page arrival / enter: `cubic-bezier(0.16, 1, 0.3, 1)` (`280–320ms`)
  - Standard micro-interactions: `cubic-bezier(0.4, 0, 0.2, 1)` (`150–220ms`)
- **Reduced Motion:** Mandatory `@media (prefers-reduced-motion: reduce)` support — disable or instant-complete transitions when preferred.
- **No Permanent `will-change`:** Apply `will-change` only during active animations and clear on completion.
