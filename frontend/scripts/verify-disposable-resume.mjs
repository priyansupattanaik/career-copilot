import { chromium, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import http from "node:http";

const [manifest, base, directory] = process.argv.slice(2);
const output = path.resolve(directory);
const preview = new URL(base);
const stack = JSON.parse(await readFile(manifest, "utf8"));
const api = new URL(stack.uvicorn);
if ([preview, api].some(url => url.protocol !== "http:" || url.hostname !== "127.0.0.1")) {
  throw new Error("Disposable loopback endpoints required");
}
await mkdir(path.join(output, "resume-screens"), { recursive: true });
const server = http.createServer((req, res) => {
  const url = new URL(req.url, preview);
  const isApi = /^\/api\/(backend|v1)\//.test(url.pathname);
  const upstream = isApi ? api : preview;
  const forwarded = http.request({
    host: upstream.hostname, port: upstream.port, method: req.method,
    path: url.pathname.replace(/^\/api\/backend/, "/api/v1") + url.search, headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode, { ...response.headers,
      "content-security-policy": "connect-src 'self'; form-action 'self'; frame-src 'none'" });
    response.pipe(res);
  });
  forwarded.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(forwarded);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const local = new URL("http://127.0.0.1:" + server.address().port);
const browser = await chromium.launch();
const results = [];
try {
  for (const extension of ["pdf", "docx"]) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), stack.token_a);
    const failures = [];
    const page = await context.newPage();
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.pathname.startsWith("/api/") && response.status() >= 400)
        failures.push({ path: url.pathname, status: response.status() });
    });
    const result = { extension, stages: [], failures };
    results.push(result);
    try {
      await page.goto(new URL("/resume-analysis?tab=upload", local).href);
      await page.getByText("Upload new", { exact: true }).click();
      await page.getByLabel("Choose resume file").setInputFiles(path.join(output, "resume-fixtures", "sample." + extension));
      await page.getByLabel("Job description text").fill("Software Engineer. Build and maintain Python data services and SQL queries. Required skills include Python, SQL and Git. Write automated integration tests and document technical decisions.");
      await page.getByRole("button", { name: "Proceed to review" }).click();
      await expect(page.getByRole("heading", { name: "Check the extracted content" })).toBeVisible({ timeout: 35000 });
      await expect(page.getByText(/Python/i).first()).toBeVisible();
      await page.screenshot({ path: path.join(output, "resume-screens", extension + "-review.png"), fullPage: true });
      result.stages.push("upload-parse-review");
      await page.getByRole("checkbox", { name: /I reviewed both/ }).check();
      await page.getByRole("button", { name: "Confirm and compare" }).click();
      await expect(page).toHaveURL(/report\/[\w-]+$/, { timeout: 35000 });
      result.report = new URL(page.url()).pathname;
      const id = result.report.split("/").at(-1);
      const response = await context.request.get(new URL("/api/v1/ats-analyses/" + id, api).href, {
        headers: { Authorization: "Bearer " + stack.token_a },
      });
      expect(response.status()).toBe(200);
      const analysis = await response.json();
      expect(analysis.id).toBe(id);
      result.score = analysis.overall_score;
      expect(result.score).toBeGreaterThan(0);
      async function verifyScore() {
        const meter = page.getByRole("meter", { name: "Resume match" });
        await expect(meter).toBeVisible();
        expect(await meter.innerText()).toBe(result.score + "%");
        await expect(meter).toHaveAttribute("aria-valuenow", String(result.score));
        await expect(page.locator(".ra-final-score strong")).toHaveText(result.score + " / 100");
        await page.evaluate(() => document.fonts.ready.then(() => true));
      }
      await verifyScore();
      await page.screenshot({ path: path.join(output, "resume-screens", extension + "-report.png"), fullPage: true });
      result.stages.push("confirmed-and-compared");
      const tabs = page.getByRole("tab");
      for (const tab of await tabs.all()) {
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        result.stages.push("tab " + await tab.innerText());
      }
      await page.reload();
      await verifyScore();
      result.stages.push("report-reloaded");
    } catch (error) {
      result.error = String(error).slice(0, 1000);
      result.screen = (await page.locator("body").innerText()).slice(-1500);
      process.exitCode = 1;
    } finally {
      await writeFile(path.join(output, "resume-browser-results.json"), JSON.stringify(results, null, 2));
      console.log(extension, result.stages, result.failures, result.screen);
      await context.close();
    }
  }
  const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce" });
  await context.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), stack.token_a);
  const page = await context.newPage();
  const paths = api.origin + "/api/v1/learning-paths";
  const headers = { Authorization: "Bearer " + stack.token_a };
  const data = { mode: "learn_skill", skill_query: "docker", known_skills: ["python", "REST APIs"] };
  const previewPlan = await context.request.post(paths + "/preview", { headers, data });
  expect(previewPlan.status()).toBe(200);
  const commit = await context.request.post(paths + "/commit", { headers, data: {
    ...data, expected_proposal_fingerprint: (await previewPlan.json()).proposal_fingerprint, idempotency_key: "qualification-docker",
  } });
  expect(commit.status()).toBe(201);
  const plan = await commit.json();
  const url = paths + "/" + plan.id;
  const other = await context.request.get(url, { headers: { Authorization: "Bearer " + stack.token_b } });
  expect([403, 404]).toContain(other.status());
  await page.goto(local.origin + "/learning/" + plan.id);
  const step = page.locator("button.lp-step").first();
  await step.click();
  const checks = [];
  async function change(name, kind, expected, after) {
    const response = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes("/" + kind + "/"));
    await page.getByRole("button", { name, exact: true }).first().click();
    const saved = await response;
    expect(saved.status()).toBe(200);
    const id = new URL(saved.url()).pathname.split("/").at(-1);
    await page.reload();
    await step.click();
    await expect(page.getByRole("button", { name: after, exact: true }).first()).toBeVisible();
    const detail = await context.request.get(url, { headers });
    const pathData = await detail.json();
    const status = kind === "items" ? pathData.items.find(i => i.id === id)?.status
      : pathData.items.flatMap(i => i.learning_resources).find(r => r.id === id)?.watch_status;
    checks.push({ name, kind, id, status, progress: pathData.progress_percentage });
    await writeFile(path.join(output, "learning.json"), JSON.stringify(checks, null, 2));
    expect(status).toBe(expected);
    await page.screenshot({ path: path.join(output, "learning-" + checks.length + ".png"), fullPage: true });
  }
  await change("Mark as read", "resources", "completed", "Reset watch");
  await change("Reset watch", "resources", "not_started", "Mark as read");
  await change("Mark complete", "items", "completed", "Mark pending");
  await change("Mark pending", "items", "pending", "Mark complete");
  await context.close();
} finally {
  await browser.close();
  server.close();
}
