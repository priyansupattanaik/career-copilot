import { expect, test, type Page } from "@playwright/test";

const jobs = [
  { id: "one", title: "Full Stack Engineer", company: "Northwind Labs", location: "Bengaluru", work_mode: "Hybrid",
    description: "Build tools for engineering teams and maintain production services.", requirements: ["Python", "React", "SQL"] },
  { id: "two", title: "Product Designer", company: "Studio Atlas", location: "Remote", requirements: ["Figma"] },
];
const paths = [
  { id: "api", title: "Building APIs with Python", creation_mode: "learn_skill", source_snapshot: { curriculum_version: "lp-v3" },
    items: [{ id: "one", title: "HTTP basics", status: "completed" }, { id: "two", title: "Request validation", status: "pending" }] },
  { id: "sql", title: "SQL fundamentals", status: "completed", progress_percentage: 100, items: [] },
];

async function workspace(page: Page, baseURL: string) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.addInitScript(() => localStorage.setItem("career_copilot_access_token", "synthetic-test-marker"));
  let saved = false;
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const send = (json: unknown) => route.fulfill({ json });
    const path = url.pathname.replace(/^\/api\/(backend|v1)/, "");
    if (path === "/auth/session") return send({ user: { id: "synthetic" } });
    if (path === "/me/bootstrap") return send({ profile: { full_name: "Synthetic Candidate", profile_completion: 100 },
      workspace: { has_confirmed_resume: true, profile_completion: 100 }, counts: {} });
    if (path === "/jobs/catalog") {
      const rows = jobs.filter(job => job.title.toLowerCase().includes(url.searchParams.get("q")?.toLowerCase() || ""));
      return send({ jobs: rows, total: rows.length });
    }
    if (path === "/saved-jobs/one") saved = route.request().method() === "POST";
    if (path.startsWith("/saved-jobs")) return send(saved ? [{ job_id: "one", jobs: jobs[0], status: "saved" }] : []);
    if (path === "/learning-paths") return send(paths);
    if (path === "/learning-paths/catalog") return send({ skills: [{ skill_id: "python", canonical_name: "Python" }] });
    if (path === "/learning-paths/preview") return send({ supported: true, title: "Python course", proposal_fingerprint: "example",
      topics: [{ title: "Functions", topic_key: "fn", estimated_minutes: 30, prerequisite_keys: [] }] });
    if (path === "/learning-paths/commit" || path === "/learning-paths/api") return send(paths[0]);
    return send([]);
  });
  return errors;
}

async function capture(page: Page, name: string, width: number) {
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `../audit-output/${name}-${width}-${theme}.png`, animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.locator(".jobs-listing, .jobs-toolbar, .lp-builder, .lp-continue-card").evaluateAll(nodes =>
      nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className))).toEqual([]);
  }
}

for (const width of [375, 1280]) {
  test(`Jobs at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 940 });
    const errors = await workspace(page, baseURL!);
    await page.goto("/jobs");
    const cards = page.locator(".jobs-listing");
    await expect(cards).toHaveCount(2);
    await capture(page, "jobs", width);
    const title = cards.last().locator(".jobs-title-trigger");
    await title.click();
    if (width === 375) {
      await expect(page.locator(".jobs-preview")).toHaveCount(0);
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(title).toBeFocused();
    } else await expect(page.locator(".jobs-preview")).toContainText("Product Designer");
    await cards.first().locator(".jobs-save").click();
    await expect(cards.first().locator(".jobs-save")).toHaveAttribute("aria-pressed", "true");
    await page.locator("#jobs-search").fill("designer");
    await page.locator(".jobs-search-submit").click();
    await expect(cards).toHaveCount(1);
    await page.locator("#jobs-search").fill("unlisted");
    await page.locator("#jobs-search").press("Enter");
    await page.getByText("Reset search").click();
    await expect(cards).toHaveCount(2);
    await page.locator('a[href="/jobs/saved"]').first().click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Full Stack Engineer");
    expect(errors).toEqual([]);
  });

  test(`Learning at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 940 });
    const errors = await workspace(page, baseURL!);
    await page.goto("/learning");
    await expect(page.locator(".lp-dial")).toContainText("50%");
    await capture(page, "learning", width);
    await page.getByRole("button", { name: "Completed (1)" }).click();
    await expect(page.locator(".lp-path-card")).toHaveCount(1);
    await page.getByRole("button", { name: "New learning goal" }).click();
    await expect(page.locator("#lp-goal-heading")).toBeFocused();
    await page.getByText("From resume check", { exact: true }).click();
    const preview = page.getByRole("button", { name: "Preview curriculum" });
    await expect(preview).toBeDisabled();
    await page.getByText("Learn a skill", { exact: true }).click();
    await preview.click();
    await expect(page.locator(".lp-preview-panel")).toBeVisible();
    await page.getByLabel("Starting level").selectOption("intermediate");
    await expect(page.locator(".lp-preview-panel")).toHaveCount(0);
    await preview.click();
    const topic = page.getByRole("checkbox", { name: "Functions" });
    await topic.uncheck();
    const save = page.getByText("Confirm & save plan");
    await expect(save).toBeDisabled();
    await topic.check();
    await save.click();
    await expect(page).toHaveURL(/learning\/api(?:\?|$)/);
    await expect(page.locator(".lp-topic-title")).toHaveText("Request validation");
    expect(errors).toEqual([]);
  });
}

test("phone filters can be applied and removed, and recommendations explain missing resume", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await workspace(page, baseURL!);
  await page.goto("/jobs");
  await page.locator(".jobs-extra-filters summary").click();
  await page.locator("#discovery-location").fill("Bengaluru");
  await page.locator(".jobs-search-submit").click();
  await expect(page).toHaveURL(/location=Bengaluru/);
  await expect(page.locator(".jobs-active-chips")).toContainText("Bengaluru");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.getByRole("button", { name: "Remove Location: Bengaluru" }).click();
  await expect(page.locator(".jobs-filter-chip")).toHaveCount(0);
  await page.getByRole("button", { name: "Recommendations", exact: true }).click();
  await expect(page.getByRole("alert").first()).toContainText("Confirm your active resume");
});

test("empty learning library starts with the planner and rejects a late preview", async ({ page, baseURL }) => {
  await workspace(page, baseURL!);
  await page.route("**/learning-paths", route => route.fulfill({ json: [] }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/learning-paths/preview", async route => {
    await gate;
    await route.fulfill({ json: { supported: false, title: "Old plan", topics: [] } });
  });
  await page.goto("/learning");
  await expect(page.locator(".lp-builder")).toBeVisible();
  await expect(page.locator(".lp-continue-card")).toHaveCount(0);
  const pending = page.waitForRequest("**/learning-paths/preview");
  await page.getByText("Preview curriculum").click();
  await pending;
  await page.getByText("Prepare for a role", { exact: true }).click();
  const received = page.waitForResponse("**/learning-paths/preview");
  release();
  await received;
  await expect(page.getByLabel("Role template")).toBeVisible();
  await expect(page.locator(".lp-preview-panel")).toHaveCount(0);
});

test.describe("Touch learning", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [320, 375, 768, 1024]) {
    test(`resume gaps to lessons at ${width}px`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      const errors = await workspace(page, baseURL!);
      const report = { id: "check", status: "completed", created_at: "2026-10-05T00:00:00Z",
        resume: { title: "Developer resume" }, job_description: { role_title: "Cloud engineer" },
        summary: { critical_missing: ["Kubernetes"], preferred_missing: ["Terraform"],
          missing_terms: ["Terraform", "Kubernetes"], partial_terms: ["Docker"] } };
      await page.route("**/ats-analyses", route => route.fulfill({ json: [report] }));
      const topics = ["Docker", "Kubernetes", "Terraform"].map((term, i) => ({
        topic_key: term.toLowerCase(), title: term, position: i + 1, estimated_minutes: 45,
        objective: "Practice " + term, prerequisite_keys: i === 1 ? ["docker"] : [],
        metadata: { source_term: term, gap_priority: i === 2 ? "preferred" : "required",
          gap_status: i === 0 ? "partial_match" : "not_found" },
      }));
      await page.route("**/learning-paths/preview", route => {
        const body = route.request().postDataJSON();
        expect(body.source_analysis_id).toBe("check");
        return route.fulfill({ json: { title: "Cloud engineer", supported: true,
          proposal_fingerprint: body.selected_topics ? "edited" : "initial",
          topics: topics.filter(topic => !body.selected_topics || body.selected_topics.includes(topic.topic_key)) } });
      });
      const path = { ...paths[0], title: "Cloud engineer", creation_mode: "ats_report",
        items: topics.slice(0, 2).map(t => ({ ...t, id: t.topic_key, status: "pending" })) };
      await page.route("**/learning-paths/commit", route => {
        expect(route.request().postDataJSON()).toMatchObject({ expected_proposal_fingerprint: "edited",
          selected_topics: ["docker", "kubernetes"] });
        return route.fulfill({ json: path });
      });
      await page.route("**/learning-paths/api", route => route.fulfill({ json: path }));
      await page.route("**/learning-paths/api/items/*", route => {
        expect(route.request().method()).toBe("PATCH");
        const lesson = path.items.find(item => route.request().url().endsWith("/" + item.id))!;
        lesson.status = route.request().postDataJSON().status;
        return route.fulfill({ json: { status: lesson.status } });
      });
      await page.goto(width === 375 ? "/learning" : "/learning?source_analysis_id=check");
      await expect(page.locator(".lp-gap-map")).toContainText("Kubernetes");
      await capture(page, "resume-learning", width);
      await page.getByText("Preview curriculum").tap();
      await page.getByRole("checkbox", { name: "Terraform" }).tap();
      await page.getByText("Review updated plan").tap();
      await expect(page.locator(".lp-preview-item")).toHaveCount(2);
      await page.getByText("Confirm & save plan").tap();
      await expect(page.locator(".lp-topic-title")).toHaveText("Docker");
      await capture(page, "lesson", width);
      await page.getByRole("button", { name: "Next", exact: true }).tap();
      await expect(page.locator(".lp-topic-title")).toHaveText("Kubernetes");
      if (width <= 900) {
        await page.getByRole("button", { name: /Roadmap/ }).tap();
        const dialog = page.getByRole("dialog", { name: "Curriculum roadmap" });
        await expect(dialog).toBeVisible();
        await dialog.locator(".lp-step").first().tap();
        await expect(dialog).toHaveCount(0);
      } else await page.locator(".lp-curriculum .lp-step").first().tap();
      await expect(page.locator(".lp-topic-title")).toHaveText("Docker");
      await page.getByText("Mark complete", { exact: true }).tap();
      await expect(page.getByText("Mark pending", { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByText("Mark pending", { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
});
