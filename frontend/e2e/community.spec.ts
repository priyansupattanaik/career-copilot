import { expect, test, type Page } from "@playwright/test";

const person = {
  username: "example_user", full_name: "Alex Example", current_role: "Developer",
  target_role: "AI engineer", location: "Bengaluru",
};

async function openDirectory(page: Page, baseURL: string) {
  await page.addInitScript(() => localStorage.setItem("career_copilot_access_token", "synthetic-test-marker"));
  let failed = false;
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/auth/session")) return route.fulfill({ json: { user: { id: "synthetic" } } });
    if (url.pathname.endsWith("/me/bootstrap")) return route.fulfill({ json: {
      profile: { full_name: "Synthetic Candidate", profile_completion: 100 },
      workspace: { has_confirmed_resume: true, profile_completion: 100 }, counts: {},
    } });
    if (!url.pathname.endsWith("/public/profiles/search")) return route.fulfill({ json: {} });
    const q = url.searchParams.get("q");
    if (q === "retry" && !failed) {
      failed = true;
      return route.fulfill({ status: 422, json: { error: { code: "invalid_query", message: "Invalid search" } } });
    }
    if (q === "empty") return route.fulfill({ json: [] });
    if (url.searchParams.has("cursor")) return route.fulfill({ json: {
      items: [person, { username: "other_example", full_name: "B".repeat(80) }],
    } });
    return route.fulfill({ json: { items: [person], next_cursor: "next", has_more: true } });
  });
  await page.goto("/community");
  await expect(page.locator(".cc-search-input")).toBeVisible();
}

test("profile search, pagination, clear, validation and retry", async ({ page, baseURL }) => {
  await openDirectory(page, baseURL!);
  const input = page.locator(".cc-search-input");
  await input.fill("a");
  await input.press("Enter");
  await expect(page.locator(".cc-notice-error")).toBeVisible();
  await input.fill("empty");
  await expect(page.getByText("No published profiles matched that search.")).toBeVisible();
  await input.fill("retry");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".cc-card")).toHaveAttribute("href", "/example_user");
  await page.getByText("Load more results").click();
  await expect(page.locator(".cc-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Clear search and results" }).click();
  await expect(input).toBeFocused();
  await expect(page.locator(".cc-card")).toHaveCount(0);
});

test("repeating a search cannot append a superseded page", async ({ page, baseURL }) => {
  await openDirectory(page, baseURL!);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/public/profiles/search?*cursor=*", async route => {
    await wait;
    await route.fulfill({ json: { items: [{ username: "stale" }] } });
  });
  await page.getByRole("button", { name: "AI engineer", exact: true }).click();
  const pending = page.waitForRequest(request => request.url().includes("cursor=next"));
  await page.getByText("Load more results").click();
  await pending;
  await page.locator(".cc-search-input").press("Enter");
  await expect(page.getByText("Load more results")).toBeEnabled();
  release();
  await expect(page.locator(".cc-card")).toHaveCount(1);
});

for (const width of [375, 1280]) {
  test(`directory layouts at ${width}px`, async ({ page, baseURL }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.setViewportSize({ width, height: 920 });
    await openDirectory(page, baseURL!);
    for (const state of ["idle", "results"]) {
      if (state === "results") {
        await page.getByRole("button", { name: "AI engineer", exact: true }).click();
        await page.getByText("Load more results").click();
        await expect(page.locator(".cc-card")).toHaveCount(2);
      }
      for (const theme of ["light", "dark"]) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        await page.screenshot({ path: `../audit-output/community-${width}-${theme}-${state}.png`, animations: "disabled" });
        expect(await page.locator(".cc-header, .cc-search-form").evaluateAll(nodes =>
          nodes.every(node => getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)"))).toBe(true);
        expect(await page.locator(".cc-search-input").evaluate((input: HTMLInputElement) => {
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = getComputedStyle(input).font;
          return context.measureText(input.placeholder).width <= input.clientWidth;
        })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.locator(".cc-card, .cc-search-field, .cc-chip").evaluateAll(nodes =>
          nodes.every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
      }
    }
    expect(errors).toEqual([]);
  });
}
