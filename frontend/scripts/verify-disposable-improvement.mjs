import { chromium, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import http from "node:http";

const [manifest, base, directory] = process.argv.slice(2);
const output = path.resolve(directory);
const preview = new URL(base);
const stack = JSON.parse(await readFile(manifest, "utf8"));
const api = new URL(stack.uvicorn);
if ([preview, api].some((url) => url.protocol !== "http:" || url.hostname !== "127.0.0.1")) {
  throw new Error("Disposable loopback endpoints required");
}
const screens = path.join(output, "screens");
await mkdir(screens, { recursive: true });

// Serve the built app and route /api/backend and /api/v1 to the loopback API.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, preview);
  const isApi = /^\/api\/(backend|v1)\//.test(url.pathname);
  const upstream = isApi ? api : preview;
  const forwarded = http.request(
    {
      host: upstream.hostname,
      port: upstream.port,
      method: req.method,
      path: url.pathname.replace(/^\/api\/backend/, "/api/v1") + url.search,
      headers: req.headers,
    },
    (response) => {
      res.writeHead(response.statusCode, {
        ...response.headers,
        "content-security-policy": "connect-src 'self'; form-action 'self'; frame-src 'none'",
      });
      response.pipe(res);
    },
  );
  forwarded.on("error", () => {
    res.writeHead(502);
    res.end();
  });
  req.pipe(forwarded);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const local = new URL("http://127.0.0.1:" + server.address().port);
const apiOrigin = api.origin + "/api/v1";
const ownerHeaders = { Authorization: "Bearer " + stack.token_a };
const otherHeaders = { Authorization: "Bearer " + stack.token_b };
const results = { stages: [], apiFailures: [], failures: [] };
let exitCode = 0;

async function stage(name, fn) {
  try {
    await fn();
    results.stages.push(name);
  } catch (error) {
    exitCode = 1;
    results.failures.push({ stage: name, error: String(error).slice(0, 2000) });
    throw error;
  }
}

const browser = await chromium.launch();
try {
  const seedContext = await browser.newContext({ serviceWorkers: "block" });
  const request = seedContext.request;

  // Seed a completed analysis from the synthetic DOCX fixture.
  const fixture = readFileSync(path.join(output, "resume-fixtures", "sample.docx"));
  let analysisId = "";
  let versionId = "";
  let jobId = "";
  let score = null;
  await stage("seed-completed-analysis", async () => {
    const upload = await request.post(apiOrigin + "/resumes", {
      headers: ownerHeaders,
      multipart: {
        title: "Synthetic Improvement Resume",
        file: {
          name: "sample.docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buffer: fixture,
        },
      },
    });
    expect(upload.status()).toBe(201);
    const uploadBody = await upload.json();
    versionId = uploadBody.version?.id || uploadBody.versions?.[0]?.id;
    expect(versionId).toBeTruthy();
    const confirmResume = await request.post(`${apiOrigin}/resume-versions/${versionId}/confirm`, {
      headers: ownerHeaders,
      data: {},
    });
    expect([200, 201]).toContain(confirmResume.status());

    const jd = await request.post(apiOrigin + "/job-descriptions", {
      headers: ownerHeaders,
      data: {
        title: "Software Engineer",
        role_title: "Software Engineer",
        company: "Synthetic Corp",
        raw_text:
          "Software Engineer. Build and maintain Python data services and SQL queries. Required skills include Python, SQL and Git. Write automated integration tests and document technical decisions.",
      },
    });
    expect([200, 201]).toContain(jd.status());
    jobId = (await jd.json()).id;
    const confirmJd = await request.post(`${apiOrigin}/job-descriptions/${jobId}/confirm`, {
      headers: ownerHeaders,
      data: {},
    });
    expect([200, 201]).toContain(confirmJd.status());

    const created = await request.post(apiOrigin + "/ats-analyses", {
      headers: ownerHeaders,
      data: { resume_version_id: versionId, job_description_id: jobId },
    });
    expect([200, 201]).toContain(created.status());
    let analysis = await created.json();
    analysisId = analysis.id;
    const deadline = Date.now() + 35000;
    while (analysis.status !== "completed" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const polled = await request.get(`${apiOrigin}/ats-analyses/${analysisId}`, { headers: ownerHeaders });
      expect(polled.status()).toBe(200);
      analysis = await polled.json();
    }
    expect(analysis.status).toBe("completed");
    score = analysis.overall_score;
    results.seed = { analysisId, versionId, jobId, score };
  });

  const context = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  context.on("page", (extra) => {
    if (extra !== context.pages()[0]) extra.close().catch(() => {});
  });
  await context.addInitScript((token) => localStorage.setItem("career_copilot_access_token", token), stack.token_a);
  const page = await context.newPage();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/") && response.status() >= 400) {
      results.apiFailures.push({ path: url.pathname, status: response.status() });
    }
  });

  let run = null;
  let suggestions = [];
  await stage("open-report-and-start-improvement", async () => {
    await page.goto(new URL(`/resume-analysis/report/${analysisId}`, local).href, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Analysis report" })).toBeVisible({ timeout: 30000 });
    const improveLink = page.getByRole("link", { name: /Improve resume/ });
    await expect(improveLink).toBeVisible();
    await page.screenshot({ path: path.join(screens, "improvement-01-report-entry.png"), fullPage: true });
    await improveLink.click();
    await expect(page).toHaveURL(new RegExp(`/resume-analysis/report/${analysisId}/improve$`));
    await expect(page.getByRole("heading", { level: 1, name: /Strengthen your resume/ })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("Confirmed source")).toBeVisible();
    const boxes = page.locator(".ri-sections input[type=checkbox]");
    const checked = await page.locator(".ri-sections input:checked").count();
    expect(await boxes.count()).toBeGreaterThanOrEqual(1);
    expect(checked).toBeGreaterThanOrEqual(1);
    expect(checked).toBeLessThanOrEqual(4);
    await page.screenshot({ path: path.join(screens, "improvement-02-select.png"), fullPage: true });

    const responsePromise = page.waitForResponse(
      (response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/resume-improvements"),
      { timeout: 45000 },
    );
    await page.getByRole("button", { name: "Start resume improvement" }).click();
    await expect(page.getByRole("button", { name: "Preparing suggestions…" })).toBeVisible();
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    const body = await response.json();
    run = body.run;
    suggestions = body.suggestions || [];
    expect(suggestions.length).toBeGreaterThanOrEqual(1);
    await expect(page.locator(".ri-suggestion").first()).toBeVisible({ timeout: 30000 });
    expect(await page.locator(".ri-suggestion").count()).toBe(suggestions.length);
    const firstCard = page.locator(".ri-suggestion").first();
    await expect(firstCard.getByRole("heading", { name: "Original" })).toBeVisible();
    await expect(firstCard.getByRole("heading", { name: "Proposed" })).toBeVisible();
    await expect(firstCard.getByText("Why this change")).toBeVisible();
    await expect(firstCard.getByText("Supporting evidence")).toBeVisible();
    await page.screenshot({ path: path.join(screens, "improvement-03-suggestions.png"), fullPage: true });
  });

  await stage("accept-and-reject-suggestions", async () => {
    const acceptResponse = page.waitForResponse(
      (response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.includes("/resume-suggestions/"),
    );
    await page.getByRole("button", { name: "Accept suggestion 1" }).click();
    expect((await acceptResponse).status()).toBe(200);
    await expect(page.locator('.ri-suggestion[data-decision="accepted"]')).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Accepted modifications (1)" })).toBeVisible();

    if (suggestions.length >= 2) {
      const rejectResponse = page.waitForResponse(
        (response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.includes("/resume-suggestions/"),
      );
      await page.getByRole("button", { name: "Reject suggestion 2" }).click();
      expect((await rejectResponse).status()).toBe(200);
      await expect(page.locator('.ri-suggestion[data-decision="rejected"]')).toHaveCount(1);
    }
    await page.screenshot({ path: path.join(screens, "improvement-04-decisions.png"), fullPage: true });
  });

  let newVersionId = "";
  let exportsEvidence = {};
  let crossAccount = {};
  await stage("apply-compare-and-verify-persistence", async () => {
    const applyResponse = page.waitForResponse(
      (response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/apply"),
      { timeout: 45000 },
    );
    await page.getByRole("button", { name: /Apply 1 accepted|Apply .* accepted/ }).click();
    const applied = await applyResponse;
    expect(applied.status()).toBe(201);
    const appliedBody = await applied.json();
    newVersionId = appliedBody.resume_version?.id;
    expect(newVersionId).toBeTruthy();
    expect(newVersionId).not.toBe(versionId);
    await expect(page.getByText(/New version \d+ created/)).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Compare and download" })).toBeVisible();
    await expect(page.locator(".ri-diff-row").first()).toBeVisible({ timeout: 30000 });
    const diffRows = await page.locator(".ri-diff-row").count();
    expect(diffRows).toBeGreaterThanOrEqual(1);
    await page.screenshot({ path: path.join(screens, "improvement-05-comparison.png"), fullPage: true });
    results.comparison = { changedRows: diffRows };

    const original = await request.get(`${apiOrigin}/resume-versions/${versionId}`, { headers: ownerHeaders });
    expect(original.status()).toBe(200);
    const originalBody = await original.json();
    const created = await request.get(`${apiOrigin}/resume-versions/${newVersionId}`, { headers: ownerHeaders });
    expect(created.status()).toBe(200);
    const createdBody = await created.json();
    expect(createdBody.version_number).toBe(originalBody.version_number + 1);
    expect(createdBody.created_from_version_id).toBe(versionId);
    const compare = await request.get(
      `${apiOrigin}/resume-comparisons?source_version_id=${versionId}&target_version_id=${newVersionId}`,
      { headers: ownerHeaders },
    );
    expect(compare.status()).toBe(200);
    const compareBody = await compare.json();
    expect((compareBody.changes || []).some((row) => row.status !== "unchanged")).toBe(true);
    const analysisAfter = await request.get(`${apiOrigin}/ats-analyses/${analysisId}`, { headers: ownerHeaders });
    expect(analysisAfter.status()).toBe(200);
    expect((await analysisAfter.json()).overall_score).toBe(score);
    const runRead = await request.get(`${apiOrigin}/resume-improvements/${run.id}`, { headers: ownerHeaders });
    expect(runRead.status()).toBe(200);

    const crossRun = await request.get(`${apiOrigin}/resume-improvements/${run.id}`, { headers: otherHeaders });
    const crossVersion = await request.get(`${apiOrigin}/resume-versions/${newVersionId}`, { headers: otherHeaders });
    const crossApply = await request.post(`${apiOrigin}/resume-improvements/${run.id}/apply`, {
      headers: otherHeaders,
      data: { apply_mode: "new_version" },
    });
    crossAccount = {
      run: crossRun.status(),
      version: crossVersion.status(),
      apply: crossApply.status(),
    };
    expect([403, 404]).toContain(crossRun.status());
    expect([403, 404]).toContain(crossVersion.status());
    expect([403, 404]).toContain(crossApply.status());
    results.persistence = {
      originalVersionPreserved: true,
      originalScorePreserved: true,
      newVersionNumber: createdBody.version_number,
      changedRows: (compareBody.changes || []).filter((row) => row.status !== "unchanged").length,
      crossAccount,
    };

    for (const format of ["pdf", "docx"]) {
      const exportPromise = page.waitForResponse(
        (response) => response.request().method() === "POST" && new URL(response.url()).pathname.includes(`/resume-versions/${newVersionId}/exports`),
      );
      await page.getByRole("button", { name: `Download ${format.toUpperCase()}` }).click();
      const exported = await exportPromise;
      expect(exported.status()).toBe(201);
      const exportId = (await exported.json()).id;
      const savedLink = page.getByRole("link", { name: new RegExp(`Open saved ${format.toUpperCase()}`) });
      await expect(savedLink).toBeVisible();
      const href = await savedLink.getAttribute("href");
      expect(href).toBeTruthy();
      const absolute = new URL(href, local.origin).href;
      const download = await request.get(absolute);
      expect(download.status()).toBe(200);
      const bytes = await download.body();
      const magic = format === "pdf" ? bytes.subarray(0, 5).toString("latin1") : bytes.subarray(0, 2).toString("latin1");
      expect(format === "pdf" ? magic.startsWith("%PDF-") : magic === "PK").toBe(true);
      expect(bytes.length).toBeGreaterThan(500);
      exportsEvidence[format] = { exportId, status: 201, download: download.status(), bytes: bytes.length, magic };
    }
    results.exports = exportsEvidence;
  });

  await stage("return-to-history", async () => {
    await page.getByRole("link", { name: "Back to resume history" }).click();
    await expect(page).toHaveURL(/\/resume-analysis$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: path.join(screens, "improvement-06-history.png"), fullPage: true });
  });

  await stage("unavailable-state-and-mobile-layout", async () => {
    await page.goto(new URL("/resume-analysis/report/00000000-0000-0000-0000-000000000000/improve", local).href, {
      waitUntil: "networkidle",
    });
    await expect(page.getByRole("heading", { level: 1, name: "Resume improvement unavailable" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("couldn't find");
    await page.screenshot({ path: path.join(screens, "improvement-07-unavailable.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL(`/resume-analysis/report/${analysisId}/improve`, local).href, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: /Strengthen your resume/ })).toBeVisible({ timeout: 30000 });
    const mobileLayout = await page.evaluate(() => {
      const dock = document.querySelector(".workbench-bottom-bar");
      const dockRect = dock?.getBoundingClientRect();
      const pill = document.querySelector(".workbench-bottom-bar")?.getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        dockVisible: Boolean(dock && getComputedStyle(dock).display !== "none"),
        dockHeight: pill?.height ?? 0,
        dockBottomGap: dockRect ? window.innerHeight - dockRect.bottom : 0,
      };
    });
    expect(mobileLayout.overflow).toBeLessThanOrEqual(0);
    expect(mobileLayout.dockVisible).toBe(true);
    expect(mobileLayout.dockHeight).toBeGreaterThanOrEqual(64);
    results.mobileLayout = mobileLayout;
    await page.screenshot({ path: path.join(screens, "improvement-08-mobile-select.png"), fullPage: true });
  });

  await context.close();
  await seedContext.close();
} catch (error) {
  results.error = String(error).slice(0, 4000);
  console.error(results.failures);
} finally {
  await writeFile(path.join(output, "improvement-browser-results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ stages: results.stages, failures: results.failures, mobileLayout: results.mobileLayout, exports: results.exports, persistence: results.persistence, apiFailures: results.apiFailures }, null, 2));
  await browser.close();
  server.close();
}
process.exitCode = exitCode;
