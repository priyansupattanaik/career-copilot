# Resume Analysis baseline

Evidence Studio. **Visual design approved and frozen** at the Resume Analysis closure. The reported design-and-workflow score is **91/100** and is not re-scored. That score is not production release approval.

The design is frozen. Later work does not restyle this surface to gain subjective points. Technical
requirements live in the release-gate register, not in this document:
`audit-output/resume-analysis-closure/03_PRODUCTION_RELEASE_GATE_REGISTER.md` (RA-REL-01 … RA-REL-15),
with the owner privacy decision in `05_PRIVACY_DECISION_REQUIRED.md`.

Status at closure: confirmed-source pipeline **local release candidate**; live integration **not verified**;
production activation **not authorized**. Feature rail for this feature is the 1180px content rail below;
the parent workspace standard rail is defined in `WORKSPACE_BASELINE.md` and is not redefined here.

Technical status stays separate from the frozen visual approval. Confirmed-source creation is disabled unless `ATS_CONFIRMED_SOURCES_ENABLED=true`. The production default in `backend/app/core/config.py` is false. Live provider accounts, remote Supabase, and owner authorization for a new retention policy are not part of this baseline.

## Identity

The surface is an audit ledger inside the Career Workspace. It uses the shared ivory and obsidian tokens, Instrument Serif feature headings, and Geist interface text. Feature styling stays under `.ra-page`. Global CSS is unchanged.

The content width in `resume.css` is `max-width: 1180px`. The workspace shell rail remains the approved shell width. This page does not introduce a second palette, decorative charts, or illustrated analytics.

## Routes

| Route | Behavior |
| --- | --- |
| `/resume-analysis` | Runs |
| `/resume-analysis?tab=resumes` | Library |
| `/resume-analysis?tab=upload` | New upload and review |
| `/resume-analysis/new` | New analysis |
| `/resume-analysis/report/:reportId` | Saved report |
| `/resume-analysis/review` | Redirects to upload |
| `/resume-studio` | Redirects to `/resume-analysis` |

Signed-out visits go to sign-in with a safe `next` destination. A production demo cookie does not open the workspace.

## Intake and review

The flow takes two sources: a resume file or a saved resume, and a job description file or pasted text. Pasted job descriptions need at least 20 characters.

Review is mode-specific and comes from backend metadata:

- Legacy, when `scoring_policy` is absent: "Original extraction and reviewed sections may both contribute."
- Confirmed, when `scoring_policy` is present: "Only the confirmed entries are used for scoring."
- Ambiguous confirmed extraction: the review warning from the extractor is shown, the recovered lines stay editable, and confirmation uses the corrected entries.

Clearing or editing a confirmed resume invalidates that confirmation. The previous report is not rewritten.

## Files and extraction

Supported inputs are text-based PDF and DOCX. `PDF_EXTRACTOR` stays `auto`. `PDF_REVIEW_EXTRACTOR` stays `pypdf`. pdfplumber remains an optional explicit backend and is not the review default.

The review states are the existing five. The scrambled fixture used in Phase 5 returned `section_ownership_requires_review`, with all nine lines under projects, and an uncorrected confirmed coverage of 50. Moving the extracted skill line into skills scored 100. Removing JavaScript from the confirmed lines scored 60 and did not match JavaScript. A blank PDF returns `document_has_no_text`. OCR is not installed. Image-only text is not reconstructed.

## Scoring contract

| Engine | Id | Corpus |
| --- | --- | --- |
| Confirmed | `evidence-keyword-coverage-v7-confirmed` | Confirmed entries only |
| Legacy | `evidence-keyword-coverage-v6-nemotron` | Original extraction and reviewed sections |

Required weight 2. Preferred weight 1. Strong credit 1. Partial credit 0.5. Missing credit 0. Contribution is `round(100 × weight × credit / total requirement weights, 4)`. Coverage is `round(sum of contributions, 2)`. `REJECT` stores a final score of 0. `UNVERIFIED` keeps the deterministic coverage. No model supplies the number.

The confirmed JavaScript-removal fixture stays 100 then 60. Dashboard readiness weights are unchanged. The experienced fixture remains 91 and the development demo remains 68.

## Revisions and evidence

A confirmed source gets a deterministic revision id and content hash. The revision is immutable. A completed v7 report and its evidence are immutable except when the report itself is deleted. Evidence rows cascade with that delete. One completed report is allowed for a confirmed source pair. One fresh processing row may sit beside it. A second processing row for that pair is rejected.

Abandoned processing is marked failed after 900 seconds. The row is not deleted. The application checks this when a confirmed analysis is requested. It does not run a separate scheduler.

Provenance labels are `original_extracted`, `candidate_added`, `candidate_modified`, and `origin_unavailable`. The report shows a short revision reference and keeps the full id for assistive text. It does not claim page coordinates.

## Historical reports and deletion

Opening a saved report returns the stored score, evidence, and revision when the source still exists. Flag deactivation stops new confirmed revisions. It does not delete old revisions or rescore old reports.

Deleting a report is one delete of `ats_analyses`. Evidence goes with it. Shared revisions stay.

Deleting a resume or job description does not, by itself, scrub quotations stored on evidence rows. That retention behavior is not approved. A report whose source is gone must not be described as fully reproducible. The product privacy settings are preference flags, not this retention rule.

## Responsive behavior and accessibility

Changed scenes were checked at 1440×900, 390×844, and 320×568, in light and dark, on Chromium, Firefox, and Playwright WebKit. The 74 measured captures had one `main`, one `h1`, and no document overflow. Below 420px, run and library titles may wrap and the source list becomes one column. Below a 700px container, the report summary stacks.

Keyboard behavior, 44px targets, and reduced motion remain in the feature CSS and the earlier suite. Native browser-menu zoom and screen-reader speech were not executed for this surface. The landing validator's zoom check sets CSS `zoom` and is not a browser-menu test. This baseline does not claim WCAG conformance.

## Remaining limitations

Scrambled layouts are disclosed, not reconstructed. One-character requirements such as `C` are not extracted. Negation and "planning to learn" still match lexically. Evidence quotations can remain after a source revision is removed until an owner approves a scrubbing policy. Remote production integration is not authorized.
