import { test, expect } from "@playwright/test";

const widths = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

for (const theme of ["light", "dark"] as const) {
  test(`landing boxes stay clear in ${theme}`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
    await page.goto("/");
    await page.locator("#home-hero-title").waitFor();
    for (const viewport of widths) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => document.fonts.ready);
      const report = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const mark = document.querySelector(".lr-hero-copy");
        const stroke = mark?.querySelector("#home-hero-title");
        const next = mark?.querySelector(".lr-lead");
        const boxes = (node: Element | null | undefined) => (node ? node.getBoundingClientRect() : null);
        const strokeBox = boxes(stroke ?? null);
        const nextBox = boxes(next ?? null);
        const strokeHitsNext = Boolean(
          strokeBox && nextBox &&
          strokeBox.bottom > nextBox.top + 1 &&
          strokeBox.right > nextBox.left &&
          strokeBox.left < nextBox.right,
        );
        const header = document.querySelector(".lh");
        const title = document.querySelector("#home-hero-title");
        const headerBox = boxes(header);
        const titleBox = boxes(title);
        const headerHitsTitle = Boolean(
          headerBox && titleBox && headerBox.bottom > titleBox.top + 1 && headerBox.right > titleBox.left && headerBox.left < titleBox.right,
        );
        const rail = document.querySelector(".lr-proof-rail");
        const frame = document.querySelector(".lr-hero-grid");
        const railBox = rail && getComputedStyle(rail).display !== "none" ? boxes(rail) : null;
        const frameBox = boxes(frame);
        const railHitsFrame = Boolean(
          railBox && frameBox && railBox.right > frameBox.left + 1 && railBox.left < frameBox.right,
        );
        const scenes = [...document.querySelectorAll(innerWidth <= 960 ? ".lr-story-mobile-tabs button" : ".lr-chapter-btn")].map(scene => ({
          height: scene.getBoundingClientRect().height,
          text: (scene.textContent ?? "").replace(/\s+/g, " ").trim().length,
        }));
        return { overflow, strokeHitsNext, headerHitsTitle, railHitsFrame, scenes };
      });
      expect(report.overflow, `${viewport.width} overflow`).toBeLessThanOrEqual(0);
      expect(report.strokeHitsNext, `${viewport.width} highlighter`).toBe(false);
      expect(report.headerHitsTitle, `${viewport.width} header`).toBe(false);
      expect(report.railHitsFrame, `${viewport.width} rail`).toBe(false);
      expect(report.scenes.length).toBe(4);
      for (const scene of report.scenes) {
        expect(scene.height, `${viewport.width} scene height`).toBeGreaterThan(40);
        expect(scene.text, `${viewport.width} scene text`).toBeGreaterThan(viewport.width <= 960 ? 0 : 20);
      }
      if ((viewport.width === 1366 && viewport.height === 768) || (viewport.width === 1440 && viewport.height === 900)) {
        const boardBottom = await page.locator(".lr-hero-board").boundingBox();
        expect(boardBottom, "board").toBeTruthy();
        expect((boardBottom?.y ?? 0) + (boardBottom?.height ?? 0), `${viewport.width} hero board`).toBeLessThanOrEqual(viewport.height);
      }
    }
  });
}
