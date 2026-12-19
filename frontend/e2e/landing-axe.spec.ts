import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  for (const path of ["/", "/teams"] as const) {
    test(`axe ${path} ${theme} has no serious or critical violations`, async ({ page }) => {
      await page.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await page.locator("h1").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
        .analyze();
      const serious = results.violations.filter(item => item.impact === "serious" || item.impact === "critical");
      expect(serious, JSON.stringify(serious.map(item => ({
        id: item.id,
        impact: item.impact,
        nodes: item.nodes.slice(0, 3).map(node => node.target),
      })), null, 2)).toEqual([]);
    });
  }
}
