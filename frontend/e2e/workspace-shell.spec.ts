import { expect, test, type Locator } from "@playwright/test";

const base = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000");

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "career_copilot_demo", value: "1", domain: base.hostname, path: "/" }]);
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const localAsset = url.origin === base.origin && !/^\/(api(?:\/|$)|auth\/v1(?:\/|$)|files\/)/.test(url.pathname);
    const font = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
    return request.method() === "GET" && (localAsset || font) ? route.continue() : route.abort();
  });
});

const desktopNames = ["Resume", "Interview", "Learning", "Jobs", "Community"];
const mobileNames = ["Dashboard", "Resume Analysis", "Mock Interview", "Recommended Jobs"];

async function center(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error("Expected a visible workspace control");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("names every destination in desktop, tablet and short modes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/jobs/saved");
  const primary = page.getByRole("navigation", { name: "Primary", exact: true });
  const mobile = page.getByRole("navigation", { name: "Mobile Primary" });
  for (const name of desktopNames) await expect(primary.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(primary.getByRole("link", { name: "Jobs" })).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("main", { name: "Saved jobs" })).toBeVisible();
  await expect(primary.getByRole("link", { name: "Jobs" })).toHaveAttribute("href", "/jobs");
  await expect(primary.getByRole("link", { name: "Today" })).toHaveAttribute("href", "/dashboard");
  await page.setViewportSize({ width: 900, height: 1180 });
  for (const name of desktopNames) await expect(primary.getByRole("link", { name, exact: true })).toBeVisible();
  await expect.poll(async () => (await primary.getByRole("link", { name: "Today" }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 820, height: 1180 });
  for (const name of mobileNames) await expect(mobile.getByRole("link", { name, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 900, height: 450 });
  await expect(primary).toBeHidden();
  for (const name of mobileNames) await expect(mobile.getByRole("link", { name, exact: true })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme, viewport: { width: 390, height: 844 }, hasTouch: true });

    test("applies theme to chrome, menus and the More portal", async ({ page }) => {
      await page.goto("/settings/account");
      const light = colorScheme === "light";
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await expect(page.locator(".workbench-shell")).toHaveCSS("background-color", light ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
      await expect(page.locator(".workbench-shell")).toHaveCSS("color", light ? "rgb(10, 10, 10)" : "rgb(237, 237, 237)");
      await expect(page.locator(".workbench-shell")).toHaveCSS("font-family", /Onest/);
      await expect(page.locator(".workbench-topbar")).toHaveCSS("background-color", light ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
      const account = page.getByRole("button", { name: /Account menu for/ });
      expect(await account.boundingBox()).toMatchObject({ width: 44, height: 44 });
      const avatar = await center(account);
      await page.touchscreen.tap(avatar.x, avatar.y);
      const menu = page.getByRole("menu");
      await expect(menu).toHaveCSS("background-color", light ? "rgb(255, 255, 255)" : "rgb(5, 5, 5)");
      await expect(menu.getByText("Demo Candidate")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
      await account.press("Enter");
      await menu.getByRole("menuitem", { name: "Profile settings" }).click();
      await expect(page).toHaveURL(/\/settings\/profile$/);
      await expect(page.getByRole("main")).toBeFocused();
      const trigger = page.getByRole("button", { name: "More navigation options" });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "More workspace pages" });
      await expect(dialog).toHaveCSS("background-color", light ? "rgb(255, 255, 255)" : "rgb(5, 5, 5)");
      await expect(dialog.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    });

    test("keeps the dialog targets stable during entry and restores or transfers focus", async ({ page }) => {
      await page.goto("/settings/account");
      const trigger = page.locator(".workbench-bottom-bar button");
      const dialog = page.getByRole("dialog", { name: "More workspace pages" });
      const morePoint = await center(trigger);
      await page.touchscreen.tap(morePoint.x, morePoint.y);
      await expect(dialog.getByRole("link", { name: "Settings" })).toBeFocused();
      await expect(dialog.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "location");
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      const dialogId = await dialog.getAttribute("id");
      expect(dialogId).toBeTruthy();
      await expect(trigger).toHaveAttribute("aria-controls", dialogId ?? "");
      expect(await page.evaluate(() => document.elementFromPoint(20, 120)?.className)).toBe("wb-sheet-overlay");
      await page.touchscreen.tap(20, 120);
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.press("Enter");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.press("Enter");
      await dialog.getByRole("button", { name: "Close more navigation" }).click();
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await page.touchscreen.tap(morePoint.x, morePoint.y);
      const learning = dialog.getByRole("link", { name: "Learning Path" });
      const { x, y } = await center(learning);
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("href"), { x, y })).toBe("/learning");
      await page.touchscreen.tap(x, y);
      await expect(page).toHaveURL(/\/learning$/);
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("main")).toBeFocused();
      await page.goBack();
      await expect(page).toHaveURL(/\/settings\/account$/);
      await expect(dialog).toBeHidden();
    });
  });
}

test("explicitly focuses main and preserves it during a workspace error", async ({ page }) => {
  await page.route(/\/(?:components\/dashboard\.tsx|assets\/dashboard-[\w-]+\.js)(?:\?.*)?$/, (route) => route.abort());
  await page.goto("/dashboard");
  await expect(page.getByText("Something unexpected happened")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await expect(main.getByRole("region", { name: "500 Something unexpected happened" })).toBeVisible();
  await expect(page.getByRole("banner")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await page.goto("/missing/workspace-route");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
