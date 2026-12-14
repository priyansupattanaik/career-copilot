# Component style guidelines

These approvals cover the public landing page and the landing variant of shared navigation. Use the system as a reference for future application work. Dashboard, authentication and authenticated product surfaces have their own review scope.

| Pattern | Approved landing behavior |
| --- | --- |
| Primary button | `lp-button lp-primary`: `48px` minimum height, `22px` inline padding, `10px` radius, Geist `14px/1.35` semibold. Header uses `44px` height and `18px` padding. The color role changes on hover and press. Pointer hover moves the button up `1px` and its arrow `2px` horizontally. Reduced motion cancels this treatment. |
| Secondary action | Hero secondary uses accent text, weight 500 and `8px` inline padding; narrow hero aligns its start flush. Use a `4px`-offset underline on hover. Section actions are left-aligned text links with an arrow and `48px` minimum height. |
| Links | Navigation uses `14px` medium secondary text and a `5px`-offset hover underline. Footer links use `14px` with `44px` minimum height and a `4px`-offset hover underline. Closing sign-in is persistently underlined. |
| Cards | Raised surface, `1px` outline, `16px` radius and theme shadow. Sample padding is `20px` by default, `24px` from 768px, `28px` from 1024px. Interview uses its `18px` shell and separate shadow, and profile uses compact elevation. |
| Inputs | The approved landing has no input fields. An input system requires a separate application review. |
| Navigation | `72px` desktop, `60px` below desktop. Desktop uses center links and separate account cluster with a `16px` disclosure shell. Mobile uses the labeled button and bottom sheet below 1024px. Expanded Platform retains a visible state. |
| Status | Pair text with the appropriate icon or dot. The demo dot is `6px` with a `1px` outline and fills when playback is active. Resume success and warning use the approved semantic pairs with visible labels. |
| Badges | `lp-tag` uses `12px` Geist semibold, `1.4` line height, `4px 8px` padding, `9999px` pill radius and accent-on-accent-surface. Keep the disclosure text on examples. |
| Type roles | Editorial display for large headings; Geist for body, links, tags and content labels; Geist Mono for timer and workflow markers. See the exact sizes and weights in the token export. |
| Product previews | Use the existing portrait at `2:3` with `object-fit: contain`, alongside a reserved transcript. Preserve the labeled session history, resume evidence and sample profile with their own layout. |
| Focus | Use `2px solid var(--lp-focus)` with `3px` offset for focus-visible links, buttons and focus targets. The sheet uses `-3px` on rows to keep the ring inside the scrolling pane. |
| Overlays | Desktop disclosure uses a bordered surface and shadow. Mobile has a fixed backdrop, `20px` rounded top corners, `85dvh` cap with `85vh` fallback and safe-area padding. The sheet owns its scroll region. |
| Mobile targets | Menu, theme and playback icon controls use `44px` targets. Sheet rows and primary CTA use a `48px` minimum height. Maintain target spacing, backdrop hit testing and focus return. |

The ready-to-use patterns map to an existing CSS selector or component. Future fields, authenticated filters, dense tables and workbench patterns need their own interaction, error and accessibility verification before approval.

[Design tokens](DESIGN_TOKENS.json) · [Landing stylesheet](../../frontend/src/features/marketing/landing.css) · [Shared navigation](../../frontend/src/components/ui/navigation-5.tsx)
