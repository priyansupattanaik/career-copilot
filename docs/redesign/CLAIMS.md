# Career Copilot — Verifiable Product Claims Registry

Every user-facing product claim on the landing page, `/teams`, onboarding, and app screens must trace to a real file and line in this repository. Untraceable claims are prohibited.

| ID | User-Facing Claim / Copy | Verified Source File & Line |
|---|---|---|
| C01 | Career Copilot maps job requirements to exact lines on your resume and flags what is not found. | `frontend/src/features/resume/components/resume-analysis-report.tsx` (evidence mapping & missing skills), `frontend/src/features/auth/demo-session.ts:351-356` |
| C02 | Readiness combines Profile (20%), Resume evidence (40%), and Interview practice (40%) as a preparation summary, not a hiring probability. | `frontend/src/features/dashboard/model/dashboard.model.ts` (readiness breakdown weights & summary), `frontend/src/features/auth/demo-session.ts:238` |
| C03 | Missing means not found in the resume, not failed; only add skills you can point to work you did. | `frontend/src/features/resume/components/resume-analysis-report.tsx`, `frontend/src/features/auth/demo-session.ts:355` |
| C04 | Practice interviews support answering on camera or by typing, with live captions, camera/device check, and evidence marks (no hiring verdict/score). | `frontend/src/features/interview/components/interview-preparation.tsx`, `frontend/src/features/interview/components/interview-session.tsx`, `frontend/src/features/marketing/components/interview-demo.tsx` |
| C05 | Learning paths turn missing skills into structured topics and steps to study. | `frontend/src/features/learning/components/learning-home.tsx`, `frontend/src/features/learning/components/learning-path.tsx` |
| C06 | Jobs explore & saved pipeline tracks roles across Saved, Applied, Interview, and Offer stages. | `frontend/src/features/jobs/components/jobs-home.tsx`, `frontend/src/features/jobs/model/jobs.model.ts` |
| C07 | Public profiles are private by default and only published to the Community directory when the user chooses to share. | `frontend/src/features/settings/components/privacy-settings.tsx`, `frontend/src/features/community/components/community-profiles.tsx` |
| C08 | All landing page previews use labelled "Sample" data and AI-generated interview candidates; try-before-signup choices are not stored or sent anywhere. | `frontend/src/features/marketing/components/landing-visuals.tsx`, `frontend/src/features/marketing/components/interview-demo.tsx` |
| C09 | Onboarding only requires your full name; headline, current role, location, phone, and bio are optional and editable anytime in Settings. | `frontend/src/features/onboarding/components/onboarding.tsx:24-40,132-134,223` |
| C10 | Team roster: Daji Adelkar, Ronak K., Pratik Bamhane, Faizan Khan (Mohammad Faizan Khan), Priyansu Pattanaik with LinkedIn profiles. | `frontend/src/components/ui/team-5.tsx:49-105` |
| C11 | Account creation and sign-in gate personal resume checks, saved jobs, mock interviews, and learning plans. | `frontend/src/App.tsx:406-500` |
| C12 | Keyboard shortcuts (`Ctrl/Cmd+K`, `g d`, `g r`, `g i`, `g j`, `g l`, `?`) navigate existing workspace routes without modifying backend behaviour. | `frontend/src/features/workspace/components/workspace-shell.tsx` |
