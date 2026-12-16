# Route checks

Chromium demo and signed-out route visits. Six widths per theme, 12 captures per route. A redirect or unavailable state is recorded as observed. These visits do not establish full workflow coverage. See the interactive index at audit-output/pop-gallery.html.

|Route|Observed destination|Heading at 390 px|Captures|Console errors by capture|
|---|---|---|---:|---:|
|/|/|Know your fit. Show up ready. (accessible name)|12|0|
|/teams|/teams|Meet the team.|12|0|
|/sign-in|/sign-in|Welcome back.|12|0|
|/sign-up|/sign-up|Create your account.|12|0|
|/forgot-password|/forgot-password|Password recovery|12|0|
|/reset-password|/reset-password|Update your password.|12|0|
|/verify-email|/verify-email|Check your inbox.|12|0|
|/auth/callback|/auth/callback|We couldn't complete your sign-in.|12|0|
|/auth/confirm|/auth/confirm|We couldn't verify your email.|12|0|
|/onboarding|/onboarding|Build your professional profile.|12|0|
|/dashboard|/dashboard|Good morning, Demo.|12|0|
|/jobs|/jobs|Explore jobs|12|0|
|/jobs/saved|/jobs/saved|Saved jobs|12|0|
|/jobs/:jobId|/jobs/demo-job-1|Software Engineer|12|0|
|/community|/community|Careers grow better together.|12|0|
|/learning|/learning|Build your next skill.|12|0|
|/learning/:pathId|/learning/demo-path-1|Study plan · Demo|12|0|
|/learning/topic/:topicId|/learning|Build your next skill.|12|0|
|/mock-interview|/mock-interview|Practice interview|12|0|
|/mock-interview/preparation|/mock-interview/preparation|Prepare from your resume|12|0|
|/mock-interview/report/:sessionId|/mock-interview/report/demo-interview-1|Software Engineer practice report|12|0|
|/mock-interview/session/:sessionId|/mock-interview/session/demo-interview-1|Saved practice session|12|0|
|/mock-interview/setup|/mock-interview/setup|Set up practice|12|0|
|/resume-analysis|/resume-analysis|Resume analysis|12|0|
|/resume-analysis/new|/resume-analysis/new|Resume and JD analysis|12|0|
|/resume-analysis/report/:reportId|/resume-analysis/report/demo-ats-1|Analysis report|12|0|
|/resume-studio|/resume-analysis|Resume analysis|12|0|
|/resume-analysis/review|/resume-analysis|Resume analysis|12|0|
|/settings|/settings/profile|Your profile|12|0|
|/settings/profile|/settings/profile|Your profile|12|0|
|/settings/account|/settings/account|Your account|12|0|
|/settings/preferences|/settings/preferences|Your preferences|12|0|
|/settings/privacy|/settings/privacy|Your privacy|12|0|
|/u/:username|/ada-lovelace|Page not found|12|0|
|/:username|/ada-lovelace|Page not found|12|0|
|*|/missing/page|Page not found|12|0|

## Additional public profile checks

The demo usernames contain hyphens. The router rejects them before the profile request. Two additional sets of 12 captures used a synthetic test-only response for /sample_candidate and the legacy /u/sample_candidate redirect. All 24 showed the fixture heading and recorded zero console errors, theme mismatches, horizontal overflow, clipping flags or text contrast flags. Choose the last two entries in the gallery to inspect these cases.
