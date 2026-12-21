import { chromium, firefox, webkit, expect, test, type BrowserContext, type Page } from "@playwright/test";

const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const owner = "interview-fixture-a";
const reportId = "synthetic-report";
const legacyId = "synthetic-legacy-report";
const draftKey = "career-copilot-live-interview:" + owner;

type MediaHarness = {
  mode: "deny" | "synthetic" | "pending";
  requests: MediaStreamConstraints[];
  stops: string[];
  release?: () => void;
  disconnect?: () => void;
  speech: string[];
};

declare global {
  interface Window { interviewMediaHarness: MediaHarness }
}

test("Phase 3 prepared plan and assessment through real local persistence", async () => {
  const token = process.env.MOCK_INTERVIEW_PHASE3_TOKEN;
  const api = process.env.MOCK_INTERVIEW_PHASE3_API;
  test.skip(!token || !api, "Run with the Phase 3 loopback PostgREST gate.");
  test.setTimeout(150_000);
  const upstream = new URL(api!);
  expect(upstream.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  let activePage: Page | undefined;
  try {
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await isolate(context, { ownerId: token! });
    const page = await context.newPage();
    activePage = page;
    await fixture(page, upstream);
    await preflight(page);
    const proof = process.env.MOCK_INTERVIEW_PHASE3_SCREENSHOTS;
    const matrix: Array<Record<string, unknown>> = [];
    async function scene(name: string) {
      if (!proof) return;
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => {
          localStorage.setItem("career-copilot-theme", value);
          window.dispatchEvent(new Event("career-copilot:theme-change"));
        }, theme);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        for (const [width, height] of [[320,568],[360,800],[375,812],[390,844],[430,932],[768,1024],[820,1180],
          [1024,768],[1280,720],[1366,768],[1440,900],[1536,864],[1920,1080],[2560,1440]]) {
          await page.setViewportSize({ width, height });
          const measure = await page.evaluate(() => ({
            width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
            titleWidth: document.querySelector("main h1")?.getBoundingClientRect().width ?? null,
          }));
          matrix.push({ scene: name, theme, ...measure, ok: measure.width === width && measure.height === height &&
            measure.scrollWidth <= width && Boolean(measure.titleWidth) });
          if (width === 320 || width === 1440) await page.screenshot({ path: proof + "/" + name + "-" + theme + "-" + width + ".png", animations: "disabled" });
        }
      }
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    if (proof) {
      await page.goto(base + "/mock-interview/preparation");
      await page.getByRole("heading", { name: /Prepare from your resume/ }).waitFor();
      await scene("preparation");
    }
    await page.goto(base + "/mock-interview/setup");
    await page.getByRole("combobox", { name: "Interview source" }).selectOption("role_topic");
    await page.getByRole("combobox", { name: "Focus" }).selectOption("technical");
    await page.getByRole("combobox", { name: "Questions" }).selectOption("3");
    await page.getByRole("textbox", { name: "Target role" }).fill("Backend engineer");
    await page.getByRole("textbox", { name: "Topic" }).fill("REST APIs");
    await page.getByRole("checkbox", { name: /Allow AI processing/ }).check();
    await scene("setup");
    await page.getByRole("button", { name: "Start practice" }).click();
    await page.getByRole("textbox", { name: "Your answer" }).waitFor();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("benchmark");
    await page.reload();
    await page.getByRole("textbox", { name: "Your answer" }).waitFor();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("benchmark");
    await scene("question");
    for (let index = 0; index < 3; index += 1) {
      if (index === 2) {
        await page.getByRole("button", { name: "Use a clarification question" }).click();
        await expect(page.getByRole("heading", { level: 1 })).toContainText("Which assumption");
      }
      await page.getByRole("textbox", { name: "Your answer" }).fill("I would record latency from the trace.");
      await page.getByRole("button", { name: index === 2 ? "Accept final answer" : "Accept answer and continue" }).click();
    }
    await page.getByRole("button", { name: "Save and review answers" }).click();
    await expect(page.getByRole("heading", { name: "Practice assessment" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("checkbox", { name: /Allow AI processing/ }).check();
    await page.getByRole("button", { name: "Request assessment" }).click();
    const available = page.getByText("Assessment available", { exact: true });
    await expect(available).toHaveCount(2, { timeout: 15_000 });
    await expect(available.nth(0)).toBeVisible();
    await expect(available.nth(1)).toBeVisible();
    await page.reload();
    await expect(available).toHaveCount(2, { timeout: 20_000 });
    await expect(available.nth(0)).toBeVisible();
    await expect(available.nth(1)).toBeVisible();
    expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([]);
    await scene("assessment");
    if (proof) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(proof + "/../integration-tests/responsive.json", JSON.stringify(matrix, null, 2));
      expect(matrix.filter((row) => row.ok)).toHaveLength(112);
    }
  } finally {
    await activePage?.unrouteAll({ behavior: "ignoreErrors" });
    await browser.close();
  }
});

test("measure five local synthetic practice samples", async () => {
  test.skip(process.env.MOCK_INTERVIEW_PERFORMANCE !== "1", "Run supplementary local practice measurements explicitly.");
  test.setTimeout(180_000);
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const output = resolve("..", "audit-output", "mock-interview-phase-2", "performance-traces");
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  const samples = [];
  try {
    for (let sample = 0; sample < 5; sample += 1) {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      await isolate(context);
      await context.addInitScript(() => {
        const vitals = { fcp: null as number | null, lcp: null as number | null, cls: 0 };
        Object.defineProperty(window, "interviewVitals", { value: vitals });
        for (const type of ["paint", "largest-contentful-paint", "layout-shift"]) {
          if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.name === "first-contentful-paint") vitals.fcp = entry.startTime;
              if (entry.entryType === "largest-contentful-paint") vitals.lcp = entry.startTime;
              const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
              if (entry.entryType === "layout-shift" && !shift.hadRecentInput) vitals.cls += shift.value || 0;
            }
          }).observe({ type, buffered: true });
        }
      });
      const page = await context.newPage();
      await fixture(page);
      await preflight(page);
      let requests = 0;
      page.on("request", () => { requests += 1; });
      const stages: Record<string, { milliseconds: number; requests: number }> = {};
      async function measure(name: string, action: () => Promise<unknown>) {
        const start = performance.now(), requestStart = requests;
        await action();
        stages[name] = { milliseconds: Math.round(performance.now() - start), requests: requests - requestStart };
      }
      await measure("hub_ready", async () => {
        await page.goto(base + "/mock-interview/practice");
        await page.getByRole("heading", { name: "Structured practice" }).waitFor();
      });
      await page.waitForTimeout(250);
      const vitals = await page.evaluate(() => Reflect.get(window, "interviewVitals"));
      await measure("setup_ready", async () => {
        await page.getByRole("link", { name: "Set up practice" }).click();
        await page.getByText("Camera: Disabled").waitFor();
        await expect(page.getByRole("button", { name: "Start practice" })).toBeEnabled();
      });
      await page.getByRole("combobox", { name: "Questions" }).selectOption("3");
      await measure("first_question_ready", async () => {
        await page.getByRole("button", { name: "Start practice" }).click();
        await page.getByText("Question 1 of 3").waitFor();
      });
      const input = page.getByRole("textbox", { name: "Your answer" });
      await input.fill("I compared two service traces.");
      await measure("draft_recovery", async () => {
        await page.reload();
        await expect(input).toHaveValue("I compared two service traces.");
      });
      await measure("answer_advance", async () => {
        await page.getByRole("button", { name: "Accept answer and continue" }).click();
        await page.getByText("Question 2 of 3").waitFor();
      });
      await input.fill("I checked the duration of each request.");
      await page.getByRole("button", { name: "Accept answer and continue" }).click();
      await input.fill("I reproduced the fixture with a regression test.");
      await page.getByRole("button", { name: "Accept final answer" }).click();
      const result = page.waitForResponse((response) => response.url().endsWith("/interviews/commit"));
      const reportStart = performance.now();
      const reportRequests = requests;
      await measure("synthetic_commit_response", async () => {
        await page.getByRole("button", { name: "Save and review answers" }).click();
        expect((await result).status()).toBe(201);
      });
      await page.getByRole("heading", { name: "Assessment unavailable" }).waitFor();
      stages.synthetic_report_ready = { milliseconds: Math.round(performance.now() - reportStart), requests: requests - reportRequests };
      samples.push({ sample: sample + 1, stages, hub_vitals: vitals });
      await context.close();
    }
  } finally {
    await browser.close();
    await writeFile(resolve(output, "synthetic-practice-samples.json"), JSON.stringify({
      classification: "Chromium local Vite with intercepted API, fresh contexts; hub paint metrics observed over the first ready state",
      samples,
    }, null, 2));
  }
  expect(samples).toHaveLength(5);
});

test("browser saves and reads an evidence report through real local persistence", async () => {
  const localApi = process.env.MOCK_INTERVIEW_REAL_API;
  const token = process.env.MOCK_INTERVIEW_REAL_TOKEN;
  test.skip(!localApi || !token, "Run with the disposable PostgREST integration harness.");
  test.setTimeout(90_000);
  const upstream = new URL(localApi!);
  expect(upstream.protocol).toBe("http:");
  expect(upstream.hostname).toBe("127.0.0.1");
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await isolate(context, { ownerId: token! });
    const page = await context.newPage();
    await fixture(page, upstream);
    await preflight(page);
    await begin(page);
    const answers = ["The trace identifies the slow query.", "I would compare p95 latency.", "I would add a regression test."];
    for (const [index, answer] of answers.entries()) {
      await page.getByRole("textbox", { name: "Your answer" }).fill(answer);
      await page.getByRole("button", { name: index === 2 ? "Accept final answer" : "Accept answer and continue" }).press("Enter");
    }
    await page.getByRole("button", { name: "Save and review answers" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Assessment unavailable" })).toBeVisible();
    await expect(page).toHaveURL(/\/mock-interview\/report\/[0-9a-f-]{36}$/);
    await page.reload();
    for (const answer of answers) await expect(page.getByText(answer)).toBeVisible();
    expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([]);
  } finally {
    await browser.close();
  }
});

async function isolate(context: BrowserContext, options: { ownerId?: string; unsupportedSpeech?: boolean } = {}) {
  await context.addInitScript(({ ownerId, unsupportedSpeech }) => {
    localStorage.setItem("career_copilot_access_token", ownerId);
    const harness: MediaHarness = { mode: "deny", requests: [], stops: [], speech: [] };
    window.interviewMediaHarness = harness;
    const denied = () => Promise.reject(new DOMException("Synthetic preflight denial", "NotAllowedError"));
    const media = navigator.mediaDevices ?? {};
    if (!navigator.mediaDevices) Object.defineProperty(navigator, "mediaDevices", { value: media });
    const replace = (key: string, value: unknown) => Object.defineProperty(media, key, { value });
    replace("getDisplayMedia", denied);
    replace("getUserMedia", async (constraints: MediaStreamConstraints) => {
      harness.requests.push(constraints);
      if (harness.mode === "deny") return denied();
      if (harness.mode === "pending") await new Promise<void>((resolve) => { harness.release = resolve; });
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const stream = constraints.video ? canvas.captureStream(1) : new MediaStream();
      const generator = constraints.audio ? new AudioContext() : null;
      if (generator) stream.addTrack(generator.createMediaStreamDestination().stream.getAudioTracks()[0]);
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => { harness.stops.push(track.kind); stop(); void generator?.close(); };
        harness.disconnect = () => track.dispatchEvent(new Event("ended"));
      }
      return stream;
    });
    for (const name of ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia"]) {
      Object.defineProperty(navigator, name, { value: undefined });
    }
    class SyntheticRecognition {
      onstart?: () => void;
      onerror?: (event: { error: string }) => void;
      start() {
        harness.speech.push("recognition");
        this.onstart?.();
        queueMicrotask(() => this.onerror?.({ error: "network" }));
      }
      abort() { harness.speech.push("abort"); }
    }
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      Object.defineProperty(window, name, { value: unsupportedSpeech ? undefined : SyntheticRecognition });
    }
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => [],
      cancel: () => { harness.speech.push("cancel"); },
      speak: (utterance: { onerror?: () => void }) => {
        harness.speech.push("play");
        queueMicrotask(() => utterance.onerror?.());
      },
    } });
    if (!("SpeechSynthesisUtterance" in window)) {
      Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {} });
    }
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      value: () => Promise.reject(new DOMException("Synthetic playback block", "NotAllowedError")),
    });
  }, { ownerId: options.ownerId ?? owner, unsupportedSpeech: Boolean(options.unsupportedSpeech) });
}

async function fixture(page: Page, realApi?: URL) {
  let saved: { session: Record<string, unknown>; report: Record<string, unknown> } | null = null;
  let commits = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/media-preflight") return route.fulfill({ contentType: "text/html", body: "<title>Media preflight</title>" });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (realApi && /\/api\/(?:backend|v1)\/(?:interviews(?:\/|$)|auth\/session$)/.test(url.pathname)) {
      const path = url.pathname.replace(/^\/api\/(backend|v1)/, "");
      const response = await route.fetch({ url: new URL(path, realApi).href, maxRedirects: 0 });
      return route.fulfill({ response });
    }
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { user: { id: route.request().headers().authorization?.split(" ")[1] } } });
    if (url.pathname.endsWith("/me/bootstrap")) return route.fulfill({ json: { profile: null, counts: {}, active_resume: null, capabilities: {} } });
    if (url.pathname.endsWith("/interviews/tts/status")) return route.fulfill({ json: { configured: false } });
    if (url.pathname.endsWith("/interviews/commit")) {
      commits += 1;
      const payload = route.request().postDataJSON();
      const reviews = payload.questions.map((q: { position: number; question: string; question_key: string }) => ({
        ...q, question_id: q.question_key, answer: payload.responses.find((a: { question_key: string }) => a.question_key === q.question_key)?.typed_response,
      }));
      saved = {
        session: { ...payload.session, id: reportId, status: "completed", assessment_status: "unavailable" },
        report: { report_version: "interview-evidence-v1", overall_score: null, report: {
          question_reviews: reviews, planned_count: reviews.length, answered_count: payload.responses.length,
        } },
      };
      return route.fulfill({ status: 201, json: saved });
    }
    if (url.pathname.endsWith("/" + reportId + "/report")) return route.fulfill({ json: saved || {
      session: { id: reportId, mode: "mixed", status: "completed" },
      report: { report_version: "interview-evidence-v1", report: { planned_count: 3, answered_count: 1,
        question_reviews: [{ question: "How would you debug a slow service?", answer: "I would check the traces.", word_count: 6 }] } },
    } });
    if (url.pathname.endsWith("/" + legacyId + "/report")) return route.fulfill({ json: {
      session: { id: legacyId, mode: "technical", status: "completed" },
      report: { overall_score: 0, report_version: "evidence-report-v2", report: {
        generation_status: "ai_generated", provider: "nvidia", gaze_summary: { average_eye_contact_score: 50 },
      } },
    } });
    if (url.pathname.endsWith("/interviews")) return route.fulfill({ json: saved ? [saved.session] : [{
      id: legacyId, mode: "technical", status: "completed", target_role: "Synthetic engineer", created_at: "2026-10-01T10:00:00Z",
    }] });
    if (url.pathname.endsWith("/resumes") || url.pathname.endsWith("/job-descriptions")) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { error: { message: "Fixture has no response for this request" } } });
  });
  return () => commits;
}

async function preflight(page: Page, synthetic = true) {
  await page.goto(base + "/media-preflight");
  const result = await page.evaluate(async (syntheticTrack) => {
    const media = navigator.mediaDevices;
    const denial = await media.getUserMedia({ video: true }).then(() => "allowed", (error: DOMException) => error.name);
    const display = await media.getDisplayMedia({ video: true }).then(() => "allowed", (error: DOMException) => error.name);
    if (!syntheticTrack) return { denial, display, track: "skipped", stops: window.interviewMediaHarness.stops };
    window.interviewMediaHarness.mode = "synthetic";
    let track = "missing";
    try {
      const stream = await media.getUserMedia({ video: true, audio: false });
      const sample = stream.getVideoTracks()[0];
      sample.stop();
      track = sample.readyState;
    } finally {
      window.interviewMediaHarness.mode = "deny";
    }
    return { denial, display, track, stops: window.interviewMediaHarness.stops };
  }, synthetic);
  expect(result).toEqual({ denial: "NotAllowedError", display: "NotAllowedError", track: synthetic ? "ended" : "skipped", stops: synthetic ? ["video"] : [] });
}

async function begin(page: Page) {
  await page.goto(base + "/mock-interview/setup");
  await page.getByRole("combobox", { name: "Questions" }).selectOption("3");
  await page.getByRole("button", { name: "Start practice" }).click();
  await expect(page.getByText("Question 1 of 3")).toBeVisible();
}

async function capture(page: Page, name: string) {
  if (process.env.MOCK_INTERVIEW_EVIDENCE !== "1") return;
  await page.screenshot({
    path: "../audit-output/mock-interview-phase-2/screenshots/" + name + ".png",
    animations: "disabled",
  });
}

test.describe("isolated Mock Interview", () => {
  test.describe.configure({ timeout: 90_000 });
  test("explicit device access, denial, disconnect and late stream cleanup", async () => {
    const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await isolate(context);
      const page = await context.newPage();
      await fixture(page);
      await preflight(page);
      await page.goto(base + "/mock-interview/setup");
      await expect(page.getByText("Camera: Disabled")).toBeVisible({ timeout: 20_000 });
      expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([]);
      await page.getByRole("button", { name: "Enable camera preview" }).click();
      await expect(page.getByText("Camera: Permission denied")).toBeVisible();
      await capture(page, "camera-denied");
      await page.evaluate(() => { window.interviewMediaHarness.mode = "synthetic"; });
      await page.getByRole("button", { name: "Enable microphone check" }).click();
      await expect(page.getByText("Microphone: Enabled")).toBeVisible();
      await page.getByRole("button", { name: "Stop microphone check" }).click();
      await page.getByRole("button", { name: "Enable camera preview" }).click();
      await expect(page.getByText("Camera: Preview active")).toBeVisible();
      await capture(page, "camera-synthetic-preview");
      await page.evaluate(() => window.interviewMediaHarness.disconnect?.());
      await expect(page.getByText("Camera: Device disconnected")).toBeVisible();
      await page.evaluate(() => { window.interviewMediaHarness.mode = "pending"; });
      await page.getByRole("button", { name: "Enable camera preview" }).click();
      await expect(page.getByText("Camera: Requesting permission…")).toBeVisible();
      await page.getByRole("link", { name: "Back to practice" }).click();
      await page.evaluate(() => window.interviewMediaHarness.release?.());
      await expect.poll(() => page.evaluate(() => window.interviewMediaHarness.stops)).toEqual(["audio", "video", "video"]);
      expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([
        { video: true, audio: false }, { video: false, audio: true }, { video: true, audio: false }, { video: true, audio: false },
      ]);
    } finally {
      await browser.close();
    }
  });

  test("typed round, retained draft, speech and playback failure, and evidence report", async () => {
    const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await isolate(context);
      const page = await context.newPage();
      const countCommits = await fixture(page);
      await preflight(page);
      await begin(page);
      await page.getByRole("button", { name: "Accept answer and continue" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Enter an answer" })).toBeVisible();
      await capture(page, "blank-answer-validation");
      await page.getByRole("button", { name: "Play question" }).click();
      await expect(page.getByText("Question audio could not play.", { exact: false })).toBeVisible();
      await capture(page, "playback-blocked");
      await page.getByRole("button", { name: "Use speech input" }).click();
      await expect(page.getByText("Speech recognition lost its connection.", { exact: false })).toBeVisible();
      await capture(page, "speech-network-failure");
      await page.getByRole("textbox", { name: "Your answer" }).fill("First answer 你好 🐈");
      await page.evaluate((key) => {
        const draft = JSON.parse(sessionStorage.getItem(key)!);
        draft.setup.camera_enabled = draft.setup.microphone_enabled = true;
        sessionStorage.setItem(key, JSON.stringify(draft));
      }, draftKey);
      await page.reload();
      await expect(page.getByRole("textbox", { name: "Your answer" })).toHaveValue("First answer 你好 🐈");
      expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([]);
      await page.getByRole("button", { name: "Leave round" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await capture(page, "leave-dialog");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Leave round" })).toBeFocused();
      await page.getByRole("button", { name: "Leave round" }).click();
      await page.getByRole("button", { name: "Leave and keep draft" }).click();
      await page.getByRole("link", { name: "Resume local draft" }).click();
      await expect(page.getByRole("textbox", { name: "Your answer" })).toHaveValue("First answer 你好 🐈");
      await page.getByRole("button", { name: "Accept answer and continue" }).click();
      await expect(page.getByText("Question 2 of 3")).toBeVisible();
      await page.getByRole("textbox", { name: "Your answer" }).fill("Second answer");
      await page.getByRole("button", { name: "Accept answer and continue" }).click();
      await page.getByRole("textbox", { name: "Your answer" }).fill("Third answer");
      await page.getByRole("button", { name: "Accept final answer" }).click();
      await page.getByRole("button", { name: "Save and review answers" }).click();
      await expect(page.getByRole("heading", { name: "Assessment unavailable" })).toBeVisible();
      await expect(page.getByText("First answer 你好 🐈")).toBeVisible();
      expect(countCommits()).toBe(1);
      if (process.env.MARKED_TRANSCRIPT === "1") {
        for (const theme of ["light", "dark"]) {
          await page.evaluate(value => localStorage.setItem("career-copilot-theme", value), theme);
          await page.reload();
          await expect(page.locator(".mi-answer-block").first()).toBeVisible();
          for (const [width, height] of [[320,568],[390,844],[768,1024],[1440,900],[1920,1080]]) {
            await page.setViewportSize({width, height});
            await page.screenshot({path: `../audit-output/marked-transcript/${theme}-${width}.png`});
          }
        }
      }
      await page.goto(base + "/mock-interview/report/" + legacyId);
      await expect(page.getByText("Historical overall score 0/100")).toBeVisible();
      await expect(page.getByText("historical model-generated guidance", { exact: false })).toBeVisible();
      await capture(page, "legacy-report");
    } finally {
      await browser.close();
    }
  });
});

test("responsive matrix captures real viewport and PNG dimensions", async ({ baseURL }, testInfo) => {
  test.skip(process.env.MOCK_INTERVIEW_MATRIX !== "1", "Run the optional Phase 2 capture matrix explicitly.");
  expect(baseURL).toBe(base);
  test.setTimeout(240_000);
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const output = resolve("..", "audit-output", "mock-interview-phase-2");
  await mkdir(resolve(output, "screenshots"), { recursive: true });
  const dimensions = [
    [320, 568], [360, 800], [375, 812], [390, 844], [430, 932],
    [768, 1024], [820, 1180], [1024, 768], [1280, 720], [1366, 768],
    [1440, 900], [1536, 864], [1920, 1080], [2560, 1440], [720, 450], [900, 450],
  ];
  const results: Record<string, unknown>[] = [];
  const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream"] });
  try {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce", colorScheme: theme as "light" | "dark" });
      await isolate(context);
      await context.addInitScript((scheme) => localStorage.setItem("career-copilot-theme", scheme), theme);
      const page = await context.newPage();
      await fixture(page);
      await preflight(page);
      const routeStates = [
        { name: "hub", url: "/mock-interview/practice", ready: "Structured practice" },
        { name: "preparation", url: "/mock-interview/preparation", ready: "Prepare from your resume" },
        { name: "setup", url: "/mock-interview/setup", ready: "Set up practice" },
        { name: "session", url: "", ready: "Your answer" },
        { name: "report", url: "/mock-interview/report/" + reportId, ready: "Assessment unavailable" },
      ];
      for (const state of routeStates) {
        try {
          if (state.url) await page.goto(base + state.url);
          else await begin(page);
          const target = state.name === "session"
            ? page.getByRole("textbox", { name: state.ready }) : page.getByRole("heading", { name: state.ready, exact: true });
          await target.waitFor();
          for (const [width, height] of dimensions) {
            await page.setViewportSize({ width, height });
            const browserState = await page.evaluate(() => {
              const doc = document.documentElement;
              const root = document.querySelector("#root");
              const workspace = document.querySelector(".wb-main") || document.querySelector("main");
              return {
                width: innerWidth, height: innerHeight, clientWidth: doc.clientWidth,
                docWidth: doc.scrollWidth, scrollHeight: doc.scrollHeight,
                bodyBackground: getComputedStyle(document.body).backgroundColor,
                rootBackground: root ? getComputedStyle(root).backgroundColor : null,
                mainBackground: workspace ? getComputedStyle(workspace).backgroundColor : null,
                mediaRequests: window.interviewMediaHarness.requests.length,
              };
            });
            const box = await target.boundingBox();
            let screenshot: { path: string; width: number; height: number } | null = null;
            if (width === 320 || width === 1440) {
              const path = "screenshots/" + state.name + "-" + theme + "-" + width + "x" + height + ".png";
              const png = await page.screenshot({ path: resolve(output, path), animations: "disabled" });
              screenshot = { path, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
            }
            results.push({
              state: state.name, theme, expected: [width, height], ...browserState, target: box, screenshot,
              ok: browserState.width === width && browserState.height === height
                && browserState.docWidth <= browserState.clientWidth && browserState.mediaRequests === 0
                && box !== null && box.width > 0 && box.height > 0
                && (!screenshot || (screenshot.width === width && screenshot.height === height)),
            });
          }
        } catch (error) {
          results.push({ state: state.name, theme, ok: false, error: String(error).slice(0, 500) });
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    const json = JSON.stringify(results, null, 2);
    await mkdir(resolve(output, "diagnostics"), { recursive: true });
    await writeFile(resolve(output, "diagnostics", "responsive-matrix.json"), json);
    await testInfo.attach("responsive-matrix", { body: json, contentType: "application/json" });
  }
  expect(results.filter((row) => row.ok)).toHaveLength(160);
});

for (const engine of [firefox, webkit]) {
  test("isolated denial, keyboard and typed recovery in " + engine.name(), async () => {
    test.skip(process.env.MOCK_INTERVIEW_COMPATIBILITY !== "1", "Run the optional Firefox and WebKit checks explicitly.");
    test.setTimeout(90_000);
    const browser = await engine.launch({
      ...(engine === firefox ? { firefoxUserPrefs: { "media.navigator.streams.fake": true } } : {}),
    });
    try {
      const context = await browser.newContext({
        serviceWorkers: "block", viewport: { width: 390, height: 844 }, colorScheme: "dark",
      });
      await isolate(context, { unsupportedSpeech: true });
      const page = await context.newPage();
      await fixture(page);
      await preflight(page, false);
      await page.goto(base + "/mock-interview/setup");
      await expect(page.getByText("Camera: Disabled")).toBeVisible({ timeout: 20_000 });
      expect(await page.evaluate(() => window.interviewMediaHarness.requests)).toEqual([]);
      await page.getByRole("button", { name: "Enable camera preview" }).press("Enter");
      await expect(page.getByText("Camera: Permission denied")).toBeVisible();
      await page.getByRole("combobox", { name: "Questions" }).selectOption("3");
      await page.getByRole("button", { name: "Start practice" }).press("Enter");
      await expect(page.getByText("Question 1 of 3")).toBeVisible();
      await page.getByRole("button", { name: "Use speech input" }).press("Enter");
      await expect(page.getByText("This browser does not support speech recognition.", { exact: false })).toBeVisible();
      await page.getByRole("textbox", { name: "Your answer" }).fill("A retained draft");
      await page.reload();
      await expect(page.getByRole("textbox", { name: "Your answer" })).toHaveValue("A retained draft");
      await page.getByRole("button", { name: "Leave round" }).press("Enter");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await page.goto(base + "/mock-interview/report/" + reportId);
      await expect(page.getByRole("heading", { name: "Assessment unavailable" })).toBeVisible();
    } finally {
      await browser.close();
    }
  });
}
