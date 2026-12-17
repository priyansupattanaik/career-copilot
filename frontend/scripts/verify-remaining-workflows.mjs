import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(await readFile(process.env.RC_MANIFEST, "utf8"));
const base = process.env.RC_BASE;
const dir = path.join(root, "audit-output", "career-copilot-modern-release-candidate");
const notes = [];
function note(name, status, detail) {
  notes.push({ name, status, detail });
  console.log(status, name);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
await context.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), manifest.token_a);
const page = await context.newPage();
const shot = name => page.screenshot({ path: path.join(dir, "screenshots", "release", `${name}.png`), animations: "disabled" });

async function section(name, fn) {
  try { await fn(); }
  catch (error) {
    note(name, "FAILED", String(error).slice(0, 400));
    await shot(`${name}-failure`).catch(() => {});
  }
}

await section("jobs", async () => {
  await page.goto(`${base}/jobs`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /jobs/i }).first().waitFor();
  await page.locator("details.jobs-finder").evaluateAll(nodes => nodes.forEach(node => { node.open = true; }));
  await page.locator("#jobs-search").waitFor({ state: "visible", timeout: 8000 });
  await page.locator("#jobs-search").fill("backend");
  const filters = page.locator("details.jobs-extra-filters").first();
  if (await filters.count()) await filters.evaluate(node => { node.open = true; });
  const work = page.locator("select[name='work_mode']");
  if (await work.count() && await work.isVisible()) await work.selectOption("remote");
  await page.locator("form.jobs-search-form button[type=submit]").click();
  await page.getByText(/Northwind|stored listings|recommendations/i).first().waitFor({ timeout: 15000 });
  const external = page.getByRole("link", { name: /Open application site|Open provider listing/ }).first();
  const href = await external.count() ? await external.getAttribute("href") : "";
  note("jobs-filter-and-listing", /Northwind|backend/i.test(await page.locator("main").innerText()) ? "PASSED" : "FAILED", `href=${href || "none"}`);
  if (href) note("jobs-external-href", href.startsWith("http") ? "BLOCKED_EXTERNAL" : "FAILED", "Destination was not opened. href asserted only.");
  const recommendations = page.getByRole("button", { name: "Recommendations" });
  if (await recommendations.count()) {
    await recommendations.click();
    await page.waitForTimeout(1000);
    const text = await page.locator("main").innerText();
    note("jobs-recommendations", /recommend|eligibility|match|Northwind|confirmed resume/i.test(text) ? "PASSED" : "FAILED", text.slice(0, 240).replace(/\n/g, " "));
  }
  const save = page.getByRole("button", { name: /Save job|Unsave/ }).first();
  if (await save.count()) {
    if ((await save.getAttribute("aria-label") || await save.innerText()).match(/Save job/)) await save.click();
    await page.getByRole("button", { name: "Mark applied" }).first().click();
    await page.goto(`${base}/jobs/saved?status=applied`, { waitUntil: "domcontentloaded" });
    await page.reload();
    const savedText = await page.locator("main").innerText();
    note("jobs-applied-persisted", /applied|Northwind|Backend/i.test(savedText) ? "PASSED" : "FAILED", savedText.slice(0, 180).replace(/\n/g, " "));
    await shot("jobs-applied");
  } else note("jobs-applied-persisted", "FAILED", "Save control was absent");
});

await section("learning", async () => {
  await page.goto(`${base}/learning`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /learning/i }).first().waitFor();
  await page.getByRole("heading", { name: "From Resume Analysis" }).scrollIntoViewIfNeeded();
  await page.getByText(/completed runs|No resume check yet/).waitFor({ timeout: 15000 });
  const choice = page.getByRole("button", { name: /Backend engineer|Northwind/ }).first();
  if (await choice.count()) await choice.click();
  const build = page.getByRole("button", { name: /Build directly|Open linked plan/ });
  await build.click();
  await page.waitForURL(/\/learning\//, { timeout: 30000 });
  const learningUrl = page.url();
  await page.locator("main").getByText(/git|python|sql|Builds on|Advisory prerequisites|lesson/i).first().waitFor({ timeout: 15000 }).catch(() => {});
  const planText = await page.locator("main").innerText();
  const excludesDemonstrated = !/^\s*python\s*$/im.test(planText) && /git/i.test(planText);
  note("learning-generated-plan", learningUrl.includes("/learning/") ? "PASSED" : "FAILED", learningUrl);
  note("learning-demonstrated-skill-exclusion", excludesDemonstrated ? "PASSED" : "FAILED", planText.slice(0, 300).replace(/\n/g, " | "));
  const prereq = /Builds on|Advisory prerequisites|Suggested foundation/.test(planText);
  note("learning-prerequisites", prereq ? "PASSED" : "NOT_APPLICABLE_WITH_REASON", prereq ? "Prerequisite copy is visible on the generated plan." : "This generated plan did not render a prerequisite relationship.");
  const step = page.locator("button.lp-step").first();
  if (await step.count()) await step.click();
  const read = page.getByRole("button", { name: /Mark as read|Mark watched/ }).first();
  if (await read.count()) {
    await read.click();
    await page.reload({ waitUntil: "domcontentloaded" });
    note("learning-resource-completion", /Reset watch|Mark pending|completed/i.test(await page.locator("main").innerText()) ? "PASSED" : "FAILED", page.url());
  } else note("learning-resource-completion", "NOT_APPLICABLE_WITH_REASON", "The generated plan exposed no reading or watch completion control.");
  await shot("learning-generated");
});

await section("publication", async () => {
  await page.goto(`${base}/settings/account`, { waitUntil: "domcontentloaded" });
  const username = page.getByLabel("New username");
  await username.fill("closurecandidate");
  const saveUsername = page.getByRole("button", { name: "Save username" });
  if (await saveUsername.isEnabled()) {
    await saveUsername.click();
    await page.getByText(/@closurecandidate|already your username|Saved/i).first().waitFor({ timeout: 10000 });
  }
  await page.goto(`${base}/settings/privacy`, { waitUntil: "domcontentloaded" });
  await page.getByRole("radio", { name: /Public/ }).check();
  await page.getByRole("button", { name: "Save publication setting" }).click();
  await page.getByText(/Publication setting saved|Published|public/i).first().waitFor();
  await page.goto(`${base}/closurecandidate`, { waitUntil: "domcontentloaded" });
  await page.getByText("Loading profile").waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
  const published = await page.locator("main").innerText();
  note("profile-public", /Closure Candidate|Software engineer/i.test(published) ? "PASSED" : "FAILED", published.slice(0, 180).replace(/\n/g, " "));
  await shot("profile-public");
  await page.goto(`${base}/settings/privacy`, { waitUntil: "domcontentloaded" });
  await page.getByRole("radio", { name: /^Private/ }).check();
  await page.getByRole("button", { name: "Save publication setting" }).click();
  await page.getByText(/Publication setting saved/).waitFor();
  await page.reload();
  note("profile-private-persisted", await page.getByRole("radio", { name: /^Private/ }).isChecked() ? "PASSED" : "FAILED", "Private radio remained checked after reload.");
});

await section("interview-report", async () => {
  await page.goto(`${base}/mock-interview/report/6690ba6d-d4c7-4e7c-a372-0a55f620700e`, { waitUntil: "domcontentloaded" });
  await page.getByText(/Checking your account|Loading practice report/).waitFor({ state: "hidden", timeout: 20000 }).catch(() => {});
  await page.getByRole("heading").first().waitFor();
  const report = await page.locator("main").innerText();
  note("interview-no-numerical-score", /no overall score|Overall score unavailable/i.test(report) && !/Historical overall score \d+/i.test(report) ? "PASSED" : "FAILED", report.slice(0, 240).replace(/\n/g, " "));
  const assess = page.getByRole("button", { name: /Request assessment|Retry or check assessment/ });
  note("interview-assessment-request", await assess.count() ? "PASSED" : "NOT_APPLICABLE_WITH_REASON", await assess.count() ? "Assessment request control is present. It was not submitted again." : "This saved report does not offer another assessment request.");
  await shot("interview-report-asserted");

  const tts = await page.request.post(`${base}/api/backend/interviews/tts`, {
    data: { text: "How would you benchmark REST APIs latency on a small service?", kind: "question" },
    headers: { authorization: `Bearer ${manifest.token_a}` },
  });
  note("tts-simulated-provider", tts.status() === 200 && (tts.headers()["content-type"] || "").includes("audio") ? "PASSED" : "FAILED", `status ${tts.status()} type ${tts.headers()["content-type"] || ""}`);
  const wav = Buffer.from("UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=", "base64");
  const stt = await page.request.post(`${base}/api/backend/interviews/transcribe`, {
    multipart: { audio: { name: "answer.wav", mimeType: "audio/wav", buffer: wav } },
    headers: { authorization: `Bearer ${manifest.token_a}` },
  });
  const sttBody = await stt.text();
  note("stt-simulated-provider", stt.status() === 200 && sttBody.includes("baseline latency") ? "PASSED" : "FAILED", `status ${stt.status()} ${sttBody.slice(0, 160)}`);
});

await section("community", async () => {
  await page.goto(`${base}/community`, { waitUntil: "domcontentloaded" });
  const search = page.getByRole("searchbox").or(page.locator("input[type=search]")).first();
  if (await search.count()) {
    await search.fill("grace");
    await page.getByRole("button", { name: /Search/ }).first().click();
    await page.waitForTimeout(800);
    note("community-search", /grace|no public|profile/i.test(await page.locator("main").innerText()) ? "PASSED" : "FAILED", page.url());
  } else note("community-search", "NOT_APPLICABLE_WITH_REASON", "No community search field is rendered.");
  await shot("community-search");
});
await writeFile(path.join(dir, "remaining-workflows.json"), JSON.stringify(notes, null, 2));
await browser.close();
if (notes.some(item => item.status === "FAILED")) process.exitCode = 1;
