import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  const base = new URL(baseURL!);
  await context.addCookies([{ name: "career_copilot_demo", value: "1", url: base.origin }]);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === base.origin && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
});

test("keyboard search, job save and learning deletion cancellation", async ({ page }) => {
  await page.goto("/dashboard");
  const search = page.getByRole("button", { name: "Search", exact: true });
  await expect(search).toBeVisible();
  await page.keyboard.press("Control+k");
  const query = page.getByRole("textbox", { name: "Find a page or action" });
  await expect(query).toBeFocused();
  await query.fill("Recommended Jobs");
  await query.press("Enter");
  await expect(page).toHaveURL(/\/jobs$/);
  const save = page.getByRole("button", { name: "Save job", exact: true }).first();
  await save.press("Enter");
  await expect(page.getByRole("button", { name: "Unsave job" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await query.fill("Learning Path");
  await query.press("Enter");
  await expect(page).toHaveURL(/\/learning$/);
  const trigger = page.getByRole("button", { name: /Delete learning path/ }).first();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Delete this path?" });
  const keep = dialog.getByRole("button", { name: "Keep path" });
  await expect(keep).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Delete permanently" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.getByRole("link", { name: "Open path", exact: true }).first().press("Enter");
  await expect(page).toHaveURL(/\/learning\/demo-path-1$/);
  const remove = page.getByRole("button", { name: "Delete path" });
  await remove.press("Enter");
  await keep.press("Enter");
  await expect(remove).toBeFocused();
  const request = page.waitForRequest("https://www.youtube.com/iframe_api");
  await page.getByRole("button", { name: "Load YouTube player" }).press("Enter");
  await request;
  await expect(page.getByRole("link", { name: "Open on YouTube", exact: true }).first()).toBeVisible();
});

test("demo onboarding skip and resume source confirmation", async ({ page }) => {
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "Skip for now" }).press("Enter");
  await expect(page).not.toHaveURL(/\/onboarding$/);
  await page.goto("/resume-analysis?tab=upload");
  await page.getByLabel("Choose resume file").setInputFiles({
    name: "fixture.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic test"),
  });
  await page.getByLabel("Job description text").fill("Software engineer maintaining Python web services, testing APIs and collaborating on code reviews.");
  await page.getByRole("button", { name: "Proceed to review" }).press("Enter");
  await page.getByRole("checkbox", { name: /I reviewed both/ }).press("Space");
  await page.getByRole("button", { name: "Confirm and compare" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Analysis report" })).toBeVisible();
});

test("synthetic public profile and demo privacy preferences", async ({ page, context }) => {
  await context.clearCookies();
  const profile = { username: "sample_candidate", full_name: "Sample Candidate" };
  await page.route("**/api/backend/public/profiles/sample_candidate", route =>
    route.fulfill({ json: { profile, sections: {} } }));
  await page.goto("/sample_candidate");
  await expect(page.getByRole("heading", { name: "Sample Candidate" })).toBeVisible();
  await context.addCookies([{ name: "career_copilot_demo", value: "1", url: new URL(page.url()).origin }]);
  await page.goto("/settings/privacy");
  await page.locator('[data-visibility="public"] input').press("Space");
  const save = page.getByRole("button", { name: "Save publication setting" });
  await expect(save).toBeEnabled();
  await save.press("Enter");
  await expect(page.getByText("Publication setting saved. Check the status above.")).toBeVisible();
});
