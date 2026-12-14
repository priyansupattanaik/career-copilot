# Dashboard baseline

Career Command Centre. **Visual design approved and frozen** at provisional 94/100 based on the Dashboard Phase 3 simulated authenticated UI. Functional verification passed within that scope. Live authenticated integration is not verified. Product-wide release readiness remains conditional.

## Architecture

The shell boots the workspace once. The Dashboard reads that bootstrap and builds a view in `frontend/src/features/dashboard/model/dashboard-logic.ts`. Presentation lives in `dashboard.tsx` and `dashboard.css`. There is no second metric request and no chart.

## Composition

The content rail stays the shell's 1200px rail. At dashboard content widths of at least 760px, the next action, preparation rows, and any real activity stack in the primary column. Career readiness is the second column. Gaps are 24px between columns and about 22px between the action and preparation. Cards keep their natural height.

Below 760px the order is greeting, profile completion, next action, readiness, preparation, activity. Each section exists once. Keyboard order follows that source order.

At 1440×900, the experienced fixture used approximately 58% and 42% tracks. The next action measured 645×238px, readiness 467×373px, and preparation 645×231px. The mobile fixture at 390px had a measured document height of 1366 CSS px. This is a layout measurement. Full-page PNG dimensions describe the capture.

## Typography

The greeting and the action heading use Instrument Serif at 400. Interface copy uses Geist. Numbers use Geist Mono with tabular figures. The global workspace heading rule is unchanged. Dashboard selectors override it only inside `.dash-root`.

## Tokens

Workspace semantic tokens only: `--ink`, `--ink-2`, `--ink-3`, `--surface-1`, `--surface-2`, `--hairline`, `--hairline-strong`, `--accent`. Geometry is in `DASHBOARD_TOKENS.json`.

## Readiness

Profile contributes at most 20 points: round(clamp(completion) × 0.2). Resume contributes at most 40: round(clamp(ats) / 100 × 40), or 15 activity-credit points when a confirmed resume has no match score. Interview contributes at most 40 the same way, or 15 when a completed session has no score. The total is clamped to 0–100.

Tiers: High from 85, On track from 70, In progress from 45, otherwise Just started.

Experienced fixture: 20 + 35 + 36 = 91. Development demo: 68. Profile 100 and ATS 10: 24. A measured score replaces activity credit and can lower the total. The total is not a hiring probability. Genuine zero stays zero. Invalid or missing inputs stay unavailable.

## Next action

1. Invalid assessment data: neutral recovery.
2. No confirmed resume and no usable match: upload.
3. Confirmed resume without a match: compare.
4. Usable ATS below 75: review the match.
5. ATS at least 75 and no interview score: start interview.
6. ATS at least 75 and interview below 75: practice.
7. Both at least 75: optional practice.

Secondary actions use the real destinations. Historical analysis does not mark the current resume confirmed.

## Metrics

Resume match, interview practice, and saved jobs are one link each. Saved jobs are a nonnegative integer or Not available and contribute no readiness points. The saved count excludes applied jobs. Profile completion has a separate display and contributes up to 20 readiness points.

## Activity

A row needs an id, a summary, and a parseable timestamp. At most five. If none are valid, the section is omitted. Rows are not links. The caption says the rows came from the records already loaded.

## States

Loading is a skeleton with `aria-busy` and no fake scores. A cold failure has one heading and Try again, and does not recommend an upload. A failed refresh keeps the last data and shows a stale notice. Retry calls the existing refresh.

## Accessibility

One h1. The score is a meter with value text. Metric rows and the profile link are at least 44px. The readiness explanation is a disclosure. Contrast on the fresh light fixture met the measured body and large-text checks in the Phase 3 report. Screen reader output was not verified.

## Tests

Dashboard logic unit tests, the dashboard craft Playwright spec, and the Phase 3 audit notes under `audit-output/dashboard-phase-3/`.

## Limits

Native browser-menu zoom was not operated. Hardware Safari was not used. Real accounts were not used.
