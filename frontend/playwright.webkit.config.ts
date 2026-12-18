import { defineConfig, devices } from "@playwright/test";

// One-off WebKit check for the liquid header. Not the default suite.
export default defineConfig({
  testDir: "./e2e",
  retries: 0,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:3211" },
  projects: [{ name: "webkit", use: { ...devices["Desktop Safari"] } }],
});
