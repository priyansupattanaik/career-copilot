/**
 * Phase 4 visual + responsive evidence capture.
 *
 * Run explicitly:
 *   MOCK_INTERVIEW_PHASE4_CAPTURE=1 npx playwright test phase4-capture.spec.ts
 *
 * The fixture is entirely local: routes are intercepted in the browser and no
 * external AI, TTS, or STT provider is contacted.
 */
import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const owner = "phase4-fixture-owner";
const draftKey = "career-copilot-live-interview:" + owner;
const reportId = "11111111-1111-1111-1111-111111111111";
const legacyId = "22222222-2222-2222-2222-222222222222";
const output = resolve("..", "audit-output", "mock-interview-phase-4");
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
    { question: "How did you measure the impact of the checkout migration?", skill: "Impact", difficulty: "hard", source: "candidate_context" },
  ],
  project_questions: [{
    project_name: "Checkout migration",
    questions: [{ question: "What would you do differently in the next migration?", skill: "Trade-offs", difficulty: "medium", source: "ai" }],
  }],
  technical_questions: [],
  jd_questions: [
    { question: "How would you design an idempotent payment retry?", skill: "API design", difficulty: "hard", source: "question_bank" },
  ],
  missing_skill_questions: [
    { question: "Describe a time you worked inside a regulated release process.", skill: "Compliance", difficulty: "medium", source: "ai" },
  ],
  coding_questions: [
    { question: "Given a stream of events, return the top K by count.", skill: "Algorithms", difficulty: "hard", source: "question_bank" },
  ],
  hr_questions: [
    { question: "Why this role, and why now?", skill: null, difficulty: "easy", source: "question_bank" },
  ],
  study_topics: [
    { topic: "Regulated release process", priority: "high", reason: "The job description mentions audit trails; the resume does not." },
    { topic: "Incident command", priority: "medium", reason: "Mentioned once in the job description, not in the resume wording." },
  ],
  interview_readiness: {
    score: 68, ats_score: 71,
    matched_skills: ["TypeScript", "PostgreSQL", "Incident response"],
    missing_skills: ["Audit trails", "Regulated releases"],
    summary: "Roughly two-thirds of the job-description wording appears in the resume.",
    source_analysis_id: null,
  },
};

async function fixture(page: Page) {
  const sessions = [
    { id: reportId, mode: "technical", status: "completed", target_role: "Senior backend engineer", target_company: "Northwind", question_count: 3, created_at: "2026-12-04T09:15:00Z", assessment_status: "available" },
    { id: "44444444-4444-4444-4444-444444444444", mode: "behavioural", status: "completed", target_role: "Product engineer", question_count: 5, created_at: "2026-11-28T16:40:00Z", assessment_status: "unavailable" },
    { id: "55555555-5555-5555-5555-555555555555", mode: "mixed", status: "in_progress", target_role: "Platform engineer", question_count: 8, created_at: "2026-11-20T11:05:00Z" },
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
      { id: "resume-2", title: "Platform resume", is_active: false, latest_version: { id: "resume-version-2", extraction_status: "confirmed" } },
    ] });
    if (url.pathname.endsWith("/job-descriptions")) return route.fulfill({ json: [
      { id: "job-1", title: "Senior backend engineer", role_title: "Senior backend engineer", company: "Northwind", extraction_status: "confirmed" },
    ] });
    if (url.pathname.endsWith("/interview-preparation")) return route.fulfill({ json: preparation });
    if (url.pathname.endsWith("/interviews")) return route.fulfill({ json: sessions });
    return route.fulfill({ status: 404, json: { error: { message: "Phase 4 fixture has no response" } } });
  });
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    localStorage.setItem("career-copilot-theme", value);
    window.dispatchEvent(new Event("career-copilot:theme-change"));
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

test("phase 4 visual and responsive evidence", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE4_CAPTURE !== "1", "Run the Phase 4 capture harness explicitly.");
  test.setTimeout(600_000);
  await mkdir(resolve(output, "screenshots-after"), { recursive: true });
  await mkdir(resolve(output, "responsive"), { recursive: true });
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token }) => {
      localStorage.setItem("career_copilot_access_token", token);
    }, { token: owner });
    const page = await context.newPage();
    await fixture(page);

    await page.goto(base + "/mock-interview/practice");
    await page.getByRole("heading", { name: "Structured practice" }).waitFor();
    await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) });
    await page.reload();
    await page.getByRole("link", { name: "Resume local draft" }).waitFor();

    const scenes: Array<{ name: string; open: () => Promise<void> }> = [
      { name: "hub", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) }); await page.goto(base + "/mock-interview/practice"); await page.getByRole("heading", { name: "Structured practice" }).waitFor(); } },
      { name: "setup", open: async () => { await page.evaluate((key) => sessionStorage.removeItem(key), draftKey); await page.goto(base + "/mock-interview/setup"); await page.getByRole("combobox", { name: "Interview source" }).selectOption("role_topic"); await page.getByRole("textbox", { name: "Target role" }).fill("Backend engineer"); await page.getByRole("textbox", { name: "Topic" }).fill("REST APIs"); await page.getByRole("checkbox", { name: /Allow AI processing/ }).check(); await page.getByRole("button", { name: "Start practice" }).waitFor(); } },
      { name: "question", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) }); await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333"); await page.getByRole("heading", { level: 1 }).waitFor(); } },
      { name: "complete", open: async () => { await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(3) }); await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333"); await page.getByRole("button", { name: "Save and review answers" }).waitFor(); } },
      { name: "report", open: async () => { await page.goto(base + "/mock-interview/report/" + reportId); await page.getByRole("heading", { name: "Practice assessment" }).waitFor(); } },
      { name: "legacy", open: async () => { await page.goto(base + "/mock-interview/report/" + legacyId); await page.getByText("Historical overall score 0/100").waitFor(); } },
      { name: "preparation", open: async () => { await page.goto(base + "/mock-interview/preparation"); await page.getByRole("button", { name: "Review preparation" }).click(); await page.getByRole("heading", { name: "Requirements to revisit" }).waitFor(); } },
    ];

    for (const scene of scenes) {
      for (const theme of ["light", "dark"] as const) {
        await scene.open();
        await setTheme(page, theme);
        for (const [width, height] of [[1440, 900], [320, 568]] as Array<[number, number]>) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: resolve(output, "screenshots-after", `${scene.name}-${theme}-${width}.png`),
            fullPage: width >= 768,
            animations: "disabled",
          });
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    }

    // 14 viewports x 5 scenes x 2 themes = 140 measured cells.
    const matrix: Array<Record<string, unknown>> = [];
    const measured = scenes.filter((scene) => ["hub", "setup", "question", "report", "preparation"].includes(scene.name));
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
            ok: measure.width === width && measure.height === height
              && measure.scrollWidth <= width && Boolean(measure.heading),
          });
        }
      }
    }
    await writeFile(resolve(output, "responsive", "matrix.json"), JSON.stringify(matrix, null, 2));
    await writeFile(resolve(output, "responsive", "summary.json"), JSON.stringify({
      cells: matrix.length,
      passed: matrix.filter((row) => row.ok).length,
      failed: matrix.filter((row) => !row.ok),
    }, null, 2));
    expect(matrix.filter((row) => row.ok)).toHaveLength(140);

    // Short-viewport variants called out by the brief.
    const shortViewports: Array<Record<string, unknown>> = [];
    for (const [width, height] of [[720, 450], [900, 450]] as Array<[number, number]>) {
      await page.setViewportSize({ width, height });
      await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
      await page.getByRole("textbox", { name: "Your answer" }).waitFor();
      const measure = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      shortViewports.push({ ...measure, height, ok: measure.scrollWidth <= width });
      await page.screenshot({ path: resolve(output, "screenshots-after", `question-short-${width}x${height}.png`), animations: "disabled" });
    }
    await writeFile(resolve(output, "responsive", "short-viewports.json"), JSON.stringify(shortViewports, null, 2));
    expect(shortViewports.every((row) => row.ok)).toBe(true);

    // Primary control target sizes and heading structure at the narrow rail.
    const a11y: Array<Record<string, unknown>> = [];
    await page.setViewportSize({ width: 320, height: 568 });
    for (const scene of measured) {
      await scene.open();
      await page.setViewportSize({ width: 320, height: 568 });
      const measure = await page.evaluate(() => {
        const controls = Array.from(document.querySelectorAll<HTMLElement>(
          "main button, main select, main textarea, main summary, main a.wb-button, main .mi-history-actions a",
        )).filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
        });
        return {
          h1s: Array.from(document.querySelectorAll("main h1")).map((heading) => heading.textContent?.trim() ?? ""),
          controls: controls.length,
          smallTargets: controls
            .filter((element) => {
              const { width, height } = element.getBoundingClientRect();
              return width < 44 || height < 44;
            })
            .map((element) => ({
              label: (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().slice(0, 60),
              width: Math.round(element.getBoundingClientRect().width),
              height: Math.round(element.getBoundingClientRect().height),
            })),
        };
      });
      a11y.push({ scene: scene.name, ...measure });
    }
    await writeFile(resolve(output, "responsive", "a11y.json"), JSON.stringify(a11y, null, 2));
    expect(a11y.every((row) => (row.h1s as string[]).length === 1)).toBe(true);
    expect(a11y.every((row) => (row.smallTargets as unknown[]).length === 0)).toBe(true);

    // The mobile history row must give the title a readable line instead of
    // squeezing it beside a long evidence-only status chip.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(base + "/mock-interview/practice");
    await page.getByText("Recent sessions").waitFor();
    await page.getByRole("article").first().scrollIntoViewIfNeeded();
    const history = await page.evaluate(() => {
      const title = document.querySelector(".mi-history-title");
      const row = document.querySelector(".mi-history-row-top");
      return {
        titleWidth: title?.getBoundingClientRect().width ?? 0,
        rowWidth: row?.getBoundingClientRect().width ?? 0,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    await writeFile(resolve(output, "responsive", "mobile-history.json"), JSON.stringify(history, null, 2));
    await page.screenshot({ path: resolve(output, "screenshots-after", "hub-light-320-history.png"), animations: "disabled" });
    expect(history.titleWidth).toBeGreaterThan(120);
    expect(history.scrollWidth).toBeLessThanOrEqual(320);
  } finally {
    await browser.close();
  }
});

test("phase 4 walkthrough recording", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE4_CAPTURE !== "1", "Run the Phase 4 capture harness explicitly.");
  test.setTimeout(180_000);
  const raw = resolve(output, "recordings", "raw");
  await mkdir(raw, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: raw, size: { width: 1280, height: 720 } },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.addInitScript(({ token }) => {
      localStorage.setItem("career_copilot_access_token", token);
    }, { token: owner });
    const page = await context.newPage();
    await fixture(page);
    const pause = (ms: number) => page.waitForTimeout(ms);

    await page.goto(base + "/mock-interview/practice");
    await page.getByRole("heading", { name: "Structured practice" }).waitFor();
    await pause(1400);

    await page.evaluate((key) => sessionStorage.removeItem(key), draftKey);
    await page.goto(base + "/mock-interview/setup");
    await page.getByRole("button", { name: "Start practice" }).waitFor();
    await pause(1400);

    await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) });
    await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
    const answer = page.getByRole("textbox", { name: "Your answer" });
    await answer.waitFor();
    await pause(900);
    await answer.fill("I would compare p50 and p95 across replicas, inspect slow-query logs, and reproduce under a load test before changing the plan.");
    await pause(1200);

    await page.goto(base + "/mock-interview/report/" + reportId);
    await page.getByRole("heading", { name: "Practice assessment" }).waitFor();
    await pause(1600);

    await page.goto(base + "/mock-interview/report/" + legacyId);
    await page.getByText("Historical overall score 0/100").waitFor();
    await pause(1600);

    const video = page.video();
    await context.close();
    if (video) await video.saveAs(resolve(output, "recordings", "phase-4-walkthrough.webm"));
  } finally {
    await browser.close();
  }
});

test("phase 4 runtime diagnostics", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE4_CAPTURE !== "1", "Run the Phase 4 capture harness explicitly.");
  test.setTimeout(180_000);
  const dir = resolve(output, "diagnostics");
  await mkdir(dir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token }) => {
      localStorage.setItem("career_copilot_access_token", token);
    }, { token: owner });
    const page = await context.newPage();
    await fixture(page);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failures: Array<{ url: string; status?: number; error?: string }> = [];
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    page.on("requestfailed", (request) => {
      const error = request.failure()?.errorText;
      if (request.url().includes("/api/") && error !== "net::ERR_ABORTED") failures.push({ url: request.url(), error });
    });
    page.on("response", (response) => {
      if (response.url().includes("/api/") && response.status() >= 400) failures.push({ url: response.url(), status: response.status() });
    });

    await page.goto(base + "/mock-interview/practice");
    await page.getByRole("heading", { name: "Structured practice" }).waitFor();
    await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) });
    await page.reload();
    await page.getByRole("link", { name: "Resume local draft" }).waitFor();

    await page.goto(base + "/mock-interview/setup");
    await page.getByRole("heading", { name: "Your draft is still open" }).waitFor();
    await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
    await page.getByRole("textbox", { name: "Your answer" }).waitFor();
    await page.goto(base + "/mock-interview/report/" + reportId);
    await page.getByRole("heading", { name: "Practice assessment" }).waitFor();
    await page.goto(base + "/mock-interview/preparation");
    await page.getByRole("button", { name: "Review preparation" }).click();
    await page.getByRole("heading", { name: "Requirements to revisit" }).waitFor();

    const record = { consoleErrors, pageErrors, failures };
    await writeFile(resolve(dir, "runtime.json"), JSON.stringify(record, null, 2));
    expect(consoleErrors).toHaveLength(0);
    expect(pageErrors).toHaveLength(0);
    expect(failures).toHaveLength(0);
  } finally {
    await browser.close();
  }
});

test("phase 4 capability and failure states", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE4_CAPTURE !== "1", "Run the Phase 4 capture harness explicitly.");
  test.setTimeout(300_000);
  const statesDir = resolve(output, "screenshots-after", "states");
  await mkdir(statesDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token }) => {
      localStorage.setItem("career_copilot_access_token", token);
    }, { token: owner });

    const states: Array<{
      name: string;
      route?: (page: Page) => Promise<void>;
      open: (page: Page) => Promise<void>;
    }> = [
      {
        name: "hub-empty",
        route: async (page) => { await page.route("**/api/backend/interviews", (route) => route.fulfill({ json: [] })); },
        open: async (page) => {
          await page.goto(base + "/mock-interview/practice");
          await page.getByText("No saved sessions yet.").waitFor();
        },
      },
      {
        name: "hub-error",
        route: async (page) => { await page.route("**/api/backend/interviews", (route) => route.fulfill({ status: 500, json: { error: { message: "Synthetic failure" } } })); },
        open: async (page) => {
          await page.goto(base + "/mock-interview/practice");
          await page.getByRole("alert").first().waitFor();
        },
      },
      {
        name: "setup-generic",
        route: async (page) => {
          await page.route("**/api/backend/interviews/capabilities", (route) => route.fulfill({ json: { personalization: false, assessment: false, numerical_scores: false } }));
        },
        open: async (page) => {
          await page.goto(base + "/mock-interview/setup");
          await page.getByRole("button", { name: "Start practice" }).waitFor();
          expect(await page.getByRole("combobox", { name: "Interview source" }).count()).toBe(0);
        },
      },
      {
        name: "report-unassessed",
        route: async (page) => {
          await page.route("**/api/backend/interviews/" + reportId + "/report", (route) => route.fulfill({ json: { ...evidenceReport, intelligence: null } }));
        },
        open: async (page) => {
          await page.goto(base + "/mock-interview/report/" + reportId);
          await page.getByText("This report contains no overall score").waitFor();
        },
      },
      {
        name: "report-missing",
        route: async (page) => {
          await page.route("**/api/backend/interviews/" + reportId + "/report", (route) => route.fulfill({ status: 404, json: { error: { message: "Synthetic missing report" } } }));
        },
        open: async (page) => {
          await page.goto(base + "/mock-interview/report/" + reportId);
          await page.getByRole("alert").waitFor();
        },
      },
      {
        name: "draft-unavailable",
        open: async (page) => {
          await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
          await page.getByRole("heading", { name: "Practice draft unavailable" }).waitFor();
        },
      },
    ];

    for (const state of states) {
      for (const theme of ["light", "dark"] as const) {
        const page = await context.newPage();
        await fixture(page);
        await state.route?.(page);
        await state.open(page);
        await setTheme(page, theme);
        for (const [width, height] of [[1440, 900], [320, 568]] as Array<[number, number]>) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: resolve(statesDir, `${state.name}-${theme}-${width}.png`),
            fullPage: width >= 768,
            animations: "disabled",
          });
        }
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
