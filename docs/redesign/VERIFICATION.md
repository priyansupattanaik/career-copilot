# Pop Path verification

**PARTIAL PASS** · Local branch `redesign/pop-path` based on `0191928`. No push, deployment, backend change, schema change or live account mutation.

[Screen audit](AUDIT.md) · [Route checklist](ROUTES.md) · [Local before/after gallery](../../audit-output/pop-gallery.html) · [Per-capture measurements](../../audit-output/pop-matrix.json)

The gallery and raw logs are local evidence in the ignored audit-output directory. They will not travel with a checkout. The audit's click counts and state lists are design estimates and review targets. A capture does not establish the interaction works.

## Reproduction

Run from `frontend/` in PowerShell. The baseline came from the original working tree and an isolated archive of 0191928 for the corrected-port Playwright rerun. The installed packages are the existing npm stack plus the two self-hosted variable fonts.

```powershell
npm install @fontsource-variable/figtree @fontsource-variable/bricolage-grotesque --no-audit --no-fund --ignore-scripts
npm run typecheck
npm run typecheck:test
npm run lint
npm run test
npm run build
$env:FRONTEND_PORT='3160'
$env:42 passed, 0 failed, 12 skippedWRIGHT_BASE_URL='http://127.0.0.1:3160'
$env:E2E_SUPABASE_FIXTURE='1'
npx playwright test e2e/pop-path.spec.ts --timeout=15000
npx playwright test
```

For landing validation, a temporary Vite server ran on 127.0.0.1 port 3180. For route capture, the script starts its own Vite server on port 3176. Each capture name must be unused. The baseline script was run before product changes and before the measurement extensions.

```powershell
npm run validate:landing -- http://127.0.0.1:3180
node scripts/pop-capture.mjs before
node scripts/pop-capture.mjs after-release
node scripts/pop-capture.mjs after-public-fixed '33,34'
node scripts/pop-capture.mjs after-unavailable '33,34'
```

Only the existing liveness function was mounted during final verification, using this command in `backend/`. It avoids database, storage and AI routes. The signed-in captures use the existing development cookie. The Playwright auth configuration uses the repository's synthetic provider fixture. Tests intercept network calls where required.

```powershell
.\.venv\Scripts\python.exe -c "import uvicorn; from fastapi import FastAPI; from app.api.routers.health import health_live; api=FastAPI(); api.add_api_route('/api/v1/health/live',health_live,methods=['GET']); uvicorn.run(api,host='127.0.0.1',port=8000,log_level='warning')"
```

## Checks

|Check|Baseline|Redesign|
|---|---|---|
|Application and test TypeScript|Both passed|Both passed|
|ESLint|0 errors, 41 warnings after retry|0 errors, 41 warnings|
|Vitest|189 passed in 25 files|189 passed in 25 files|
|Vite build|Passed, 132.58 kB gzip entry|Passed, 135.91 kB gzip entry|
|Initial HTML JS including modulepreloads|213,585 bytes|218,352 bytes (+2.23%)|
|Landing validator|30 passed, 3 failed|33 passed, 0 failed|
|Playwright Chromium|37 passed, 2 failed, 12 skipped on matching ports|PLAY|
|Screenshots|216|432 standard and 24 supplemental|

Initial JS uses the sum of individually gzip-compressed JS entry and modulepreload files from each generated dist/index.html, compression level 9. The baseline HTML was rebuilt from the original archive with `node node_modules/vite/bin/vite.js build`. The entry-only Vite figure is listed separately. No network transfer benchmark was performed.

## Failures and corrections

- Baseline lint raced with Playwright clearing test-results and returned ENOENT. An independent lint run passed. Sandbox loopback access also failed. The first accessible browser run used FRONTEND_PORT=3134 without a matching fixture URL and returned 30 passed, 9 failed and 12 skipped. With FRONTEND_PORT=3142 and PLAYWRIGHT_BASE_URL=http://127.0.0.1:3142, the remaining original failures involved the pending Google button and sign-in throttling. Final runs used E2E_SUPABASE_FIXTURE=1. This is a configuration difference, not evidence of a production auth fix.
- Baseline landing failed the network, console and dark 390 menu checks with no live health endpoint. Final checks used the isolated probe described above.
- Settings initially failed seven static CSS tests after the old OLED palette and mandatory !important declarations were retired. Updated the expected design tokens, fonts, spacing and selectors. Behavioral assertions remain in the browser suite.
- The shell initially pulled in the dashboard component through its decision-model import. A deliberately aborted dashboard import then bypassed the route error boundary. Lazy exports restored the shell and focused main region under that failure.
- Contrast checks identified issues in Resume, Interview, Community and Learning. The initial external YouTube request also failed in the isolated capture browser. Learning now loads the player on request and keeps an external fallback link on error. No test submitted a deletion.
- Per-group checks used `npm run typecheck`, `npm run lint` (later groups used `npm run lint -- --cache --cache-location ../audit-output/pop-eslintcache`) and `npm run test`, plus selected route screenshots. The final lint run was uncached. Logs use the prefix `audit-output/pop-`. Some visual fixes were checked in the next group or the combined suite.

## Limits

- 456 captures recorded zero document overflow, clipping flags, theme mismatches, text contrast flags or console errors. The maximum accumulated layout-shift value was 0.075974 on the dark interview report. This figure sums shifts without recent input across one navigation and its resizes. It is not field CLS. The source of the shifts was not isolated.
- Captures are viewport images after route load and resize. The horizontal check compares document width with viewport width. The clipping check detects certain hidden horizontal overflows. It cannot rule out occlusion, inaccessible vertical content or every truncated label. The contrast check compares directly rendered text on opaque RGB backgrounds at 4.5 or 3 for large type. It excludes images, translucent backgrounds and disabled controls. It does not certify WCAG AA.
- The two demo public usernames contain hyphens that the production username guard rejects. The default route captures show the unavailable case. Supplemental test-only public profiles use a valid synthetic handle. The saved interview session and topic redirects do not exercise every active state.
- Automated checks cover selected keyboard workflows, focus trapping and return, typed practice and report, input validation, simulated resume review and confirmation, job save, opening a learning path, demo privacy save and a synthetic public profile. No uninterrupted real signup-to-publication journey, email delivery, live provider, physical microphone, camera, actual YouTube playback, production persistence, real publication, screen-reader speech or every keyboard flow was verified. The 12 skipped browser tests include opt-in persistence, cross-engine, visual recording and performance scenarios.
- This is an incremental redesign. Some feature layouts and old global styling remain. No exhaustive dead-code proof, single-primary-action audit, full motion audit or every-state parity guarantee. Search covers workspace destinations and selected actions, not all dynamic records and actions. The next-step link is omitted in live practice and at its destination. Signup and onboarding use labeled groups in one form. The waveform is on the optional device check. The readiness counter is on Dashboard. The brief's broader score-ring, burst and complete screen-state requirements remain partial.

## Evidence scope

The full Chromium run is logged in `audit-output/pop-complete-e2e.log`. The landing result is in `audit-output/pop-release-landing.log`. That check predates the final Learning player and profile-specific CSS fixes. The full browser suite ran before the last public-profile color adjustment. After that adjustment the 24 populated and 24 unavailable/redirect profile captures, application typecheck, cached lint, unit suite and production build passed. One concurrent screenshot command encountered an occupied port 3176 and was repeated after the previous capture exited. Development screenshots reuse the same page at different sizes. Metrics include the pre-resize load at 390 px.

The gallery was opened in Chromium. All 38 options populated, and images decoded for the landing page, dashboard and supplemental profile. The standard captures, supplemental captures, checklist, gallery and verification notes are packaged in `audit-output/pop-path-review.zip`.
