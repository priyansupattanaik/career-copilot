import { test, expect } from "@playwright/test";

test.describe("App Navigation & Routing", () => {
  test("loads landing page successfully", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toBeVisible();
  });

  test("signed-out /resume-studio is guarded and preserves the next target", async ({ page }) => {
    await page.goto("/resume-studio");
    // The authentication guard must stay effective for the legacy route.
    await expect(page).toHaveURL(/\/sign-in\?/);
    await expect(page).toHaveURL(/next=%2Fresume-studio/);
    await expect(page.getByRole("heading", { name: "Welcome back." })).toBeVisible();
  });

  test("authenticated /resume-studio redirects to /resume-analysis", async ({ page }) => {
    await page.route(/\/api\/(backend|v1)\//, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/session")) {
        expect(route.request().headers().authorization).toBe("Bearer synthetic-browser-fixture");
        return route.fulfill({ json: { user: { id: "resume-redirect-fixture" } } });
      }
      if (path.endsWith("/me/bootstrap")) {
        return route.fulfill({ json: { profile: null, active_resume: null, counts: {} } });
      }
      return route.fulfill({ json: [] });
    });
    await page.addInitScript(() => {
      localStorage.setItem("career_copilot_access_token", "synthetic-browser-fixture");
    });
    await page.goto("/resume-studio");
    await expect(page).toHaveURL(/\/resume-analysis\/?$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
