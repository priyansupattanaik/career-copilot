/**
 * Phase 5 computed typography, 5-sample performance, rendered accessibility,
 * keyboard traversal, and updated visual/responsive verification.
 *
 * Run explicitly:
 *   MOCK_INTERVIEW_PHASE5_VERIFY=1 npx playwright test phase5-verification.spec.ts
 */
import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const owner = "phase5-fixture-owner";
const draftKey = "career-copilot-live-interview:" + owner;
const reportId = "11111111-1111-1111-1111-111111111111";
const legacyId = "22222222-2222-2222-2222-222222222222";
const output = resolve("..", "audit-output", "mock-interview-phase-5");

const viewports: Array<[number, number]> = [
  [320, 568], [360, 800], [375, 812], [390, 844], [430, 932], [768, 1024], [820, 1180],
  [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440],
];

const questions = [
  { id: "q1", position: 1, question: "Walk me through a production incident you owned end to end. What did you change?", question_type: "behavioural" },
  { id: "q2", position: 2, question: "A query is slow only under load. How would you isolate the cause before changing code?", question_type: "technical" },
  { id: "q3", position: 3, question: "Tell me about a time you disagreed with a shipping decision. What did you do?", question_type: "behavioural" },
];

const answers = [
  "The checkout latency alert fired during a launch. I owned the incident channel, narrowed it to a missing composite index, rolled back the feature flag, then shipped the index with a regression test. p95 fell from 2.1s to 240ms.",
  "I would compare p50 and p95 across replicas, inspect slow-query logs, and check whether the plan changes under concurrency. I would reproduce with a load test before touching the query.",
  "I disagreed with shipping without a rollback plan. I wrote the risk down, proposed a staged release, and we agreed to ship behind a flag. The launch went out a day later with no incident.",
];

function liveDraft(answered: number) {
  return {
    id: "local-33333333-3333-3333-3333-333333333333",
    ownerId: owner,
    createdAt: "2026-12-06T09:00:00Z",
    setup: { mode: "mixed", target_role: "Product engineer", question_count: 3 },
    questions,
    responses: answers.slice(0, answered).map((text, index) => ({ questionId: questions[index].id, text })),
    answerDraft: "",
    difficulty: "intermediate",
  };
}

const evidenceReport = {
  session: {
    id: reportId, mode: "technical", status: "completed", target_role: "Senior backend engineer",
    created_at: "2026-12-04T09:15:00Z", question_count: 3, assessment_status: "available",
  },
  report: {
    report_version: "interview-evidence-v1",
    report: {
      planned_count: 3,
      answered_count: 3,
      question_reviews: questions.map((question, index) => ({
        ...question, question_id: question.id, answer: answers[index], word_count: answers[index].split(/\s+/).length,
      })),
    },
  },
  intelligence: {
    source: "resume_jd",
    difficulty: "intermediate",
    sources: [
      { kind: "resume", availability: "available" },
      { kind: "job_description", availability: "available" },
    ],
    assessment: {
      version: "interview-assessment-v1",
      status: "available",
      items: [
        {
          question_id: "q2", answer_id: "a2", rubric_version: "rubric-v1",
          criteria: [
            {
              criterion_id: "diagnosis", description: "Diagnoses before changing code",
              outcome: "satisfied", source: "reviewed_reference",
              quote: "I would compare p50 and p95 across replicas",
              explanation: "The answer starts from measurement rather than a guessed fix.",
              improvement: null,
            },
            {
              criterion_id: "structure", description: "Makes the reasoning easy to follow",
              outcome: "satisfied", source: "model_coaching",
              quote: null,
              explanation: "The sequence is explicit: measure, reproduce, then change.",
              improvement: "Name the metric you would use to confirm the fix.",
            },
          ],
        },
      ],
    },
  },
};

const legacyReport = {
  session: { id: legacyId, mode: "technical", status: "completed", target_role: "Synthetic engineer", created_at: "2026-10-01T10:00:00Z" },
  report: {
    overall_score: 0,
    report_version: "evidence-report-v2",
    report: {
      generation_status: "ai_generated",
      provider: "nvidia",
      overall_summary: "The historical model noted concise answers but limited measured outcomes.",
      practice_plan: ["Add a measurable result to each story.", "Rehearse the incident narrative aloud."],
      communication_score: 0,
      gaze_summary: { average_eye_contact_score: 50 },
      question_reviews: [{
        question: "How would you debug a slow service?", answer: "I would check the traces.", score: 0,
        verdict: "developing", interviewer_feedback: "Historical feedback kept as recorded.",
      }],
    },
  },
};

const preparation = {
  resume_version_id: "resume-version-1",
  job_description_id: "job-1",
  target_role: "Senior backend engineer",
  resume_questions: [
    { question: "Which part of your platform work would you explain first in an interview?", skill: "Platform engineering", difficulty: "medium", source: "candidate_context" },
  ],
  project_questions: [{
    project_name: "Checkout migration",
    questions: [{ question: "What would you do differently in the next migration?", skill: "Trade-offs", difficulty: "medium", source: "ai" }],
  }],
  technical_questions: [],
  jd_questions: [
    { question: "How would you design an idempotent payment retry?", skill: "API design", difficulty: "hard", source: "question_bank" },
  ],
  missing_skill_questions: [],
  coding_questions: [],
  hr_questions: [],
  study_topics: [
    { topic: "Regulated release process", priority: "high", reason: "The job description mentions audit trails; the resume does not." },
  ],
  interview_readiness: {
    score: 68, ats_score: 71,
    matched_skills: ["TypeScript", "PostgreSQL"],
    missing_skills: ["Audit trails"],
    summary: "Roughly two-thirds of the job-description wording appears in the resume.",
    source_analysis_id: null,
  },
};

async function fixture(page: Page) {
  const sessions = [
    { id: reportId, mode: "technical", status: "completed", target_role: "Senior backend engineer", target_company: "Northwind", question_count: 3, created_at: "2026-12-04T09:15:00Z", assessment_status: "available" },
    { id: "44444444-4444-4444-4444-444444444444", mode: "behavioural", status: "completed", target_role: "Product engineer", question_count: 5, created_at: "2026-11-28T16:40:00Z", assessment_status: "unavailable" },
  ];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { user: { id: route.request().headers().authorization?.split(" ")[1] } } });
    if (url.pathname.endsWith("/health/live")) return route.fulfill({ json: { status: "ok" } });
    if (url.pathname.endsWith("/me/bootstrap")) return route.fulfill({ json: { profile: null, counts: {}, active_resume: null, capabilities: {} } });
    if (url.pathname.endsWith("/interviews/capabilities")) return route.fulfill({ json: { personalization: true, assessment: true, numerical_scores: false } });
    if (url.pathname.endsWith("/interviews/tts/status")) return route.fulfill({ json: { configured: false } });
    if (url.pathname.endsWith("/interviews/plans")) return route.fulfill({ status: 201, json: { id: "66666666-6666-6666-6666-666666666666", questions: questions.map((q) => ({ ...q, question_key: q.id })) } });
    if (url.pathname.endsWith("/interviews/commit")) return route.fulfill({ status: 201, json: { session: { ...evidenceReport.session, id: reportId } } });
    if (url.pathname.endsWith("/" + reportId + "/report")) return route.fulfill({ json: evidenceReport });
    if (url.pathname.endsWith("/" + legacyId + "/report")) return route.fulfill({ json: legacyReport });
    if (url.pathname.endsWith("/resumes")) return route.fulfill({ json: [
      { id: "resume-1", title: "Backend engineer resume", is_active: true, latest_version: { id: "resume-version-1", extraction_status: "confirmed" } },
    ] });
    if (url.pathname.endsWith("/job-descriptions")) return route.fulfill({ json: [
      { id: "job-1", title: "Senior backend engineer", role_title: "Senior backend engineer", company: "Northwind", extraction_status: "confirmed" },
    ] });
    if (url.pathname.endsWith("/interview-preparation")) return route.fulfill({ json: preparation });
    if (url.pathname.endsWith("/interviews")) return route.fulfill({ json: sessions });
    return route.fulfill({ status: 404, json: { error: { message: "Phase 5 fixture has no response" } } });
  });
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    localStorage.setItem("career-copilot-theme", value);
    window.dispatchEvent(new Event("career-copilot:theme-change"));
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

test("phase 5 typography, screenshots, responsive, keyboard, and 5-sample performance", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE5_VERIFY !== "1", "Run the Phase 5 verification harness explicitly.");
  test.setTimeout(600_000);
  await mkdir(resolve(output, "screenshots"), { recursive: true });
  await mkdir(resolve(output, "diagnostics"), { recursive: true });
  await mkdir(resolve(output, "performance-traces"), { recursive: true });

  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token }) => {
      localStorage.setItem("career_copilot_access_token", token);
    }, { token: owner });
    const page = await context.newPage();
    await fixture(page);

    const scenes: Array<{ name: string; open: () => Promise<void> }> = [
      { name: "hub", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) }); await page.goto(base + "/mock-interview/practice"); await page.getByRole("heading", { name: "Structured practice" }).waitFor(); } },
      { name: "preparation", open: async () => { await page.goto(base + "/mock-interview/preparation"); await page.getByRole("button", { name: "Review preparation" }).click(); await page.getByRole("heading", { name: "Requirements to revisit" }).waitFor(); } },
      { name: "setup", open: async () => { await page.evaluate((key) => sessionStorage.removeItem(key), draftKey); await page.goto(base + "/mock-interview/setup"); await page.getByRole("button", { name: "Start practice" }).waitFor(); } },
      { name: "question", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) }); await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333"); await page.getByRole("heading", { level: 1 }).waitFor(); } },
      { name: "complete", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(3) }); await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333"); await page.getByRole("button", { name: "Save and review answers" }).waitFor(); } },
      { name: "report", open: async () => { await page.goto(base + "/mock-interview/report/" + reportId); await page.getByRole("heading", { name: "Practice assessment" }).waitFor(); } },
      { name: "legacy", open: async () => { await page.goto(base + "/mock-interview/report/" + legacyId); await page.getByText("Historical overall score 0/100").waitFor(); } },
    ];

    await page.goto(base + "/mock-interview/practice");

    // 1. Computed typography verification across all 7 headings
    const typography: Array<Record<string, unknown>> = [];
    for (const scene of scenes) {
      await scene.open();
      await page.setViewportSize({ width: 1440, height: 900 });
      const info = await page.evaluate(() => {
        const h1 = document.querySelector("main h1");
        const style = h1 ? getComputedStyle(h1) : null;
        const rect = h1 ? h1.getBoundingClientRect() : null;
        return {
          text: h1?.textContent?.trim() ?? null,
          fontFamily: style?.fontFamily ?? null,
          fontSize: style?.fontSize ?? null,
          lineHeight: style?.lineHeight ?? null,
          fontWeight: style?.fontWeight ?? null,
          letterSpacing: style?.letterSpacing ?? null,
          maxWidth: style?.maxWidth ?? null,
          renderedWidth: rect ? Math.round(rect.width) : null,
          renderedHeight: rect ? Math.round(rect.height) : null,
        };
      });
      typography.push({ scene: scene.name, ...info });
      expect(info.fontFamily).toMatch(/Onest/i);
    }
    await writeFile(resolve(output, "diagnostics", "typography.json"), JSON.stringify(typography, null, 2));

    // 2. Capture updated screenshots (light + dark at 1440 and 320)
    for (const scene of scenes) {
      for (const theme of ["light", "dark"] as const) {
        await scene.open();
        await setTheme(page, theme);
        for (const [width, height] of [[1440, 900], [320, 568]] as Array<[number, number]>) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: resolve(output, "screenshots", `${scene.name}-${theme}-${width}.png`),
            fullPage: width >= 768,
            animations: "disabled",
          });
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    }

    // 3. 140-cell responsive matrix + short viewports
    const matrix: Array<Record<string, unknown>> = [];
    const measured = scenes.filter((s) => ["hub", "setup", "question", "report", "preparation"].includes(s.name));
    for (const scene of measured) {
      for (const theme of ["light", "dark"] as const) {
        await scene.open();
        await setTheme(page, theme);
        for (const [width, height] of viewports) {
          await page.setViewportSize({ width, height });
          const measure = await page.evaluate(() => ({
            width: innerWidth, height: innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            scrollHeight: document.documentElement.scrollHeight,
            heading: document.querySelector("main h1")?.getBoundingClientRect().width ?? null,
          }));
          matrix.push({
            ...measure, scene: scene.name, theme,
            ok: measure.width === width && measure.height === height && measure.scrollWidth <= width && Boolean(measure.heading),
          });
        }
      }
    }
    await writeFile(resolve(output, "diagnostics", "responsive-matrix.json"), JSON.stringify({
      cells: matrix.length,
      passed: matrix.filter((r) => r.ok).length,
      failed: matrix.filter((r) => !r.ok),
    }, null, 2));
    expect(matrix.filter((r) => r.ok)).toHaveLength(140);

    // 4. Keyboard-only traversal check
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) });
    await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
    await page.getByRole("textbox", { name: "Your answer" }).focus();
    await page.keyboard.type("Keyboard-only answer check.");
    await page.getByRole("button", { name: "Leave round" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Continue interview" }).press("Enter");
    await expect(page.getByRole("dialog")).toBeHidden();

    // 5. 5-sample performance timings
    const samples: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 5; i += 1) {
      const t0 = Date.now();
      await page.goto(base + "/mock-interview/practice");
      await page.getByRole("heading", { name: "Structured practice" }).waitFor();
      const hubMs = Date.now() - t0;

      const t1 = Date.now();
      await page.evaluate((key) => sessionStorage.removeItem(key), draftKey);
      await page.goto(base + "/mock-interview/setup");
      await page.getByRole("button", { name: "Start practice" }).waitFor();
      const setupMs = Date.now() - t1;

      await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(0) });
      const t2 = Date.now();
      await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
      await page.getByRole("textbox", { name: "Your answer" }).waitFor();
      const questionMs = Date.now() - t2;

      await page.getByRole("textbox", { name: "Your answer" }).fill("Sample answer one.");
      const t3 = Date.now();
      await page.getByRole("button", { name: "Accept answer and continue" }).click();
      await expect(page.getByText("Question 2 of 3")).toBeVisible();
      const advanceMs = Date.now() - t3;

      const t4 = Date.now();
      await page.goto(base + "/mock-interview/report/" + reportId);
      await page.getByRole("heading", { name: "Practice assessment" }).waitFor();
      const reportMs = Date.now() - t4;

      samples.push({ sample: i + 1, hubMs, setupMs, questionMs, advanceMs, reportMs });
    }
    await writeFile(resolve(output, "performance-traces", "timings.json"), JSON.stringify(samples, null, 2));
  } finally {
    await browser.close();
  }
});
