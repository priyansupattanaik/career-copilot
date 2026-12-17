import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";

const stage = process.argv[2];
if (!/^[a-z0-9-]+$/.test(stage)) throw new Error("Choose a new capture name");
const out = "../audit-output/marked-" + stage;
mkdirSync(out);
const origin = "http://127.0.0.1:3191";
const server = await createServer({ server: { host: "127.0.0.1", port: 3191, strictPort: true }, logLevel: "silent" });
await server.listen();
const browser = await chromium.launch();
const checks = [];

// Test-only replay of the landing example. No invented historical score or source revision.
const lines = ["Built Python services for document processing.", "Implemented FastAPI endpoints for search.", "Implemented a RAG workflow for internal knowledge search."];
const terms = ["Python", "FastAPI", "RAG", "Docker"];
const evidence = terms.map((term, i) => ({
  id: "sample-" + i, analysis_id: "sample", requirement_text: term,
  match_status: lines[i] ? "strong_match" : "not_found",
  requirement_type: "required", resume_evidence_text: lines[i],
}));
const report = {
  id: "sample", status: "completed", created_at: "2026-11-02T00:00:00Z",
  resume: { title: "Sample resume" }, job_description: { role_title: "AI Engineer" },
  summary: { total: terms.length, critical_missing: ["Docker"] },
  parsed_inputs: { resume: { structured_content: { sections: { experience: lines.slice(0, 2), projects: lines.slice(2) } } } },
};

async function capture(name, path, theme) {
  const page = await browser.newPage({ colorScheme: theme, viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("requestfailed", request => console.log("Failed", new URL(request.url()).pathname, request.failure()?.errorText));
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/health/live")) return route.fulfill({ json: { status: "ok" } });
    if (url.pathname.endsWith("/me/bootstrap")) return route.fulfill({ json: { profile: { full_name: "Synthetic Candidate" }, workspace: {}, counts: {} } });
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { user: { id: "synthetic-test-marker" } } });
    if (url.pathname.endsWith("/sample/evidence")) return route.fulfill({ json: evidence });
    if (url.pathname.endsWith("/sample")) return route.fulfill({ json: report });
    return route.abort();
  });
  await page.addInitScript(({ theme, name }) => {
    localStorage.setItem("career-copilot-theme", theme);
    if (name === "report") localStorage.setItem("career_copilot_access_token", "synthetic-test-marker");
    else if (name !== "landing") document.cookie = "career_copilot_demo=1; path=/";
  }, { name, theme });
  await page.goto(origin + path);
  await page.locator("h1").first().waitFor();
  if (name === "report") await page.locator("[data-report-id=sample]").waitFor();
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(650);
    const file = [name, theme, width].join("-");
    await page.screenshot({ path: out + "/" + file + ".png" });
    if (name === "landing" && stage !== "original") {
      const toggle = page.getByRole("button", { name: "Check the match" });
      await toggle.click();
      await page.waitForTimeout(520);
      await page.screenshot({ path: out + "/" + file + "-checked.png" });
      await page.getByRole("button", { name: "Clear marks" }).click();
    }
    checks.push({ file, errors: [...errors], ...await page.evaluate(() => ({
      title: document.querySelector("h1").innerText, theme: document.documentElement.dataset.theme,
      overflow: document.documentElement.scrollWidth - innerWidth,
      marks: document.querySelectorAll("mark").length,
    })) });
  }
  await page.close();
}
try {
  for (const [name, path] of Object.entries({ landing: "/", today: "/dashboard", report: "/resume-analysis/report/sample", legacy: "/resume-analysis/report/demo-ats-1" })) {
    await Promise.all(["light", "dark"].map(theme => capture(name, path, theme)));
  }
  writeFileSync(out + "/checks.json", JSON.stringify(checks, null, 2));
  console.log(checks);
} finally {
  await browser.close();
  await server.close();
}
