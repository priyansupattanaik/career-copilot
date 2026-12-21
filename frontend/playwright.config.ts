import { defineConfig, devices } from "@playwright/test";

const e2ePort = process.env.FRONTEND_PORT || process.env.PORT || "3000";
// Keep the bundled demo build outside dist. Production deliberately ignores demo cookies.
const preview = process.env.E2E_PREVIEW === "development"
  ? "preview --outDir ../audit-output/test-browser-build "
  : process.env.E2E_PREVIEW === "1" ? "preview " : "";
const e2eBase = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  // Lazy route chunks can take longer than the 5 s default to compile on a cold local Vite dev server.
  // This only extends the wait for each assertion; every assertion still has to pass.
  expect: { timeout: 15_000 },
  use: {
    baseURL: e2eBase,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : {
        command: `node node_modules/vite/bin/vite.js ${preview}--host 127.0.0.1 --port ${e2ePort}`,
        url: e2eBase,
        reuseExistingServer: true,
        timeout: 120_000,
        // Test-only provider configuration. The Vite root is ./frontend, so a
        // repository-root .env is never loaded here and the browser Supabase
        // client reports itself unconfigured, which is why the Google
        // initiation test used to observe zero authorize requests. These are
        // synthetic fixture values, never real credentials, and they are only
        // injected when the provider test run asks for them so the default
        // suite keeps exercising the unconfigured fallback.
        env: {
          ...process.env,
          ...(process.env.E2E_SUPABASE_FIXTURE === "1"
            ? {
                VITE_SUPABASE_URL: "http://127.0.0.1:54321",
                VITE_SUPABASE_PUBLISHABLE_KEY: "synthetic-public-anon-key",
              }
            : {}),
        },
      },
});
