import { chromium, firefox, webkit } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(await readFile(process.env.RC_MANIFEST, "utf8"));
const origin = process.env.RC_PREVIEW;
const dir = path.join(root, "audit-output", "career-copilot-modern-release-candidate");
await mkdir(path.join(dir, "screenshots", "browsers"), { recursive: true });
const routes = ["/dashboard", "/resume-analysis", "/mock-interview", "/jobs", "/learning", "/community", "/settings/profile"];
const launches = [
  ["chromium", () => chromium.launch()],
  ["edge", () => chromium.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" })],
  ["firefox", () => firefox.launch()],
  ["webkit", () => webkit.launch()],
];
const rows = [];
for (const [name, launch] of launches) {
  let browser;
  try {
    browser = await launch();
  } catch (error) {
    rows.push({ name, result: "BLOCKED_EXTERNAL", detail: String(error).slice(0, 300) });
    console.log("BLOCKED", name);
    continue;
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  await context.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), manifest.token_a);
  const page = await context.newPage();
  const version = browser.version();
  for (const route of routes) {
    const record = { name, version, route, result: "FAILED", detail: "" };
    try {
      await page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 20000 });
      const heading = page.locator("main h1, main h2").first();
      await heading.waitFor({ timeout: 12000 });
      record.detail = `${page.url()} | ${await heading.innerText()}`;
      if (route === "/jobs") {
        await page.getByText("Search role, company or skill").first().click();
        await page.locator("#jobs-search").fill("backend");
        record.detail += " | search filled";
      }
      if (route === "/community") {
        const search = page.locator("input[type=search], input[type=text]").first();
        if (await search.count()) await search.fill("grace");
      }
      await page.screenshot({ path: path.join(dir, "screenshots", "browsers", `${name}-${route.replace(/\//g, "_") || "home"}.png`), animations: "disabled" });
      record.result = page.url().includes("/sign-in") ? "FAILED" : "PASSED";
    } catch (error) {
      record.detail = String(error).slice(0, 300);
    }
    rows.push(record);
    console.log(record.result, name, route);
  }
  await browser.close();
}
await writeFile(path.join(dir, "browser-matrix.json"), JSON.stringify(rows, null, 2));
if (rows.some(row => row.result === "FAILED")) process.exitCode = 1;
