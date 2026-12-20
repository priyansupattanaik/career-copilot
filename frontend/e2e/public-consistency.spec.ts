import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

for (const theme of ["light", "dark"] as const) {
  for (const route of ["/", "/teams", "/sign-in", "/sign-up", "/forgot-password"]) {
    test("public pages share branding on " + route + " in " + theme, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(route);
      const mark = page.locator("header .brand-mark img:visible").first();
      await expect(mark).toHaveAttribute("src", "/brand/career-copilot-" + theme + ".svg");
      await expect(mark).toHaveJSProperty("currentSrc", new URL(page.url()).origin + "/brand/career-copilot-" + theme + ".svg#still");
      await expect.poll(() => mark.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(mark).toHaveCSS("width", "26px");
      const action = page.locator("main .lp-primary, .teams-link, .auth-action:not(.auth-action-secondary)").first();
      await expect(action).toBeVisible();
      if (route === "/" || route === "/teams") {
        await expect(action).toHaveCSS("border-radius", "999px");
        if (route === "/teams") {
          await expect(action).toHaveText("LinkedIn");
          await action.hover();
        }
        await expect(action).toHaveCSS("background-color", "rgb(198, 255, 26)");
        await expect(page.locator(".lp-header .lh-bar")).toBeVisible();
        await expect(page.locator(".lp-footer a")).toHaveText([
          "Career Copilot", "Resume check", "Practice interview", "Study plan", "Jobs",
          "How it works", "Video practice", "Community", "Team", "Sign in", "Get started",
        ]);
      } else {
        await expect(action).toHaveCSS("background-color", "rgb(201, 245, 59)");
        await expect(action).toHaveCSS("border-radius", "14px");
      }
      for (const width of [1440, 768, 320]) {
        await page.setViewportSize({ width, height: 840 });
        await page.evaluate(() => document.fonts.ready);
        await expect(mark).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (route === "/teams") await page.screenshot({ path: test.info().outputPath(theme + width + ".png") });
      }
      expect(errors).toEqual([]);
    });
  }

  for (const [name, id] of [["Video practice", "practice"], ["How it works", "system"]]) {
    test("public pages share " + name + " navigation in " + theme, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.setViewportSize({ width: 320, height: 840 });
      await page.goto("/teams");
      await page.locator(".lp-footer").getByRole("link", { name }).click();
      await expect(page.locator("#" + id)).toBeInViewport();
      await expect(page.locator("#" + id)).toBeFocused();
    });
  }
}
