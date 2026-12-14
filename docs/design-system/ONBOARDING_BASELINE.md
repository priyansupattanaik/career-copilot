# Onboarding baseline

**Identity:** The Career Origin  
**Visual status:** **VISUAL DESIGN APPROVED AND FROZEN — PHASE 3.** Production readiness stays separate.  
**Parent system:** Editorial Intelligence.  
**Route:** `/onboarding`, outside the workspace shell.

Onboarding is one optional profile-setup screen. It is not a wizard, not an account-activation gate, and not a completion score.

## Fields

Required: full name. Optional: professional headline, phone, location, current role, bio. Current role is not target role. Avatar, résumé, skills, and education are not on this screen.

Save sends only changed, non-empty supported fields. Blank optional inputs do not clear stored values. Explicit clearing stays in Settings. There is no `onboarding_step` or `onboarding_completed` field.

Skip leaves for `/dashboard` without writing. A successful save of real changes goes to `/resume-analysis?tab=upload` and clears the workspace bootstrap cache.

Unsaved text is discarded on refresh or exit. It is not stored in the browser.

## Privacy copy

The screen says that this form does not change who can see the profile. It does not claim that an existing profile is private. Publication remains a valid username, an authoritative privacy record, `public_profile=true`, and `profile_visibility=public`.

## Typography and color

Feature stylesheet: `frontend/src/features/onboarding/onboarding.css`. `globals.css` is unchanged.

Display heading uses Instrument Serif. Labels, inputs, notes, and actions use Geist. Light and dark colors are the tokens in `ONBOARDING_TOKENS.json`.

At 1440×900 the measured Save and Skip controls sit inside the viewport (about 751px down in a 900px window) with 16px inputs and 44px targets. Narrower windows may scroll.

## Entry

`/onboarding` is available to a signed-in candidate directly or through a safe `next` value. Sign-in does not send every existing account here.
