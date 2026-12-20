import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "career_copilot_demo", value: "1", url: baseURL! }]);
  await page.addInitScript(() => {
    document.addEventListener("animationstart", (event) => {
      if (event.animationName !== "page-trail-fade") return;
      const trail = event.target as HTMLElement;
      trail.dataset.arrived = location.pathname;
      const arrival = document.getAnimations().find(animation => animation.id === "page-arrival");
      if (arrival) trail.dataset.duration = String(arrival.effect?.getTiming().duration);
    });
  });
});

test("workspace transitions preserve the shell and settle after rapid navigation and history", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/dashboard");
  const trail = page.locator(".page-light-trail");
  await expect(trail).toHaveAttribute("data-arrived", "/dashboard");
  const shell = await page.locator(".workbench-topbar").elementHandle();
  for (const route of ["/jobs", "/learning", "/mock-interview", "/resume-analysis", "/community", "/settings/profile", "/settings/account", "/settings/preferences", "/settings/privacy"]) {
    await page.locator(`a[href="${route}"]:visible`).first().click();
    await expect(trail).toHaveAttribute("data-arrived", route);
    await expect(trail).toHaveAttribute("data-duration", "260");
    expect(await shell?.evaluate(element => element.isConnected)).toBe(true);
    await expect(page.locator(".workbench-route-content")).toHaveCount(1);
  }
  await page.goBack();
  await expect(trail).toHaveAttribute("data-arrived", "/settings/preferences");
  await page.goForward();
  await expect(trail).toHaveAttribute("data-arrived", "/settings/privacy");
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(a => a.id === "page-arrival"))).toBe(false);
  expect(errors).toEqual([]);
});

test("mobile auth uses one light trail and honors reduced motion", async ({ page, context }) => {
  await context.clearCookies();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signin");
  const trail = page.locator(".page-light-trail");
  await expect(trail).toHaveAttribute("data-arrived", "/signin");
  await page.locator(".auth-forgot").click();
  await expect(trail).toHaveAttribute("data-arrived", "/forgot-password");
  await expect(trail).toHaveCSS("pointer-events", "none");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page.locator("#identifier")).toBeVisible();
  await expect(trail).toHaveCSS("display", "none");
  expect(await page.evaluate(() => document.getAnimations().some(a => a.id === "page-arrival"))).toBe(false);
});

test("links to a new page reset scroll while section navigation focuses its target", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/teams");
  await page.locator('.lp-footer a[href="/#practice"]').click();
  await expect(page.locator("#practice")).toBeFocused();
  await expect(page.locator("#practice")).toBeInViewport();
  await page.locator('.lp-footer a[href="/teams"]').click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

for (const width of [390, 1440]) {
  test(`profile reminders and save confirmations stay compact at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/settings/profile#about");
    const reminder = page.getByRole("status", { name: "Complete your profile reminder" });
    await expect(reminder).toBeVisible();
    const bounds = await reminder.boundingBox();
    expect(bounds!.width).toBeLessThanOrEqual(310);
    expect(bounds!.height).toBeLessThanOrEqual(60);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(width === 390 ? 765 : 844);
    await reminder.getByRole("button", { name: "Dismiss reminder" }).click();
    await expect(reminder).toBeHidden();
    await page.locator("#profile-years-exp").fill("3");
    await page.getByRole("button", { name: "Save changes" }).click();
    const toast = page.locator(".wb-toast-root");
    await expect(toast).toHaveText("Profile saved");
    const saved = await toast.boundingBox();
    expect(saved!.width).toBeLessThanOrEqual(220);
    expect(saved!.height).toBeLessThanOrEqual(52);
    await expect(toast).toHaveCount(0, { timeout: 6000 });
  });
}
