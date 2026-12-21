import { test, expect } from "@playwright/test";

test("keyboard trace draws lime from the focused requirement and dims the others", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.goto("/");
  const requirements = page.locator(".lr-v1-req");
  await expect(requirements.first()).toHaveAttribute("aria-pressed", "true");
  await page.locator(".lr-v1-req").first().waitFor();

  // Reach the second requirement by keyboard from the segmented role control.
  await page.getByRole("tab", { name: "Marketing", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".lr-v1-req").first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".lr-v1-req").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(requirements.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lr-v1-resume-sheet .lr-hl.is-drawn")).toHaveText("FastAPI");
  const trace = page.locator(".lr-connector-svg");
  await expect(trace).toBeVisible();
  await expect(trace.locator("path, line")).not.toHaveCount(0);
  const stroke = await trace.locator(".lr-connector-casing").evaluate(el => getComputedStyle(el).stroke);
  expect(stroke).toBe("rgb(198, 255, 26)");
  const duration = await trace.locator("path").first().evaluate(el => getComputedStyle(el).animationDuration);
  expect(duration).toBe("0.5s");

  await expect(page.locator(".lr-v1-resume-sheet .lr-proof-line.is-dimmed")).toHaveCount(3);
  await expect(requirements.first()).toHaveAttribute("aria-pressed", "false");

  // Keyboard focus stays visible on the requirement.
  const outline = await page.locator(".lr-v1-req").nth(1).evaluate(el => {
    const style = getComputedStyle(el);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThanOrEqual(2);

  // Docker is not found: no trace, violet underline, honest copy.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator(".lr-v1-req").last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".lr-connector-svg")).toHaveCount(0);
  await expect(requirements.last()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lr-proof-line.is-missing")).toContainText("Only add it");
  await expect(page.locator(".lr-v1-result")).toContainText("3 of 4 found");
});

test("reduced motion shows static final frames and does not autoplay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.goto("/");
  const requirements = page.locator(".lr-v1-req");
  await expect(requirements.first()).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(2200);
  await expect(requirements.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lr-connector-svg")).toHaveCount(0);

  const chapters = page.locator(".lr-chapter-btn");
  await expect(chapters).toHaveCount(4);
  for (const chapter of await chapters.all()) {
    await chapter.click();
    await expect(chapter).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".lr-story-stage")).toBeVisible();
    await expect(page.locator(".lr-story-stage")).toHaveCSS("opacity", "1");
  }
  await expect(page.locator(".lp-scene video")).toHaveCount(0);
});

test("sticky mobile check bar appears after the hero and clears the footer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#home-hero-title")).toBeVisible();
  await expect(page.locator(".lr-mobile-bar.is-visible")).toHaveCount(0);

  await page.locator("#practice").evaluate(el => el.scrollIntoView({ block: "start" }));
  const bar = page.locator(".lr-mobile-bar.is-visible");
  await expect(bar).toBeVisible();
  const link = bar.locator("a");
  await expect(link).toBeVisible();
  await expect(link).toContainText("Check my resume");
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  const position = await bar.evaluate(el => getComputedStyle(el).position);
  expect(position).toBe("fixed");

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".lr-mobile-bar.is-visible")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`no horizontal overflow in ${theme} from 320 to 2560 on both marketing pages`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
    for (const path of ["/", "/teams"]) {
      await page.goto(path);
      await page.locator("h1").first().waitFor();
      for (const width of [320, 390, 768, 1024, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: 844 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(overflow, `${path} at ${width}px`).toBe(0);
      }
    }
  });
}
