import { defineConfig, devices } from "@playwright/test";

/** Landing checks on Firefox and WebKit. Chromium stays on playwright.config.ts. */
export default defineConfig({
  testDir: "./e2e",
  retries: 0,
  workers: 1,
  use: { baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000" },
  projects: [
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
