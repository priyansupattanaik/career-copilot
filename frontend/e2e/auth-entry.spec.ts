import { expect, test, type Page } from "@playwright/test";

const email = "candidate@example.invalid";
const synthetic = "fixture-password-8";

async function open(page: Page, route: string) {
  await page.goto(route, { waitUntil: "commit" });
  await expect(page.locator(".auth-page")).toBeVisible({ timeout: 15_000 });
}

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && request.method() === "GET" && !url.pathname.startsWith("/api")) await route.continue();
    else await route.abort();
  });
});

test("preserves resume, interview and onboarding intent through both forms", async ({ page }) => {
  for (const path of ["/resume-analysis?tab=upload", "/mock-interview/preparation", "/onboarding"]) {
    await open(page, path);
    expect(new URL(page.url()).searchParams.get("next")).toBe(path);
    await page.getByRole("link", { name: "Create an account" }).click();
    expect(new URL(page.url()).searchParams.get("next")).toBe(path);
    await expect(page.getByRole("heading", { name: "Create your account.", exact: true })).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(synthetic);
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    expect(new URL(page.url()).searchParams.get("next")).toBe(path);
    await expect(page.getByRole("heading", { name: "Welcome back.", exact: true })).toBeVisible();
    expect(await page.getByLabel("Password", { exact: true }).inputValue()).toBe("");
    await page.goBack();
    expect(new URL(page.url()).pathname).toBe("/sign-up");
    await expect(page.getByRole("heading", { name: "Create your account.", exact: true })).toBeVisible();
    expect(await page.getByLabel("Password", { exact: true }).inputValue()).toBe("");
    await page.goForward();
    expect(new URL(page.url()).searchParams.get("next")).toBe(path);
  }
});

test("mobile form starts with the shared brand and a fully visible identifier", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/sign-in");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /Onest/);
  await expect(page.getByRole("link", { name: "Career Copilot home" })).toBeVisible();
  const identifier = page.getByLabel("Email, phone, or username");
  const box = await identifier.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(568);
  await expect(identifier).toHaveCSS("font-family", /Onest/);
  await expect(page.locator(".auth-surface")).toHaveCSS("animation-name", "none");
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(identifier).toBeFocused();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByRole("link", { name: "Career Copilot home" })).toBeVisible();
  await expect(page.locator(".auth-page form input")).toHaveCount(6);
  const phone = page.getByLabel("Mobile number", { exact: true });
  expect((await phone.boundingBox())!.width).toBeGreaterThan(135);
  await phone.fill("123456789012345");
  await expect(phone).toHaveValue("123456789012345");
  await page.getByRole("button", { name: /Country code/ }).click();
  await expect(page.getByRole("dialog", { name: "Country codes" })).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search country or code" });
  await search.fill("Canada");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: /Country code: Canada/ })).toBeFocused();
});

test("toggles independent passwords and clears linked custom validation on correction", async ({ page }) => {
  await open(page, "/sign-up");
  await page.getByLabel("Full name").fill("Sample Candidate");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Username", { exact: true }).fill("sample_candidate");
  await page.getByLabel("Mobile number", { exact: true }).fill("1234");
  const password = page.getByLabel("Password", { exact: true });
  const confirmation = page.getByLabel("Confirm password", { exact: true });
  await password.fill(synthetic);
  await confirmation.fill("different-fixture");
  await expect(password).toHaveAccessibleDescription("Use at least 8 characters.");
  const reveal = page.getByRole("button", { name: "Show Password", exact: true });
  await expect(page.getByRole("button", { name: "Show Confirm password", exact: true })).toBeVisible();
  await reveal.press("Space");
  await expect(password).toHaveAttribute("type", "text");
  await expect(confirmation).toHaveAttribute("type", "password");
  const submissions: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && /\/auth\/(v1\/signup|sign-up)(\?|$)/.test(request.url())) submissions.push(request.url());
  });
  await page.getByRole("button", { name: "Hide Password", exact: true }).click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Create account" }).click();
  const phone = page.getByLabel("Mobile number", { exact: true });
  await expect(phone).toBeFocused();
  await expect(phone).toHaveAccessibleDescription(/Enter a mobile number/);
  await expect(confirmation).toHaveAttribute("aria-invalid", "true");
  await expect(confirmation).toHaveAccessibleDescription("Passwords do not match.");
  await confirmation.fill(synthetic);
  await expect(confirmation).not.toHaveAttribute("aria-invalid", "true");
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  expect(submissions).toEqual([]);
});

test("debounces availability and keeps the latest applicable result", async ({ page }) => {
  await page.route("**/public/username-availability?*", async route => {
    const value = new URL(route.request().url()).searchParams.get("username");
    if (value === "slow_candidate") await new Promise(resolve => setTimeout(resolve, 700));
    await route.fulfill({
      json: value === "slow_candidate" ? { available: true } : { available: false, suggestions: ["candidate_02"] },
    }).catch(() => undefined);
  });
  await open(page, "/sign-up");
  const username = page.getByLabel("Username", { exact: true });
  await username.fill("slow_candidate");
  await expect(page.getByText("Checking availability…")).toBeVisible();
  await username.fill("current_candidate");
  await expect(username).toHaveAttribute("aria-invalid", "true");
  await expect(username).toHaveAccessibleDescription(/already taken/);
  await page.getByRole("button", { name: "candidate_02" }).click();
  await expect(username).toHaveValue("candidate_02");
  await expect(username).toBeFocused();
});

test("guards duplicate requests and uses action-specific throttling and offline copy", async ({ page }) => {
  let count = 0;
  let offline = false;
  await page.route("**/auth/sign-in", async route => {
    count++;
    await new Promise(resolve => setTimeout(resolve, 250));
    if (offline) await route.abort("internetdisconnected");
    else await route.fulfill({ status: 429, json: { error: { code: "rate_limit", message: "Internal detail" } } });
  });
  await open(page, "/sign-in");
  await page.getByLabel("Email, phone, or username").fill("fixture_name");
  await page.getByLabel("Password", { exact: true }).fill(synthetic);
  await page.locator(".auth-form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  await expect(page.getByRole("button", { name: "Signing in…" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await expect(page.getByRole("alert")).toHaveText("Too many sign-in attempts. Wait a moment and try again.");
  expect(count).toBe(1);
  offline = true;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("We couldn't connect. Check your internet connection and try again.");
});

test("recovery and callback failure provide one safe exit without raw details", async ({ page }) => {
  await open(page, "/forgot-password?next=%2Fresume-analysis%3Ftab%3Dupload");
  await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveCount(1);
  await expect(page.locator("form")).toHaveCount(0);
  await open(page, "/auth/callback?error=access_denied&error_description=fixture-internal-text&next=%2Fonboarding");
  await expect(page.getByRole("heading", { name: "We couldn't complete your sign-in." })).toBeVisible();
  await expect(page.locator(".auth-page")).not.toContainText("fixture-internal-text");
  await page.getByRole("link", { name: "Back to sign in" }).click();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/onboarding");
  await open(page, "/auth/confirm?type=signup");
  await expect(page.getByRole("heading", { name: "We couldn't verify your email." })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
});

test("keeps theme changes across auth routes and reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await open(page, "/sign-in");
  await page.getByRole("button", { name: /switch to dark mode/i }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByRole("button", { name: /switch to light mode/i })).toBeVisible();
});

test("paired signup password placeholders fit beside independent 44px visibility controls", async ({ page }) => {
  for (const width of [390, 779, 780, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/sign-up");
    const fields = await page.locator(".auth-password").evaluateAll(groups => groups.map(group => {
      const input = group.querySelector("input")!;
      const button = group.querySelector("button")!;
      const style = getComputedStyle(input);
      const canvas = document.createElement("canvas").getContext("2d")!;
      canvas.font = style.font;
      return {
        fontSize: style.fontSize,
        available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        text: canvas.measureText(input.placeholder).width,
        hitArea: button.getBoundingClientRect(),
        overlaps: input.getBoundingClientRect().right > button.getBoundingClientRect().left,
      };
    }));
    for (const field of fields) {
      expect(field.fontSize).toBe("16px");
      expect(field.available).toBeGreaterThan(field.text);
      expect(field.hitArea.width).toBeGreaterThanOrEqual(44);
      expect(field.hitArea.height).toBeGreaterThanOrEqual(44);
      expect(field.overlaps).toBe(false);
    }
  }
});

test("a direct verified query does not claim email verification", async ({ page }) => {
  await open(page, "/sign-in?verified=1&next=%2Fonboarding");
  await expect(page.getByText("Email verified. Sign in to continue.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/sign-up?next=%2Fonboarding");
});

test("password update guards duplicates and clears a linked current-password rejection", async ({ page }) => {
  await open(page, "/reset-password");
  await expect(page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/sign-in?next=%2Freset-password");
  await page.addInitScript(() => localStorage.setItem("career_copilot_access_token", "synthetic-browser-fixture"));
  let attempts = 0;
  await page.route("**/auth/update-password", async route => {
    attempts++;
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({ status: 401, json: { error: { code: "invalid_current_password", message: "Fixture-only failure" } } });
  });
  await open(page, "/reset-password");
  const current = page.getByLabel("Current password", { exact: true });
  await current.fill(synthetic);
  await page.getByLabel("New password", { exact: true }).fill("new-fixture-password");
  await page.getByLabel("Confirm new password", { exact: true }).fill("new-fixture-password");
  await page.locator(".auth-form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  await expect(page.getByRole("button", { name: "Updating password…" })).toBeDisabled();
  await expect(current).toHaveAccessibleDescription(/current password is incorrect/i);
  await expect(current).toBeFocused();
  expect(attempts).toBe(1);
  await current.fill("corrected-fixture");
  await expect(current).not.toHaveAttribute("aria-invalid", "true");
});

test("signup provisions one app session, logout clears it and manual login restores access", async ({ page }) => {
  const calls: string[] = [];
  const user = { id: "00000000-0000-4000-8000-000000000007", email };
  const sessionKey = "career_copilot_access_token";
  await page.route("**/public/username-availability?*", route => route.fulfill({ json: { available: true } }));
  await page.route("**/auth/v1/**", route => {
    calls.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.route("**/auth/sign-up", async route => {
    calls.push("provision");
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ email, username: "sample_candidate", full_name: "Sample Candidate" });
    expect(body).not.toHaveProperty("access_token");
    await route.fulfill({ status: 201, json: { user, access_token: "registration-session" } });
  });
  await page.route("**/auth/sign-out", route => {
    calls.push("clear");
    return route.fulfill({ status: 204 });
  });
  await page.route("**/auth/sign-in", route => {
    calls.push("manual");
    return route.fulfill({ json: { user, access_token: "manual-session" } });
  });
  await page.route("**/auth/session", route => route.fulfill({ json: { user } }));
  await open(page, "/sign-up?next=%2Fonboarding");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
  await expect(page.locator(".auth-page")).not.toContainText(/verification email|Resend/);
  await page.locator("#full-name").fill("Sample Candidate");
  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-username").fill("sample_candidate");
  await page.locator("#mobile-number").fill("9876543210");
  await page.locator("#signup-password").fill(synthetic);
  await page.locator("#signup-confirmation").fill(synthetic);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  expect(calls).toEqual(["provision"]);
  expect(await page.evaluate(key => localStorage.getItem(key), sessionKey)).toBe("registration-session");
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Log out", exact: true }).first().click();
  await expect(page).toHaveURL(/\/sign-in\?signedOut=1$/);
  expect(calls).toEqual(["provision", "clear"]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /access_token|auth-token|copilot-signup/.test(k)))).toEqual([]);
  await open(page, "/sign-in?next=%2Fonboarding");
  await page.locator("#identifier").fill(email);
  await page.locator("#password").fill(synthetic);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  expect(calls).toEqual(["provision", "clear", "manual"]);
  expect(await page.evaluate(key => localStorage.getItem(key), sessionKey)).toBe("manual-session");
});
