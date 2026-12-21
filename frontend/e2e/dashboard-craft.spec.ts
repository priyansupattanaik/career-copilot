import { expect, test } from "@playwright/test";

const base = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000");

const experienced = {
  profile: { full_name: "Ava Chen", profile_completion: 100, profile_completion_details: { total: 100 } },
  active_resume: { id: "resume-1" },
  counts: { saved_jobs: 5 },
  latest_ats_analysis: { id: "ats-88", overall_score: 88, status: "completed" },
  latest_actions: { last_resume_upload: { resume_id: "resume-1" }, last_interview: { id: "int-90" } },
  interview_progress: { sessions_completed: 3, latest_overall: 90, history: [{ overall_score: 90 }] },
  recent_activity: [{ id: "act-1", summary: "Compared a resume", created_at: "2026-11-02T00:00:00Z" }],
  workspace: { profile_completion: 100, profile_completion_details: { total: 100 }, has_confirmed_resume: true },
};

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    localStorage.setItem("career_copilot_access_token", "audit-fixture-not-a-credential");
    localStorage.setItem("career-copilot-theme", "light");
    sessionStorage.removeItem("career_copilot_bootstrap_cache");
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const localAsset = url.origin === base.origin && !url.pathname.startsWith("/api/");
    const font = url.hostname.endsWith("fonts.googleapis.com") || url.hostname.endsWith("fonts.gstatic.com");
    if (request.method() === "GET" && (localAsset || font)) return route.continue();
    if (url.pathname.includes("/me/bootstrap")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(experienced) });
    }
    return route.abort();
  });
});

test("stacks preparation under the next action and keeps one link per metric", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/dashboard");
  await expect(page.locator(".dash-root")).toHaveAttribute("data-readiness", "91");
  const action = page.locator(".dash-action");
  const prep = page.locator(".dash-prep");
  const ready = page.locator(".dash-readiness");
  await expect(action).toBeVisible();
  const boxes = {
    action: await action.boundingBox(),
    prep: await prep.boundingBox(),
    ready: await ready.boundingBox(),
  };
  expect(boxes.action && boxes.prep && boxes.ready).toBeTruthy();
  if (!boxes.action || !boxes.prep || !boxes.ready) return;
  expect(boxes.prep.y).toBeGreaterThan(boxes.action.y + boxes.action.height);
  expect(boxes.prep.y - (boxes.action.y + boxes.action.height)).toBeLessThan(32);
  expect(boxes.ready.x).toBeGreaterThan(boxes.action.x + boxes.action.width);
  expect(boxes.ready.y).toBe(boxes.action.y);
  expect(boxes.prep.y).toBeGreaterThan(boxes.ready.y + boxes.ready.height);
  const metrics = page.locator(".dash-metric");
  await expect(metrics).toHaveCount(3);
  await expect(metrics.nth(0)).toHaveAttribute("href", "/resume-analysis/report/ats-88");
  await expect(metrics.nth(1)).toHaveAttribute("href", "/mock-interview/report/int-90");
  await expect(metrics.nth(2)).toHaveAttribute("href", "/jobs/saved");
  expect(await page.locator(".dash-metric a, .dash-metric button").count()).toBe(0);
  await page.locator(".dash-info .dash-disclosure summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".dash-info .dash-disclosure")).toHaveAttribute("open", "");
  await expect(page.getByText("This total is not a hiring probability")).toBeVisible();
});
