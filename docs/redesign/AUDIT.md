# Pop Path screen audit

Baseline 0191928. Counts estimate activations from the named view to the immediate goal, excluding typing, scrolling and provider steps. State column is a review checklist, not a claim that each state was exercised. L loading, E empty, F failure, S success, D disabled, O offline or transport failure. Offline does not imply offline storage. See audit-output/pop-before/routes.jsonl for observed paths, headings, themes, console errors and image names. Protected routes use the development demo cookie. External resources are blocked during captures.

|Screen|Goal and clicks|Competition|States to inspect|
|---|---|---|---|
|/|Start signup 1|Preview playback, secondary example|L S F O|
|/teams|Identify contributors 0|Portraits versus bios|L S F O|
|/sign-in|Submit credentials 1|Provider and signup links|L E F S D O|
|/sign-up|Create account 1 submit|Password guidance, provider|L E F S D O|
|/verify-email|Check inbox 0, resend 1|Cooldown and address|L F S D O|
|/forgot-password|Read availability 0|Return link|S|
|/reset-password|Understand link state 0|Expired link instructions|L F S O|
|/auth/callback, /auth/confirm|Continue automatically 0|Redirect and invalid token|L F S O|
|/onboarding|Complete profile or skip 1|Visibility and unsaved changes|L E F S D O|
|/dashboard|Follow recommended action 1|Readiness breakdown and metrics|L E F S D O|
|/resume-analysis|Open run or library 1|Tabs and upload|L E F S D O|
|/resume-analysis/new|Add document and review 2+|Job description and extraction|L E F S D O|
|/resume-analysis/review|Inspect handoff 0|Missing draft|L E F S O|
|/resume-analysis/report/:reportId|Read gaps 0, inspect evidence 1|Score and legacy evidence|L E F S O|
|/resume-studio|Follow redirect 0|Guard|L S F|
|/mock-interview|Start setup 1|Past reports|L E F S D O|
|/mock-interview/setup|Choose inputs and continue 2+|Source choices|L E F S D O|
|/mock-interview/preparation|Prepare device 1+|Permissions and typed alternative|L E F S D O|
|/mock-interview/session/:sessionId|Submit answer 1+|Playback and recording controls|L E F S D O|
|/mock-interview/report/:sessionId|Read feedback 0|Per-question detail|L E F S O|
|/jobs|Inspect listing 1|Filters and recommendations|L E F S D O|
|/jobs/:jobId and detail modal|Save job 1|External application link|L E F S D O|
|/jobs/saved|Switch stage 1|Counts and filters|L E F S D O|
|/learning|Preview goal 2+|Continue and delete actions|L E F S D O|
|/learning/:pathId|Select step 1|Roadmap and progress|L E F S D O|
|/learning/topic/:topicId|Open resource 1|Player and completion|L E F S D O|
|/community|Find profile 1+|Filter chips and pagination|L E F S D O|
|/u/:username, /:username|Read public profile 0|Legacy redirect and unavailable state|L E F S O|
|/settings|Follow redirect 0|Guard|L S F|
|/settings/profile|Save edits 1|Avatar and autofill dialogs|L E F S D O|
|/settings/account|Check identity 0|Deletion confirmation 2+|L F S D O|
|/settings/preferences|Change preference 1+|Save feedback|L F S D O|
|/settings/privacy|Review visibility 0, change 1+|Public disclosure|L F S D O|
|Shell|Navigate 1 or More then destination 2|Account menu, breadcrumbs, toasts|L F S D O|
|404 and error boundary|Return or retry 1|Diagnostic copy|F O S|

Pinterest search pages were inaccessible. No local refs directory was present. Design direction from supplied brief.
