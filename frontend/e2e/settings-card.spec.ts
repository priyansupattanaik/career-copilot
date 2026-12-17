import { test, expect } from "@playwright/test";

async function expectReadableSections(page: import("@playwright/test").Page) {
  const cards = page.locator(".settings-card");
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(1);
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);
    const box = await card.evaluate((el) => {
      const computed = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        top: parseFloat(computed.paddingTop),
        right: parseFloat(computed.paddingRight),
        bottom: parseFloat(computed.paddingBottom),
        left: parseFloat(computed.paddingLeft),
        overflow: el.scrollWidth - el.clientWidth,
        width: rect.width,
      };
    });
    expect(box.top).toBeGreaterThanOrEqual(16);
    expect(box.bottom).toBeGreaterThanOrEqual(16);
    expect(box.left).toBeGreaterThanOrEqual(16);
    expect(box.right).toBeGreaterThanOrEqual(16);
    expect(box.overflow).toBeLessThanOrEqual(1);
    expect(box.width).toBeGreaterThan(0);
  }
}

test.describe("Settings Card Layout and Padding", () => {
  test.beforeEach(async ({ context }) => {
    await context.addCookies([
      {
        name: "career_copilot_demo",
        value: "1",
        domain: "127.0.0.1",
        path: "/",
      },
    ]);
  });

  test("settings account cards have proper padding and text does not collide with borders", async ({
    page,
  }) => {
    await page.goto("/settings/account");
    await expect(page.locator(".settings-page")).toBeVisible();

    const cards = page.locator(".settings-card");
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      const padding = await card.evaluate((el) => {
        const computed = window.getComputedStyle(el);
        return {
          top: parseFloat(computed.paddingTop),
          right: parseFloat(computed.paddingRight),
          bottom: parseFloat(computed.paddingBottom),
          left: parseFloat(computed.paddingLeft),
        };
      });

      // Cards must have generous internal padding (>= 20px)
      expect(padding.top).toBeGreaterThanOrEqual(20);
      expect(padding.bottom).toBeGreaterThanOrEqual(20);
      expect(padding.left).toBeGreaterThanOrEqual(20);
      expect(padding.right).toBeGreaterThanOrEqual(20);

      // Verify first child element has margin-top <= 0 so it doesn't push into or cross the border
      const firstChildMarginTop = await card.evaluate((el) => {
        const first = el.firstElementChild;
        if (!first) return 0;
        return parseFloat(window.getComputedStyle(first).marginTop);
      });
      expect(firstChildMarginTop).toBeLessThanOrEqual(0);
    }
  });

  test("settings preferences cards have proper padding", async ({ page }) => {
    await page.goto("/settings/preferences");
    await expect(page.locator(".settings-page")).toBeVisible();

    const cards = page.locator(".settings-card");
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(1);

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      const padding = await card.evaluate((el) => {
        const computed = window.getComputedStyle(el);
        return {
          top: parseFloat(computed.paddingTop),
          left: parseFloat(computed.paddingLeft),
        };
      });
      expect(padding.top).toBeGreaterThanOrEqual(20);
      expect(padding.left).toBeGreaterThanOrEqual(20);
    }
  });

  test("settings privacy cards have proper padding", async ({ page }) => {
    await page.goto("/settings/privacy");
    await expect(page.locator(".settings-page")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Camera, Ask each session" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Microphone, Ask each session" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: /Recording retention/ })).toBeVisible();

    const cards = page.locator(".settings-card");
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      const padding = await card.evaluate((el) => {
        const computed = window.getComputedStyle(el);
        return {
          top: parseFloat(computed.paddingTop),
          left: parseFloat(computed.paddingLeft),
        };
      });
      expect(padding.top).toBeGreaterThanOrEqual(20);
      expect(padding.left).toBeGreaterThanOrEqual(20);
    }
  });

  for (const width of [390, 1440]) {
    test(`profile sections stay padded and inside the viewport at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/settings/profile");
      await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
      await expectReadableSections(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});
