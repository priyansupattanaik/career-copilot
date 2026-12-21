import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, path = "/", theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => localStorage.setItem("career-copilot-theme", t), theme);
  await page.goto(path);
  await page.locator(".lh").waitFor();
  await page.evaluate(() => document.fonts.ready);
  // WebKit leaves document.hasFocus() false until the page is activated, and toBeFocused then reports "inactive".
  await page.bringToFront();
  await page.evaluate(() => window.focus());
}

test.describe("Liquid landing header", () => {
  test("desktop renders the liquid layers with the goo filter and sharp content", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await expect(page.locator("header.lh")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.locator("svg filter#goo")).toHaveCount(1);
    await expect(page.locator(".lh .goo")).toHaveCSS("filter", /goo/);
    await expect(page.locator(".lh .lh-content")).toHaveCSS("filter", "none");
    await expect(page.locator(".lh")).toHaveAttribute("data-flat", "false");
    const header = await page.locator(".lh").boundingBox();
    expect(header?.height).toBe(72);
  });

  test("keyboard navigation moves the indicator, opens Platform, and Escape returns focus", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await page.keyboard.press("Tab"); // skip link
    await page.keyboard.press("Tab"); // brand
    await expect(page.locator(".lh-brand").first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator('[data-lh-item="practice"]')).toBeFocused();
    await expect(page.locator(".lh")).toHaveAttribute("data-flat", "true");
    await expect(page.locator(".lh .goo")).toHaveCSS("filter", "none");
    const outline = await page.locator('[data-lh-item="practice"]').evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");
    await page.keyboard.press("Tab");
    await expect(page.locator('[data-lh-item="system"]')).toBeFocused();
    await page.keyboard.press("Tab");
    const platform = page.getByRole("button", { name: "Platform", exact: true });
    await expect(platform).toBeFocused();
    await expect(platform).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(platform).toHaveAttribute("aria-expanded", "true");
    const panelId = await platform.getAttribute("aria-controls");
    await expect(page.locator("#" + panelId)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator("#" + panelId + " a").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(platform).toHaveAttribute("aria-expanded", "false");
    await expect(platform).toBeFocused();
  });

  test("Platform closes when focus leaves and on outside click", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    const platform = page.getByRole("button", { name: "Platform", exact: true });
    await platform.click();
    await expect(platform).toHaveAttribute("aria-expanded", "true");
    await page.mouse.click(30, 600);
    await expect(platform).toHaveAttribute("aria-expanded", "false");
    await platform.click();
    const panel = page.locator(".lh-panel");
    const links = panel.locator("a");
    const count = await links.count();
    for (let i = 0; i < count + 1; i++) await page.keyboard.press("Tab");
    await expect(platform).toHaveAttribute("aria-expanded", "false");
  });

  test("scroll past 80px splits the body, deep scrolling keeps navigation visible without shifting content", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const lh = page.locator(".lh");
    const before = await lh.boundingBox();
    const mainTop = await page.locator("main").evaluate((m) => m.getBoundingClientRect().top + window.scrollY);
    await page.evaluate(() => window.scrollTo(0, 300));
    await expect(lh).toHaveAttribute("data-split", "true");
    await expect.poll(async () => page.locator(".goo").evaluate((g) => (g.closest(".lh") as HTMLElement).dataset.sep)).toBe("1.000");
    await page.evaluate(() => window.scrollTo(0, 1600));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1500);
    await expect(lh).toHaveAttribute("data-hidden", "false");
    await expect(lh).toBeInViewport();
    await page.mouse.wheel(0, -200);
    await expect(lh).toHaveAttribute("data-hidden", "false");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(lh).toHaveAttribute("data-split", "false");
    await page.waitForTimeout(900);
    const after = await lh.boundingBox();
    expect(after?.height).toBe(before?.height);
    expect(await page.locator("main").evaluate((m) => m.getBoundingClientRect().top + window.scrollY)).toBe(mainTop);
  });

  test("mobile menu: focus enters, is trapped, Escape and close return focus, background inert and scroll locked", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await expect(page.locator(".lh")).toHaveCSS("height", "64px");
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const dialog = page.getByRole("dialog", { name: "Mobile navigation" });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");
    expect(await page.evaluate(() => document.getElementById("main-content")!.hasAttribute("inert"))).toBe(true);
    const box = await dialog.boundingBox();
    expect(box?.width).toBe(390);
    expect(box?.height).toBe(844);
    await page.keyboard.press("Shift+Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.getElementById("main-content")!.hasAttribute("inert"))).toBe(false);
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
    await trigger.click();
    await dialog.getByRole("button", { name: "Close menu" }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("tablet shows the shortened nav and moves Community and Team into Platform", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await open(page);
    await expect(page.locator('[data-lh-item="practice"]')).toBeVisible();
    await expect(page.locator('[data-lh-item="community"]')).toBeHidden();
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeHidden();
    await page.getByRole("button", { name: "Platform", exact: true }).click();
    await expect(page.locator(".lh-panel").getByRole("link", { name: /Community/ })).toBeVisible();
    await expect(page.locator(".lh-panel").getByRole("link", { name: /Team/ })).toBeVisible();
  });

  test("current page is marked with aria-current", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/teams");
    await expect(page.locator('[data-lh-item="teams"]')).toHaveAttribute("aria-current", "page");
    await expect(page.locator('[data-lh-item="community"]')).not.toHaveAttribute("aria-current", "page");
  });

  test("theme toggle keeps its behaviour and storage", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/", "light");
    const toggle = page.locator(".lh-actions .lh-theme");
    await expect(toggle).toHaveAttribute("aria-label", "Theme: light. Switch to dark mode.");
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => localStorage.getItem("career-copilot-theme"))).toBe("dark");
    await page.reload();
    await toggle.click(); // the init script resets storage to light on reload
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  for (const reducedMotion of ["reduce"] as const) {
    test("reduced motion uses the flat fallback without filter or springs", async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page);
      await expect(page.locator(".lh")).toHaveAttribute("data-flat", "true");
      await expect(page.locator(".lh .goo")).toHaveCSS("filter", "none");
      await page.locator('[data-lh-item="system"]').hover();
      const o = await page.locator(".goo").evaluate((g) => (g.closest(".lh") as HTMLElement).dataset.hovO);
      expect(o).toBe("1.000");
      await page.evaluate(() => window.scrollTo(0, 300));
      await page.waitForTimeout(100);
      expect(await page.locator(".goo").evaluate((g) => (g.closest(".lh") as HTMLElement).dataset.sep)).toBe("1.000");
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test("no horizontal overflow from 320 to 2560, at 200% zoom and with long labels in " + theme, async ({ page }) => {
      await open(page, "/", theme);
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      for (const width of [320, 360, 390, 479, 480, 600, 767, 768, 900, 1023, 1024, 1280, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(150);
        expect(await overflow(), "width " + width).toBeLessThanOrEqual(0);
      }
      // 200% browser zoom on a 1280px window is equivalent to a 640px layout viewport.
      await page.setViewportSize({ width: 640, height: 450 });
      await page.waitForTimeout(150);
      expect(await overflow(), "200% zoom").toBeLessThanOrEqual(0);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => {
        document.querySelectorAll<HTMLElement>(".lh-links .lp-nav-link, .lh-actions .lp-nav-link, .lh-cta span:first-child").forEach((el) => {
          const target = el.matches(".lp-nav-link") ? (el.querySelector("span") ?? el) : el;
          target.textContent = (target.textContent ?? "") + " und weitere Möglichkeiten";
        });
      });
      await page.waitForTimeout(300);
      for (const width of [1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(200);
        expect(await overflow(), "long labels at " + width).toBeLessThanOrEqual(0);
      }
    });
  }
});
