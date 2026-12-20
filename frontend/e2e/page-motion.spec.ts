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
