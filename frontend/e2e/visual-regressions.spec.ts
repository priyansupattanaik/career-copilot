import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`auth showcase follows the product palette in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    for (const route of ["/signin", "/signup"]) {
      await page.goto(route);
      await expect(page.locator(".auth-page")).toHaveCSS("background-color",
        theme === "dark" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)");
      await expect(page.locator(".auth-wave i").first()).toHaveCSS("background-color",
        theme === "dark" ? "rgb(198, 255, 26)" : "rgb(10, 10, 10)");
      await page.getByRole("button", { name: /Mock interview/ }).click();
      await expect(page.locator(".auth-detail")).toContainText("Practice question");
      const report = await new AxeBuilder({ page }).withRules(["color-contrast", "button-name", "label"]).analyze();
      expect(report.violations).toEqual([]);
    }
  });

  test(`mobile workspace fits the screen in ${theme}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "career_copilot_demo", value: "1", url: baseURL! }]);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/jobs", "/settings/profile", "/dashboard", "/resume-analysis"]) {
      await page.goto(route);
      await expect(page.locator(".feature-page, .tr-block, .ra-page, .jobs-radar-page").first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (route === "/settings/profile") await expect(page.getByRole("tablist", { name: "Profile sections" })).toBeVisible();
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), route).toBe(390);
      const report = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
      expect.soft(report.violations.flatMap(v => v.nodes.map(n => n.target)), route).toEqual([]);
    }
  });
}
