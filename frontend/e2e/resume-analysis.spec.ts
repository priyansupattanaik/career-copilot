import { atsFixture } from "../src/features/resume/__tests__/ats-v2-fixture";
import { expect, test, type Page } from "@playwright/test";

const stamp = "2026-11-02T00:00:00Z";
const version = { id: "version-fixture", version_number: 1, original_filename: "synthetic.pdf", created_at: stamp, extraction_status: "review_required", structured_content: { sections: { skills: ["Python"], projects: ["Built a synthetic service"] } } };
const resume = { id: "resume-fixture", title: "Synthetic resume", is_active: true, created_at: stamp, versions: [version], latest_version: version };
const jd = { id: "jd-fixture", role_title: "Synthetic developer role", title: "Synthetic developer role", extraction_status: "review_required", raw_text: "Required skills: Python and SQL for a synthetic test role.", structured_content: { sections: { requirements: ["Python and SQL"] } } };

function analysis(id: string) {
  return {
    id, status: "completed", created_at: stamp, overall_score: 0,
    resume_version_id: version.id, job_description_id: jd.id,
    resume, job_description: { ...jd, role_title: `Synthetic role ${id}` },
    score_breakdown: { algorithm_version: "evidence-keyword-coverage-v6-nemotron", keyword_coverage_score: 66.67, required_score: 100, preferred_score: 0, total_terms: 2, domain_gate: { decision: "REJECT" } },
    summary: { total: 2, critical_missing: [], preferred_missing: ["SQL"], report_status: "unavailable" },
    parsed_inputs: { resume: version, job_description: jd },
  };
}

function evidence(id: string) {
  return [
    { id: id + "-python", analysis_id: id, category: "keyword_coverage", rule_id: "exact_resume_quote_match_v3", match_status: "strong_match", requirement_type: "required", requirement_text: `Python for ${id}`, resume_evidence_text: "Built with Python", resume_section: "skills", resume_source_reference: { resume_version_id: version.id, matched_alias: "Python" }, job_description_source_reference: { job_description_id: jd.id, requirement: `Python for ${id}` }, score_contribution: 66.6667 },
    { id: id + "-sql", analysis_id: id, category: "keyword_coverage", rule_id: "exact_resume_quote_match_v3", match_status: "not_found", requirement_type: "preferred", requirement_text: "SQL " + "synthetic long requirement ".repeat(5), resume_source_reference: { resume_version_id: version.id }, job_description_source_reference: { job_description_id: jd.id, requirement: "SQL " + "synthetic long requirement ".repeat(5) }, score_contribution: 0 },
  ];
}

type FixtureOverrides = {
  saved?: boolean;
  resumeFailures?: number;
  jobFailures?: number;
  confirmationFailures?: number;
  missingVersion?: boolean;
  delay?: (id: string) => number;
  reportFailure?: (id: string) => number | undefined;
  evidenceFailure?: boolean;
};

async function fixture(page: Page, baseURL: string, options: FixtureOverrides = {}) {
  const calls = { resume: 0, job: 0, confirmResume: 0, confirmJd: 0, compare: [] as Record<string, string>[] };
  const origin = new URL(baseURL).origin;
  await page.addInitScript(() => {
    localStorage.setItem("career_copilot_access_token", "synthetic-test-marker");
    sessionStorage.removeItem("career_copilot_bootstrap_cache");
  });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return request.method() === "GET" ? route.continue() : route.abort();
    const path = url.pathname.replace(/^\/api\/(backend|v1)/, "");
    const method = request.method();
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status }).catch(() => {});
    const fail = (status: number, message: string) => reply({ error: { message, code: "fixture_error" } }, status);
    if (path.includes("/health")) return reply({ status: "ok" });
    if (path === "/me/bootstrap") return reply({ profile: { full_name: "Synthetic Candidate", profile_completion: 100 }, workspace: { has_confirmed_resume: options.saved, profile_completion: 100 }, counts: {} });
    if (path === "/resumes" && method === "GET") {
      const longVersion = { ...version, original_filename: `${"extremely-long-synthetic-filename-".repeat(6)}.pdf` };
      return reply(options.saved ? [{ ...resume, latest_version: longVersion }, { ...resume, id: "another-resume", title: "Second resume", is_active: false }] : []);
    }
    if (path === "/resumes" && method === "POST") {
      calls.resume++;
      if (calls.resume <= (options.resumeFailures ?? 0)) return fail(422, "Synthetic resume error.");
      return reply({ resume, version: { ...version, id: calls.resume > 1 ? `version-${calls.resume}` : version.id } }, 201);
    }
    if (path.startsWith("/resumes/") && method === "GET") {
      if (path.endsWith("/preview")) return reply({ resume, version, download_url: "data:application/pdf;base64,JVBERi0xLjQK" });
      return reply(resume);
    }
    if (path === "/job-descriptions" || path === "/job-descriptions/upload") {
      calls.job++;
      if (calls.job <= (options.jobFailures ?? 0)) return fail(422, "Synthetic JD error.");
      return reply(jd, 201);
    }
    if (path.startsWith("/resume-versions/")) {
      const id = path.split("/")[2];
      if (!path.endsWith("/confirm")) return reply({ ...version, id, structured_content: request.postDataJSON().structured_content });
      calls.confirmResume++;
      if (options.missingVersion && calls.confirmResume === 1) return fail(404, "Synthetic version unavailable.");
      if (calls.confirmResume <= (options.confirmationFailures ?? 0)) return fail(422, "Synthetic confirm error.");
      return reply({ ...version, id, extraction_status: "confirmed" });
    }
    if (path.startsWith("/job-descriptions/") && path.endsWith("/confirm")) {
      calls.confirmJd++;
      return reply({ ...jd, extraction_status: "confirmed" });
    }
    if (path === "/ats-analyses") {
      if (method === "GET") return reply([analysis("a"), analysis("b")]);
      calls.compare.push(request.postDataJSON());
      return reply(analysis("a"), 201);
    }
    if (path.startsWith("/ats-analyses/")) {
      const [, , id, resource] = path.split("/");
      const delay = options.delay?.(id) ?? 0;
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (resource === "evidence") return options.evidenceFailure ? fail(422, "Synthetic evidence error.") : reply(evidence(id));
      const status = options.reportFailure?.(id);
      return status ? fail(status, "Synthetic report error.") : reply(analysis(id));
    }
    return route.abort();
  });
  return calls;
}

async function input(page: Page) {
  await page.goto("/resume-analysis?tab=upload");
  await page.getByLabel("Choose resume file").setInputFiles({ name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture") });
  await page.getByLabel("Job description text").fill(jd.raw_text);
}

async function review(page: Page) {
  await page.getByRole("button", { name: "Proceed to review" }).click();
  await expect(page.getByRole("heading", { name: "Check the extracted content" })).toBeVisible();
}

async function browseReport(page: Page, id: string) {
  await page.evaluate(next => {
    const state = { ...history.state, idx: (history.state?.idx ?? 0) + 1, key: next + Date.now() };
    history.pushState(state, "", "/resume-analysis/report/" + next);
    dispatchEvent(new PopStateEvent("popstate", { state }));
  }, id);
}

test("manual tabs separate keyboard focus from URL activation and honor deep links", async ({ page, baseURL }) => {
  await fixture(page, baseURL!);
  await page.goto("/resume-analysis?tab=resumes");
  const library = page.getByRole("tab", { name: "Library" });
  const runs = page.getByRole("tab", { name: "Runs" });
  await expect(library).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Library" })).toBeVisible();
  await library.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(runs).toBeFocused();
  await expect(runs).toHaveAttribute("tabindex", "0");
  await expect(library).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/tab=resumes$/);
  await page.keyboard.press("Space");
  await expect(page.getByRole("tabpanel", { name: "Runs" })).toBeVisible();
  await expect(page).toHaveURL(/resume-analysis$/);
  await page.goBack();
  await expect(library).toHaveAttribute("aria-selected", "true");
  await library.press("End");
  await expect(page.getByRole("tab", { name: "New upload" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/tab=upload$/);
  await page.keyboard.press("Home");
  await expect(runs).toBeFocused();
});

test("retry after JD failure reuses the resume and preserves confirmation IDs", async ({ page, baseURL }) => {
  const calls = await fixture(page, baseURL!, { jobFailures: 1, confirmationFailures: 1 });
  await input(page);
  await page.getByRole("button", { name: "Proceed to review" }).click();
  await expect(page.getByRole("alert")).toContainText("Your resume is ready");
  expect(calls).toMatchObject({ resume: 1, job: 1 });
  await review(page);
  expect(calls).toMatchObject({ resume: 1, job: 2 });
  const compare = page.getByRole("button", { name: "Confirm and compare" });
  await expect(compare).toBeDisabled();
  await page.getByRole("checkbox", { name: /I reviewed both/ }).check();
  await compare.click();
  await expect(page.getByRole("alert")).toContainText("Synthetic confirm error.");
  await compare.click();
  await expect(page).toHaveURL(/report\/a$/);
  expect(calls).toEqual({ resume: 1, job: 2, confirmResume: 2, confirmJd: 1, compare: [{ resume_version_id: version.id, job_description_id: jd.id }] });
});

test("a replacement invalidates only its own checkpoint and a double click submits once", async ({ page, baseURL }) => {
  const calls = await fixture(page, baseURL!, { jobFailures: 1 });
  await input(page);
  const proceed = page.getByRole("button", { name: "Proceed to review" });
  await proceed.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(page.getByRole("alert")).toContainText("Your resume is ready");
  expect(calls).toMatchObject({ resume: 1, job: 1 });
  await page.getByLabel("Choose resume file").setInputFiles({ name: "replacement.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("synthetic fixture") });
  await review(page);
  expect(calls).toMatchObject({ resume: 2, job: 2 });
  await page.getByRole("button", { name: "Change sources" }).click();
  await page.getByLabel("Job description text").fill("A changed synthetic job description with Python.");
  await review(page);
  expect(calls).toMatchObject({ resume: 2, job: 3 });
  await page.getByRole("checkbox", { name: /I reviewed both/ }).check();
  await page.getByRole("textbox", { name: /Edit skills entry/ }).fill("Python and SQL");
  await expect(page.getByRole("button", { name: "Confirm and compare" })).toBeDisabled();
});

test("resume failures stop before JD and a missing version can be replaced without recreating the JD", async ({ page, baseURL }) => {
  const calls = await fixture(page, baseURL!, { resumeFailures: 1, missingVersion: true });
  await input(page);
  await page.getByRole("button", { name: "Proceed to review" }).click();
  await expect(page.getByRole("alert")).toContainText("Synthetic resume error.");
  expect(calls).toMatchObject({ resume: 1, job: 0 });
  await review(page);
  await page.getByRole("checkbox", { name: /I reviewed both/ }).check();
  await page.getByRole("button", { name: "Confirm and compare" }).click();
  await expect(page.getByRole("alert")).toContainText("The resume is no longer available");
  await review(page);
  expect(calls).toMatchObject({ resume: 3, job: 1 });
});

test("the current report owns its detail, evidence and errors through rapid route changes", async ({ page, baseURL }) => {
  let failB = false;
  await fixture(page, baseURL!, { delay: id => id === "slow" ? 600 : 0, reportFailure: id => id === "slow" || (id === "b" && failB) ? 404 : undefined });
  await page.goto("/resume-analysis/report/a");
  await expect(page.getByRole("heading", { name: "Python for a" })).toBeVisible();
  await browseReport(page, "slow");
  await expect(page.getByRole("heading", { name: "Python for a" })).toHaveCount(0);
  await browseReport(page, "b");
  await expect(page.getByRole("heading", { name: "Python for b" })).toBeVisible();
  await page.waitForTimeout(650);
  await expect(page.getByRole("heading", { name: "Python for b" })).toBeVisible();
  await browseReport(page, "a");
  await expect(page.getByRole("heading", { name: "Python for a" })).toBeVisible();
  failB = true;
  await browseReport(page, "b");
  await expect(page.getByRole("alert")).toContainText("couldn't find");
  await expect(page.getByRole("heading", { name: "Python for a" })).toHaveCount(0);
  failB = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Python for b" })).toBeVisible();
});

test("a slower successful report cannot replace a newer result or survive leaving the report", async ({ page, baseURL }) => {
  await fixture(page, baseURL!, { delay: id => id === "slow" ? 550 : 0 });
  await page.goto("/resume-analysis/report/slow");
  await expect(page.getByText("Opening your report…")).toBeVisible();
  await browseReport(page, "b");
  await expect(page.getByRole("heading", { name: "Python for b" })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.getByRole("heading", { name: "Python for b" })).toBeVisible();
  await browseReport(page, "slow");
  await expect(page.getByText("Opening your report…")).toBeVisible();
  await page.getByRole("link", { name: "Resume", exact: true }).first().click();
  await expect(page.getByRole("tab", { name: "Runs" })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.getByRole("heading", { name: "Python for slow" })).toHaveCount(0);
});

test("stored domain zero, deterministic coverage and contribution units are separate", async ({ page, baseURL }) => {
  await fixture(page, baseURL!);
  await page.goto("/resume-analysis/report/a");
  await expect(page.getByRole("heading", { name: "Requirement coverage 66.67%" })).toBeVisible();
  await expect(page.getByText("0 / 100", { exact: true })).toBeVisible();
  await expect(page.getByText("66.6667 percentage points")).toBeVisible();
  await expect(page.getByText("No matching evidence was identified.")).toBeVisible();
  await expect(page.getByText("Source details may have changed", { exact: false })).toBeVisible();
  await expect(page.getByText("Generated guidance is unavailable", { exact: false })).toBeVisible();
  await page.getByText("Referenced source details", { exact: true }).press("Enter");
  await expect(page.getByText("These details reflect", { exact: false })).toBeVisible();
});

test("valid report remains readable after evidence failure", async ({ page, baseURL }) => {
  await fixture(page, baseURL!, { evidenceFailure: true });
  await page.goto("/resume-analysis/report/a");
  await expect(page.getByRole("heading", { name: "Analysis report" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Requirement coverage 66.67%" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("couldn't load the evidence");
  await expect(page.getByRole("button", { name: "Retry evidence" })).toBeVisible();
});

test("versioned reports label confirmed revisions and candidate-origin evidence", async ({ page, baseURL }) => {
  await fixture(page, baseURL!);
  const stored = analysis("a");
  await page.route("**/ats-analyses/a", route => route.fulfill({ json: {
    ...stored,
    score_breakdown: { ...stored.score_breakdown, algorithm_version: "evidence-keyword-coverage-v7-confirmed" },
    source_integrity: {
      schema: "ats-block-evidence-v1", algorithm: "evidence-keyword-coverage-v7-confirmed",
      resume_revision_id: "synthetic-resume-revision", job_description_revision_id: "synthetic-job-revision",
      resume_available: true, job_description_available: true,
    },
  } }));
  await page.route("**/ats-analyses/a/evidence", route => route.fulfill({ json: evidence("a").map(row => ({
    ...row,
    rule_id: "confirmed_resume_block_match_v1",
    resume_source_reference: {
      ...row.resume_source_reference, source_revision_id: "synthetic-resume-revision",
      block_id: "block-1", origin: "candidate_added",
    },
    job_description_source_reference: { ...row.job_description_source_reference, source_revision_id: "synthetic-job-revision" },
  })) }));
  await page.goto("/resume-analysis/report/a");
  await expect(page.getByText("synthetic-resume-revision")).toBeVisible();
  await expect(page.getByText("synthetic-job-revision")).toBeVisible();
  await expect(page.getByText("Candidate-added text")).toBeVisible();
  await expect(page.getByText("66.6667 percentage points")).toBeVisible();
});

test("native saved select contains long names on the narrow rail", async ({ page, baseURL }) => {
  await fixture(page, baseURL!, { saved: true });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/resume-analysis?tab=upload");
  const select = page.getByRole("combobox", { name: "Choose saved resume" });
  await expect(select).toBeVisible();
  const box = await select.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await select.selectOption("another-resume");
  await expect(select).toHaveValue("another-resume");
});

test("four-pillar report fits phones and desktops in both themes", async ({ page, baseURL }) => {
  await fixture(page, baseURL!);
  await page.route("**/auth/session", route => route.fulfill({ json: { user: { id: "synthetic" } } }));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/ats-analyses/a", route => route.fulfill({ json: {
    ...analysis("a"), overall_score: 76, score_breakdown: { ats_v2: atsFixture(true) },
  } }));
  await page.goto("/resume-analysis/report/a");
  const card = page.locator(".ats2");
  await expect(card.getByText("Model summary")).toBeVisible();
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await expect(page.getByRole("link", { name: "Improve resume" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await card.evaluate(el => [...el.querySelectorAll("*")].filter(node =>
        node.clientWidth && node.scrollWidth > node.clientWidth + 1).map(node => node.tagName))).toEqual([]);
      expect(await card.locator(".ats2-grid").first().evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(" ").length)).toBe(width === 375 ? 1 : 2);
      await card.screenshot({ path: "../audit-output/ats-v2-" + width + "-" + theme + ".png", animations: "disabled" });
    }
  }
  expect(errors).toEqual([]);
});
