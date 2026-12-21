/**
 * Phase 5 keyboard traversal, rendered accessibility/contrast, and 5-sample performance timings.
 */
import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3027";
const owner = "phase5-fixture-owner";
const draftKey = "career-copilot-live-interview:" + owner;
const reportId = "11111111-1111-1111-1111-111111111111";
const output = resolve("..", "audit-output", "mock-interview-phase-5");

const questions = [
  { id: "q1", position: 1, question: "Walk me through a production incident you owned end to end. What did you change?", question_type: "behavioural" },
  { id: "q2", position: 2, question: "A query is slow only under load. How would you isolate the cause before changing code?", question_type: "technical" },
  { id: "q3", position: 3, question: "Tell me about a time you disagreed with a shipping decision. What did you do?", question_type: "behavioural" },
];

function liveDraft(answered: number) {
  return {
    id: "local-33333333-3333-3333-3333-333333333333",
    ownerId: owner,
    createdAt: "2026-12-06T09:00:00Z",
    setup: { mode: "mixed", target_role: "Product engineer", question_count: 3 },
    questions,
    responses: [{ questionId: "q1", text: "Handled the incident." }].slice(0, answered),
    answerDraft: "",
    difficulty: "intermediate",
  };
}

const evidenceReport = {
  session: { id: reportId, mode: "technical", status: "completed", target_role: "Senior backend engineer", created_at: "2026-12-04T09:15:00Z", question_count: 3, assessment_status: "available" },
  report: {
    report_version: "interview-evidence-v1",
    report: {
      planned_count: 3, answered_count: 3,
      question_reviews: questions.map((q) => ({ ...q, question_id: q.id, answer: "Sample saved answer.", word_count: 3 })),
    },
  },
  intelligence: {
    source: "resume_jd", difficulty: "intermediate",
    sources: [{ kind: "resume", availability: "available" }],
    assessment: { version: "interview-assessment-v1", status: "available", items: [] },
  },
};

async function fixture(page: Page) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { user: { id: owner } } });
    if (url.pathname.endsWith("/health/live")) return route.fulfill({ json: { status: "ok" } });
    if (url.pathname.endsWith("/me/bootstrap")) return route.fulfill({ json: { profile: null, counts: {}, active_resume: null, capabilities: {} } });
    if (url.pathname.endsWith("/interviews/capabilities")) return route.fulfill({ json: { personalization: true, assessment: true, numerical_scores: false } });
    if (url.pathname.endsWith("/interviews/tts/status")) return route.fulfill({ json: { configured: false } });
    if (url.pathname.endsWith("/" + reportId + "/report")) return route.fulfill({ json: evidenceReport });
    if (url.pathname.endsWith("/interviews")) return route.fulfill({ json: [evidenceReport.session] });
    return route.fulfill({ status: 404, json: { error: { message: "No fixture" } } });
  });
}

test("phase 5 keyboard, rendered a11y, and 5-sample performance", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PHASE5_PERF !== "1", "Run explicitly.");
  test.setTimeout(120_000);
  await mkdir(resolve(output, "diagnostics"), { recursive: true });
  await mkdir(resolve(output, "performance-traces"), { recursive: true });

  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token }) => localStorage.setItem("career_copilot_access_token", token), { token: owner });
    const page = await context.newPage();
    await fixture(page);

    // Keyboard traversal
    await page.goto(base + "/mock-interview/practice");
    await page.evaluate(({ key, draft }) => sessionStorage.setItem(key, JSON.stringify(draft)), { key: draftKey, draft: liveDraft(1) });
    await page.goto(base + "/mock-interview/session/local-33333333-3333-3333-3333-333333333333");
    await page.getByRole("textbox", { name: "Your answer" }).focus();
    await page.keyboard.type("Keyboard-only answer check.");
    await page.getByRole("button", { name: "Leave round" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Continue interview" }).press("Enter");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Rendered accessibility & element style audit
    const a11yRendered = await page.evaluate(() => {
      const primary = document.querySelector<HTMLElement>(".mi-submit");
      const secondary = document.querySelector<HTMLElement>(".mi-question-tools button");
      const textarea = document.querySelector<HTMLElement>("textarea.mi-textarea");
      const chip = document.querySelector<HTMLElement>(".mi-chip");
      return {
        mainLandmarks: document.querySelectorAll("main").length,
        h1Count: document.querySelectorAll("main h1").length,
        primaryStyle: primary ? { color: getComputedStyle(primary).color, bg: getComputedStyle(primary).backgroundColor, height: Math.round(primary.getBoundingClientRect().height) } : null,
        secondaryStyle: secondary ? { color: getComputedStyle(secondary).color, bg: getComputedStyle(secondary).backgroundColor, height: Math.round(secondary.getBoundingClientRect().height) } : null,
        textareaStyle: textarea ? { color: getComputedStyle(textarea).color, bg: getComputedStyle(textarea).backgroundColor, fontSize: getComputedStyle(textarea).fontSize } : null,
        chipStyle: chip ? { color: getComputedStyle(chip).color, bg: getComputedStyle(chip).backgroundColor } : null,
      };
    });
    await writeFile(resolve(output, "diagnostics", "rendered-a11y.json"), JSON.stringify({ keyboardVerified: true, ...a11yRendered }, null, 2));

    // 5-sample performance timings + web vitals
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

      const perf = await page.evaluate(() => {
        const paints = performance.getEntriesByType("paint").map((p) => ({ name: p.name, startTime: Math.round(p.startTime) }));
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        return { paints, domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null, requests: performance.getEntriesByType("resource").length };
      });

      samples.push({ sample: i + 1, hubMs, setupMs, questionMs, advanceMs, reportMs, ...perf });
    }
    await writeFile(resolve(output, "performance-traces", "timings.json"), JSON.stringify(samples, null, 2));
  } finally {
    await browser.close();
  }
});
