# The Career Entryway

**Visual design — APPROVED AND FROZEN at the reported Phase 3 score of 95/100.** The approved system covers the seven routes below in both themes. The local verification and release status have their own closure records.

| Route | Current entry component |
| --- | --- |
| `/sign-in`, `/sign-up` | `AuthRoute` selects its form from the pathname. |
| `/forgot-password`, `/reset-password` | `PasswordScreen` uses its recovery or reset variant. |
| `/verify-email` | `VerifyEmailScreen` presents email instructions. |
| `/auth/callback`, `/auth/confirm` | `AuthRedirectRoute` settles the provider return or shows the safe exit. |

`Shell` owns the shared skip link, header, BrandMark, theme toggle, main rail, and form or status surface. `auth-screen.tsx` owns heading, field, action, feedback and status composition. Signup composes the shared phone field within its own form. Styling is scoped under `.auth-page` in `features/auth/auth.css` with theme overrides selected by the existing document theme. [Router](../../frontend/src/App.tsx) · [Authentication components](../../frontend/src/features/auth/components/auth-screen.tsx) · [Scoped stylesheet](../../frontend/src/features/auth/auth.css)

| Element | Approved source values |
| --- | --- |
| Typography | Geist interface copy at 15px/1.6, 14px on mobile. Instrument Serif heading at 52px/1.02, tracking −.025em, falling to 42px/1.04 on mobile and 38px below 360px. Status headings use 44px desktop and 36px below 640px. Mobile signup uses Times New Roman as the heading fallback. Labels use Geist 13px/1.4 at 600. |
| Header | Inner height 72px, 64px below 640px. Inner rail max 1200px, 30px brand mark, 44×44px circular theme control and 44px minimum brand target. |
| Card and rail | Max 480px or 560px for signup. Desktop card has a 1px border, 20px radius, 40px inset and a scoped shadow. Inset is 32px at 640–899px. Below 640px the card is a borderless, transparent rail with zero inset and no shadow. Page gutters are 32px, 20px below 640px and 16px below 360px. |
| Inputs and reveal | Controls use 16px type and a 48px minimum height, rising to 50px below 640px. Inputs use an 8px radius and 1px border. The password wrapper reserves a 46px sibling column with a 44×44px minimum reveal control and 6px radius. |
| Actions and rhythm | Full-width actions use the shared control height, 10px radius, 8px × 14px padding and Geist 14px/1.35 at 600. Default field and paired-row gaps are 18px, form gap 24px, label gap 8px. Mobile signup uses 14px field gaps, 20px form gap and 6px label gap. Fields form two columns from 780px. |
| Roles and states | Scoped warm ivory `#f8f7f4` and obsidian `#101413` are the light and dark backgrounds. Semantic text, surfaces, actions, border, focus and status pairs are in the [token reference](AUTHENTICATION_TOKENS.json). Inline validation uses error text and border, with feedback attached to its input. Status uses explicit copy and neutral, warning or error icon surfaces. |
| Focus and motion | Field focus uses a 2px outline with 2px offset. Reveal focus uses a −2px offset. Preserve labeled controls, keyboard access, visible focus, error associations and pending announcements. Card entry is 220ms with 6px vertical travel. Controls use 140ms border or 160ms action transitions and the spinner uses .75s linear rotation. Reduced motion removes the documented animation and transitions. |

The provider SDK loads on first provider-backed operation. The singleton retries after initialization failure and keeps session persistence, refresh, and URL session detection. Preserve existing token and transport contracts, auth error copy, password visibility, phone validation, approved redirects, and allowed return destination behavior. Verification success requires completed callback state alongside the verification query. Direct query entry cannot assert that success. [Provider singleton](../../frontend/src/features/auth/supabase.ts) · [Transport](../../frontend/src/features/auth/api/client.ts)

Real provider handshake, account creation, email delivery, password changes, authorization and session expiry remain unverified. Release readiness is conditional. [Phase 1](../../audit-output/authentication-phase-1/) · [Phase 2 design system](../../audit-output/authentication-phase-2/01_FINAL_AUTH_DESIGN_SYSTEM.md) · [Phase 3 design system](../../audit-output/authentication-phase-3/02_FINAL_AUTH_DESIGN_SYSTEM.md) · [Live checklist](../../audit-output/authentication-phase-3/19_MANUAL_LIVE_AUTH_CHECKLIST.md) · [Closure](../../audit-output/authentication-closure/00_CLOSURE_SUMMARY.md)
