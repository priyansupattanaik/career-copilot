# Teams baseline

**Identity:** The People Behind Career Copilot  
**Visual status:** **VISUAL DESIGN APPROVED AND FROZEN — PHASE 2.** Production readiness stays separate.  
**Parent system:** Editorial Intelligence.  
**Route:** `/teams`, outside the workspace shell. The human-facing label is Team. The reserved username remains `teams`.

`/teams` is the public roster of the people behind Career Copilot. It is not an employer directory, a recruiter workspace, or a contact channel.

## Content

One H1: “Meet the team.” Supporting line: “The people behind Career Copilot.”

Members, in order, with their original portraits and LinkedIn destinations:

1. Daji Adelkar
2. Ronak K.
3. Pratik Bamhane
4. Mohammad Faizan Khan
5. Priyansu Pattanaik

Names sit on a solid surface under each portrait. No roles, biographies, statistics, or testimonials are shown. Portraits stay grayscale until hover or keyboard focus inside the card. Information is visible without hover.

## Composition

Feature stylesheet: `frontend/src/features/marketing/teams.css`. `globals.css` and the Landing page are unchanged.

Desktop, from 1100px: five equal cards, 18px gaps, 12px radius, 4:5 portraits. From 720px to 1099px: three cards, then two centered cards. Below 720px: two columns. Below 400px: one column, so 320px and 360px do not squeeze names or the 44px LinkedIn control.

The fixed beams field is not used on this page. Light canvas `#f6f4ef`. Dark canvas `#121614`.

Display type is Instrument Serif. Interface type is Geist. Measured heading: 66.24px at 1440px wide, 38px at 390px wide. Measured member name: 18.72px. Supporting text: 16px.

LinkedIn controls and the Teams menu button are at least 44×44px. The menu size is scoped to Teams. Landing keeps its own header control.

## Privacy

The page is public and read-only. It does not read candidate profiles, résumés, interviews, or preferences. No Teams API was added.

## Verification reference

Phase 2 evidence: `audit-output/teams-phase-2/00_FINAL_SUMMARY.md`. Weighted score 98/100. Manual screen-reader, native zoom, forced-colour, and physical-device checks remain open.
