import { expect, test } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, contextOptions: { reducedMotion: "reduce" } });

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
});

for (const viewport of [{ width: 320, height: 640 }, { width: 844, height: 390 }]) {
  test(`assistant stays reachable and closes on navigation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/jobs/saved");
    const job = page.getByRole("link", { name: "Browse jobs" });
    await expect(job).toBeVisible();
    const open = () => page.evaluate(() => window.dispatchEvent(new Event("career-copilot:open-profile-assistant")));
    await page.getByRole("button", { name: /Quick fill/ }).tap();
    const close = page.getByRole("button", { name: "Close profile assistant" });
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await close.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await close.tap();
    await expect(close).toBeHidden();
    await open();
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(close).toBeHidden();
    await open();
    await expect(close).toBeVisible();
    await page.evaluate(() => {
      history.pushState({}, "", "/dashboard");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(page.locator(".dash-root")).toBeVisible();
    await expect(close).toBeHidden();
    await page.goBack();
    await job.tap();
    await expect(page).toHaveURL(/\/jobs$/);
  });
}

test("live chat can be dismissed without losing a draft", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: async () => { throw new DOMException("Test denial", "NotAllowedError"); } },
    });
  });
  await page.goto("/mock-interview");
  await page.getByRole("button", { name: /Join Live Call/ }).tap();
  const show = page.getByRole("button", { name: "Show Chat" });
  await show.tap();
  const reply = page.getByLabel("Interview reply");
  await reply.fill("Draft reply");
  await page.getByRole("button", { name: "Close chat" }).tap();
  await expect(show).toBeFocused();
  await show.tap();
  await expect(reply).toHaveValue("Draft reply");
  await page.keyboard.press("Escape");
  await expect(reply).toBeHidden();
});

test("profile checklist dismisses with Escape and outside touch", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/settings/profile");
  const trigger = page.getByRole("button", { name: /What's missing/ });
  await trigger.tap();
  const dialog = page.getByRole("dialog", { name: "Profile completeness checklist" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.tap();
  await expect(dialog).toBeVisible();
  await page.touchscreen.tap(5, 12);
  await expect(dialog).toBeHidden();
});

test("history filters clear hidden selections and restore the list", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/resume-analysis");
  const filters = page.getByRole("group", { name: "Filter resume checks" });
  const all = page.getByLabel("Select all resume checks");
  await all.tap();
  await expect(all).toBeChecked();
  await filters.getByRole("button", { name: /Unfinished/ }).tap();
  await expect(all).not.toBeChecked();
  await filters.getByRole("button", { name: /Completed/ }).tap();
  await expect(page.locator(".ra-run").first()).toBeVisible();
  await expect(all).not.toBeChecked();
});

test("filter jobs from the bottom of the touch form", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/jobs");
  await page.locator(".jobs-extra-filters summary").tap();
  await page.locator("#discovery-location").fill("Bengaluru");
  await page.getByRole("button", { name: "Apply filters" }).tap();
  await expect(page).toHaveURL(/location=Bengaluru/);
  await expect(page.locator(".jobs-active-chips")).toContainText("Bengaluru");
});

test("profile reminder clears when typing on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/jobs");
  const reminder = page.getByRole("button", { name: /Quick fill/ });
  await expect(reminder).toBeVisible();
  await page.locator("#jobs-search").tap();
  await expect(reminder).toBeHidden();
});

for (const viewport of [{ width: 320, height: 640 }, { width: 844, height: 390 }, { width: 1280, height: 800 }]) {
  test(`privacy pickers reopen on first tap and stay in view at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/settings/privacy");
    const camera = page.getByRole("combobox", { name: /^Camera/ });
    const menu = page.getByRole("listbox");
    await camera.tap();
    await expect(menu).toBeVisible();
    await page.touchscreen.tap(3, 3);
    await expect(menu).toBeHidden();
    await camera.tap();
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    await page.getByRole("option", { name: "Disabled", exact: true }).tap();
    await expect(camera).toContainText("Disabled");
    await expect(menu).toBeHidden();
    await camera.press("ArrowDown");
    await expect(menu).toBeVisible();
    await camera.press("Escape");
    await expect(menu).toBeHidden();
  });
}
