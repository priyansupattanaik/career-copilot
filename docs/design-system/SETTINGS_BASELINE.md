# Settings — The Personal Workspace

**VISUAL DESIGN APPROVED AND FROZEN — PHASE 4**

Feature identity: *The Personal Workspace*. Parent identity: *Editorial Intelligence*.
Workspace identity: *The Career Workspace*. Navigation label: **Settings**.

Visual approval covers the rendered Profile, Account, Preferences, Privacy, and Profile
subsection composition verified in Settings Phase 4. It does not certify production
deletion, hosted Supabase Auth or Storage, or the open manual accessibility checks.

Phase 2 reported **84.5/100**. The Phase 3 scorecard lists category points that add to
**84.5** and prints **85.5** on the total row. That arithmetic difference is reconciled
in `audit-output/settings-phase-4/08_ISSUE_RECONCILIATION_AND_SCORECARD.md`. The Phase 3
report is left unchanged. Phase 4 scores **88.5/100** on the same rubric. The score is
not a security certification and not a production release.

## Routes

| Route | H1 | Rail | Purpose |
| --- | --- | --- | --- |
| `/settings` | redirects | — | Redirects to `/settings/profile`. |
| `/settings/profile` | Your profile | wide (1200px) | Professional record, résumé library, job preferences. |
| `/settings/account` | Your account | focus (880px) | Username, sign-in/session, account deletion. |
| `/settings/preferences` | Your preferences | focus (880px) | Career-preferences destination and notifications. |
| `/settings/privacy` | Your privacy | focus (880px) | Enforced publication, browser-managed permissions, stored-only preferences. |

## Section navigation

A compact pill index of four accessible `<a>` route links with `aria-current="page"`.
It is deliberately **not** an ARIA tablist: sections are routes, not panels. On mobile
it collapses to a single scrollable row (44px targets) so it does not consume the first
viewport. It stays visually distinct from the frozen workspace sidebar.

## Page headers

One `<h1>` per page through the shared `PageHeader`, with the eyebrow
“Personal workspace”. Headings are 36–40px desktop / 28–32px mobile in
**Instrument Serif**; all interface text in this feature is **Geist**.

## Profile identity strip

Avatar or neutral initials, display name, `@username`, professional metadata
(location · current role · years), an accurate publication badge, the eight-section
completion ring, and only supported actions. Publication is read from the enforced
privacy record plus username validity, so a private or unconfirmed owner never sees a
“View public profile” action; they get *Publication settings* instead.

Avatar presence is **not** a completion requirement. Dashboard readiness is untouched
(Profile 20 / Resume Analysis 40 / Mock Interview 40).

## Résumé library

Existing upload, rename, activation and candidate-reviewed autofill remain unchanged in
behaviour. The library is presented as a compact record list with active-resume
identification, file metadata, an explicit upload action, an empty state and loading
state. No résumé score is invented and no ATS analysis is triggered automatically.

## Professional editor

Five preserved sections (Résumé, About you, Experience & education, Skills, Job
preferences) with hash navigation, keyboard operation, and the existing dirty-action
bar. Forms keep authoritative baselines, explicit save, discard, validation and failure
banners. Dates that are unknown remain unknown.

Current role remains private owner information; the published current occupation still
derives from exactly one qualifying current experience under the Community contract, and
the target role stays labelled as aspirational.

## Account controls

Username (with availability), current session identity and sign-out, and account
deletion. No password, MFA or device-session panels exist because those features do not
exist. Deletion keeps the typed email + `DELETE MY ACCOUNT` phrase, gated submission,
pending state, error recovery and cancellation.

## Notification preferences

Four named categories plus Never / Daily / Weekly radio segments, one save action, and a
discard control. Copy states that choices are stored preferences and that email delivery
is not yet operating.

## Privacy classification (mandatory)

1. **Enforced — profile publication.** Public only when `profile_visibility = public`,
   `public_profile = true` and the username is valid; every other state is hidden.
   Limited is explicitly described as not publicly discoverable, with no connections
   system.
2. **Browser-managed — camera and microphone.** Saved preferences never grant device
   permission; the interview room asks separately on explicit activation.
3. **Stored, not enforced — résumé processing consent, job recommendation consent,
   analytics sharing, recording retention.** Presented with limitation wording because
   no runtime consumer enforces them today.

## Form and save behaviour

Explicit-save forms expose authoritative baseline → editable draft → dirty state →
validation → pending → saved confirmation → recoverable error → discard. Saved-record
forms render no editable controls after a failed load; only Retry. Notification and
privacy copies are separate records, so a partial save never rewrites the other record.

## Responsive composition

1200px workspace rail; 880px focused rail for Account, Preferences and Privacy; 16px
mobile gutters; 24px major spacing; 12–16px card radius; 8–10px control radius; no
nested scrolling; no fixed heights that clip content; save bars stay in flow with mobile
bottom-navigation clearance.

## Motion

120–160ms feedback transitions on controls and 160–220ms state changes, all suppressed
under `prefers-reduced-motion`. No continuous decoration and no artificial delays.

## Accessibility — manual limitations

Automated checks cover one H1, landmark structure, labels, focus visibility, contrast
(computed composites), 44px mobile targets and 16px mobile inputs. Keyboard traversal is
exercised in Chromium, Firefox and WebKit. Screen-reader speech, native zoom and physical
devices remain **manual checks** (`SET-REL-10`).

## Known limitations (do not read as passing verification)

- Privacy enforcement for analytics/camera/microphone/retention values remains
  presentation-only; nothing gates on them.
- Real Supabase Auth and Storage deletion remain production gates.
- Notification delivery is not implemented and is not claimed.
