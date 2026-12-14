# Career Copilot design system

**Editorial Intelligence · approved landing identity · Phase 3, 95/100.** The brand is calm, direct, evidence-led and professional. The landing uses editorial headings and product examples to help candidates understand their fit and prepare their next move. Reuse these decisions as a reference when evaluating future interfaces. The approved scope is the signed-out landing page.

## Typography and color

- **Instrument Serif**, weight 400, gives hero, section and closing headings their editorial voice. The hero uses `clamp(49px, 5.7vw, 82px)` at `0.98` line height and `-0.035em` tracking, with `42px` below 360px. Section headings use `clamp(38px, 3.8vw, 58px)` at `1.04` and `-0.025em`. The closing headline uses `42px`, rising to `66px` at 1024px, at `1.02` and `-0.025em`.
- **Geist** carries body, controls and evidence. Body is `400 16px/1.65`. Hero body rises to `18px` at 768px. The action role is `600 14px/1.35`, with weight 500 on secondary actions. Eyebrows use `600 11px/1.4`, `0.1em` tracking and uppercase. Captions use `12px`.
- **Geist Mono** at `500 12px/1.4` distinguishes the timer and workflow indexes. The font request loads Geist weights 400/500/600/700, Geist Mono 400/500/600, and Instrument Serif normal and italic.
- **Light:** ivory `#f8f7f4` behind white `#ffffff` surfaces, dark ink `#18272d` and petrol blue `#183c50` for the primary action. **Dark:** obsidian `#101413`, base `#171c1b`, raised `#1c2323`, primary text `#f1f1ea` and pale blue `#d6e6e9` for the primary action.
- Use semantic status pairs for evidence. Success text/surface is `#206247`/`#e4f0e9` in light, `#a5d6bb`/`#233c30` in dark. Warning is `#85501b`/`#f5ebdd` and `#e0bd88`/`#3d3323`. Error text is `#a33f3f` and `#e8a4a4`. The landing CSS defines no separate error surface. Use visible labels alongside color and icons.

## Layout and surfaces

| Property | Approved values |
| --- | --- |
| Frame | `min(1200px, 100% - 2 * var(--lp-gutter))`, centered |
| Gutter | `16px` at ≤359px, `20px` default, `32px` at ≥768px, `48px` at ≥1024px |
| General section / column gap | `56px` / `32px` default, `72px` / `32px` tablet, `96px` / `64px` desktop. Desktop practice and profile use `84px` section spacing. |
| Radius | Controls `8px`, actions `10px`, internal panels `12px`, cards/disclosure `16px`, interview shell `18px`, sheet top/grid `20px`, closing card `24px`, badges `9999px` |
| Borders | Standard `1px` with `--lp-border`; dark/light overrides are in the token reference. Controls can use `--lp-border-strong`; comparison top edge is `2px` accent graphic. |
| Shadow | `--lp-shadow` for cards and dropdown, `--lp-shadow-demo` for the hero preview, `--lp-shadow-compact` for profile (dark compact shadow is `none`). |

Use the same mobile content order as the reading order. At 601px the interview interior changes from stack to split. At 1024px the hero splits 43/57, workflow 44/56, and navigation expands from a bottom sheet to the desktop layout. Keep the decorative grid static and confined to the hero preview surround. Its `32px` cells use `1px` lines mixed at `5%` primary color under a radial mask.

## Interaction and accessibility

Use the existing theme-aware `BrandMark` and line icons from `CopilotIcon`. Common action/check icons are 16px, preview rows 18px, and workflow steps 20px. Use focus, shape or labels to carry meaning that would otherwise depend on color. Keep primary actions visually dominant, give secondary text actions an underline on hover, and retain visible focus with a `2px` outline and `3px` offset (sheet rows use `-3px`).

Use `cubic-bezier(0.22, 1, 0.36, 1)` for the existing landing motion. Hover feedback runs at `160ms`; entry motion is `320ms` for hero copy, `420ms` with `60ms` delay for the demo, and `280ms` for section entry. The desktop disclosure enters/exits in `160/120ms`; the mobile sheet in `220/160ms`, with a `200ms` backdrop. Respect reduced motion, preserve user pause, keep the skip link first, and retain the 44px control and 48px sheet-row targets. Evaluate changes against WCAG 2.2 AA, including keyboard operation, visible focus, reflow, and contrast of at least 4.5:1 for normal text and 3:1 for large text and essential UI graphics. Phase 3 reports measured coverage.

Keep the title backdrop solid, product evidence visibly labeled, and any decorative treatment quiet. Avoid animated backgrounds, glow effects, glass panels, decorative layers that reduce legibility, fabricated proof, scoring that the product evidence cannot support, and motion that interrupts reading. The rejected offset document layer and grid trials are recorded in the visual refinement report.

[Exact token export](DESIGN_TOKENS.json) · [Landing stylesheet](../../frontend/src/features/marketing/landing.css) · [Phase 3 design system](../../audit-output/landing-page-phase-3/03_FINAL_DESIGN_SYSTEM.md) · [Visual evidence](../../audit-output/landing-page-phase-3/01_VISUAL_REFINEMENT_REPORT.md) · [Accessibility evidence](../../audit-output/landing-page-phase-3/10_ACCESSIBILITY_VERIFICATION.md)
