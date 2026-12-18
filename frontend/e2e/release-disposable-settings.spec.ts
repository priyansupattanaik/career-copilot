import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("disposable privacy preferences and browser-initiated account erasure", async ({ page, context, baseURL }) => {
  // Account erasure on the disposable stack can take over 10 s; keep the default 30 s test budget from cutting it off.
  test.setTimeout(90_000);
  const manifest = process.env.RC_DISPOSABLE_MANIFEST;
  test.skip(!manifest, "Requires the release harness's dedicated disposable deletion account.");
  const stack = JSON.parse(await readFile(manifest!, "utf8"));
  expect(stack.token_c).toBeTruthy();
  const upstream = new URL(stack.uvicorn);
  const frontend = new URL(baseURL!);
  for (const url of [upstream, frontend]) expect(url.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== frontend.origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const path = url.pathname.replace(/^\/api\/(backend|v1)/, "/api/v1");
    const response = await route.fetch({ url: upstream.origin + path + url.search, maxRedirects: 0 });
    return route.fulfill({ response });
  });
  await page.addInitScript((token: string) => {
    localStorage.setItem("career_copilot_access_token", token);
  }, stack.token_c);
  await page.goto("/settings/privacy");
  await page.getByRole("heading", { name: "Camera and microphone" }).scrollIntoViewIfNeeded();
  const camera = page.getByRole("combobox", { name: "Camera, Ask each session" });
  const mic = page.getByRole("combobox", { name: "Microphone, Ask each session" });
  const retention = page.getByRole("combobox", { name: /Recording retention/ });
  for (const field of [camera, mic, retention]) await expect(field).toBeVisible();
  await camera.click();
  await page.getByRole("option", { name: "Disabled" }).click();
  await mic.click();
  await page.getByRole("option", { name: "Allowed" }).click();
  await page.getByRole("button", { name: "Save device preferences" }).click();
  await expect(page.getByText(/Device preferences saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Camera, Disabled" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Microphone, Allowed" })).toBeVisible();

  await page.goto("/settings/account");
  const trigger = page.getByRole("button", { name: "I want to delete my account" });
  await trigger.click();
  const email = page.getByRole("textbox", { name: /Confirm your account email/ });
  await expect(email).toBeFocused();
  const submit = page.getByRole("button", { name: "Permanently delete account" });
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await email.fill("closure-c@career-copilot.local");
  await page.getByPlaceholder("DELETE MY ACCOUNT").fill("DELETE MY ACCOUNT");
  await expect(submit).toBeEnabled();
  if (process.env.RC_EVIDENCE_DIR) await page.screenshot({ path: process.env.RC_EVIDENCE_DIR + "/deletion-confirmation.png" });
  const deletion = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().includes("/account"));
  await submit.click();
  expect((await deletion).status()).toBe(204);
  const session = await context.request.post(upstream.origin + "/api/v1/auth/session", {
    headers: { Authorization: "Bearer " + stack.token_c },
  });
  expect(session.status()).toBe(401);
});
