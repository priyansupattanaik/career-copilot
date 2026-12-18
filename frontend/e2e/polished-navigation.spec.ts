import { expect, test } from "@playwright/test";

const base = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000");

test.describe("Polished navigation", () => {
  test("landing uses a centered liquid header with accessible mobile menu", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const pill = page.locator(".lh-bar");
    await expect(pill).toBeVisible();
    const desktop = await pill.boundingBox();
    expect(desktop).not.toBeNull();
    if (!desktop) return;
    expect(desktop.height).toBeGreaterThanOrEqual(64);
    expect(desktop.height).toBeLessThanOrEqual(72);
    expect(desktop.width).toBeLessThanOrEqual(1201);
    expect(Math.abs(desktop.x + desktop.width / 2 - 720)).toBeLessThanOrEqual(2);
    await expect(page.locator(".lp-header")).toHaveCSS("position", "sticky");
    for (const name of ["Practice", "How it works", "Platform", "Community", "Team"]) {
      await expect(page.locator(".lp-nav-links").getByText(name, { exact: true })).toBeVisible();
    }
    await expect(page.locator(".lp-nav-actions .lh-theme")).toBeVisible();
    await expect(page.getByRole("link", { name: /Get started/ }).first()).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobilePill = await pill.boundingBox();
    expect(mobilePill).not.toBeNull();
    if (!mobilePill) return;
    expect(mobilePill.x).toBeGreaterThanOrEqual(8);
    expect(mobilePill.x).toBeLessThanOrEqual(20);
    await expect(page.locator(".lh-bar .lp-nav-brand")).toHaveText(/Career Copilot/);
    // The mobile header is the logo droplet and the menu droplet; the theme control lives in the menu sheet.
    await expect(page.locator(".lh-bar .lh-theme")).toBeHidden();
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Mobile navigation" });
    await expect(dialog).toBeVisible();
    for (const name of [/Practice/, /How it works/, /Community/, /Team/, /Sign in/, /Get started/]) {
      await expect(dialog.getByRole("link", { name }).first()).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    // The menu is now a full-screen sheet, so there is no backdrop outside it; the close control dismisses it.
    await dialog.getByRole("button", { name: "Close menu" }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test.describe("authenticated dock", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test.beforeEach(async ({ context }) => {
      await context.addCookies([{ name: "career_copilot_demo", value: "1", domain: base.hostname, path: "/" }]);
    });

    test("shows icon and label destinations in a floating capsule and follows routes", async ({ page }) => {
      await page.goto("/dashboard");
      const dock = page.locator(".workbench-bottom-bar");
      await expect(dock).toBeVisible();
      const box = await dock.boundingBox();
      expect(box).not.toBeNull();
      if (!box) return;
      expect(box.height).toBeGreaterThanOrEqual(64);
      expect(box.height).toBeLessThanOrEqual(76);
      expect(844 - (box.y + box.height)).toBeGreaterThanOrEqual(8);
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.x).toBeLessThanOrEqual(16);
      expect(await dock.evaluate((node) => getComputedStyle(node).borderRadius)).toBe("999px");

      const labels = ["Today", "Resume", "Interview", "Jobs", "More"];
      for (const label of labels) {
        const slot = dock.locator(".workbench-tab-slot").filter({ hasText: new RegExp(`^${label}$`) });
        await expect(slot).toBeVisible();
        await expect(slot.locator(".workbench-tab-icon svg")).toHaveCount(1);
        const slotBox = await slot.boundingBox();
        expect(slotBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await expect(dock.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
      await expect(dock.getByRole("link", { name: "Dashboard" }).locator(".copilot-icon")).toHaveAttribute("data-active", "true");

      await dock.getByRole("link", { name: "Recommended Jobs" }).click();
      await expect(page).toHaveURL(/\/jobs$/);
      await expect(dock.getByRole("link", { name: "Recommended Jobs" })).toHaveAttribute("aria-current", "page");
      await expect(dock.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current", /.+/);

      await page.goBack();
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(dock.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");

      const more = dock.getByRole("button", { name: "More navigation options" });
      await page.goto(base.origin + "/learning");
      await expect(more).toHaveAttribute("aria-current", "location");
      await expect(more).toHaveClass(/is-active/);
      await more.click();
      const sheet = page.getByRole("dialog", { name: "More workspace pages" });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("link", { name: "Learning Path" })).toBeVisible();
      await expect(sheet.getByRole("link", { name: "Community" })).toBeVisible();
      await expect(sheet.getByRole("link", { name: "Settings" })).toBeVisible();
      await expect(sheet.getByRole("button", { name: /Log out/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(more).toBeFocused();
    });

    test("keeps job search visible and above the dock", async ({ page }) => {
      await page.goto("/jobs");
      const search = page.locator("#jobs-search");
      await expect(search).toBeVisible();
      const searchBox = await search.boundingBox();
      const dock = page.locator(".workbench-bottom-bar");
      const dockBox = await dock.boundingBox();
      expect(searchBox).not.toBeNull();
      expect(dockBox).not.toBeNull();
      if (!searchBox || !dockBox) return;
      expect(searchBox.y + searchBox.height).toBeLessThanOrEqual(dockBox.y);
    });
  });
});
