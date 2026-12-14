# Public profile baseline

**Identity:** The Professional Identity  
**Visual status:** **VISUAL DESIGN APPROVED AND FROZEN — PHASE 2.** Production readiness stays separate.  
**Parent system:** Editorial Intelligence.  
**Routes:** `/:username`, with `/u/:username` kept as a legacy redirect. Reserved application routes stay reserved.

The page is a candidate-controlled public portfolio. It is not a dashboard, a recruiter workspace, or a private preview.

## Composition

Feature stylesheet: `frontend/src/features/profile/public-profile.css`. `globals.css` is unchanged. The compact theme control is resized only under `.pp-page`.

The reading rail is `min(1120px, 100%)`. Desktop, from 1024px, uses two columns. The primary column holds biography, experience, projects, education, and certifications. The secondary column holds skills and languages and sits on the left. Identity, occupation, target role, location, years, and professional links stay in the header. Below 1024px the page is one column in document order.

Empty sections are omitted. Sections use dividers. There is no card stack, gradient, skill bar, profile score, verification badge, or duplicate promotional action. Avatars stay optional. Missing, broken, and unsafe image URLs fall back to initials.

## Type and color

The candidate name and section headings use Instrument Serif. Biography, metadata, labels, links, and controls use Geist. Measured bands in the stylesheet: name 34px by default, 48px from 768px, 52px from 1280px. Section headings are 26px. Record titles are 17px. Body text is 16px. Metadata is 14px.

Light canvas `#F8F7F4`, surface `#FFFFFF`, text `#18272D`, secondary text `#52616B`, border `#DFE3E2`, primary `#183C50`, accent `#28566B`. Dark canvas `#101413`, surface `#1C2323`, text `#F1F1EA`, secondary text `#A7B1AD`, border `#333D3C`, primary `#D6E6E9`, primary foreground `#142A35`, accent `#A5CDDA`.

Share, theme, and navigation controls on this page are at least 44×44px.

## Publication

A profile is public only when the username is valid, a privacy row exists, `public_profile` is true, and `profile_visibility` is `public`. Current occupation comes from exactly one current experience. The target role stays aspirational. The owner headline is not published. One project destination is stored on `candidate_projects.url`.

## Verification reference

Phase 2 evidence: `audit-output/public-profile-phase-2/00_FINAL_SUMMARY.md`. Weighted score 94/100. `PUB-INT-01` and `PUB-NAV-01` stay open. Manual screen-reader, native zoom, forced-colour, and physical-device checks were not run.
