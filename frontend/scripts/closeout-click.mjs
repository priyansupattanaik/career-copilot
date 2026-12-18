import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { readFileSync, mkdirSync, appendFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";

const out = "../audit-output/career-copilot-modern-final-qualification";
mkdirSync(out + "/screens", { recursive: true });
const routes = Array.from(readFileSync("src/App.tsx", "utf8").matchAll(/path="([^"]+)"/g), m => m[1]);
const ids = { username: "sample_candidate", jobId: "demo-job-1", pathId: "demo-path-1", topicId: "demo-item-1", sessionId: "demo-interview-1", reportId: "demo-ats-1" };
const server = await createServer({ server: { port: 3188, host: "127.0.0.1", strictPort: true }, logLevel: "silent" });
const origin = "http://127.0.0.1:3188";
await server.listen();
try {
  if (process.argv.includes("--landing")) {
    const child = spawn(process.execPath, ["scripts/validate-landing.mjs", origin], { stdio: "inherit" });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", code => resolve(code ?? 1));
    });
  } else {
    const browser = await chromium.launch();
    try {
      const sizes = [[320,568],[360,800],[390,844],[430,932],[768,1024],[1024,768],[1280,720],[1440,900],[1920,1080]];
      const completed = new Set();
      if (process.argv.includes("--resume") && existsSync(out + "/views.jsonl")) {
        for (const line of readFileSync(out + "/views.jsonl", "utf8").trim().split("\n")) {
          const row = JSON.parse(line);
          if (row.file && existsSync(out + "/" + row.file)) completed.add(row.file);
        }
      }
      for (const theme of ["light", "dark"]) {
        const context = await browser.newContext({ colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block" });
        await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
        const page = await context.newPage();
        for (const [index, pattern] of routes.entries()) {
          if (sizes.every(([width]) => completed.has("screens/" + [index, theme, width].join("-") + ".jpg"))) continue;
          const path = pattern === "*" ? "/missing/page" : pattern.replace(/:(\w+)/g, (_, key) => ids[key]);
          try {
            await page.goto(origin + path);
            const title = page.locator("h1:visible").filter({ hasNotText: /loading|checking your session/i }).first();
            await title.waitFor();
            for (const [width, height] of sizes) {
              await page.setViewportSize({ width, height });
              const metrics = await page.evaluate(async () => {
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return { overflow: document.documentElement.scrollWidth - innerWidth, actual: location.pathname,
                  scheme: getComputedStyle(document.documentElement).colorScheme };
              });
              const file = "screens/" + [index, theme, width].join("-") + ".jpg";
              await page.screenshot({ path: out + "/" + file, quality: 75, animations: "disabled" });
              appendFileSync(out + "/views.jsonl", JSON.stringify({ pattern, theme, width, height, file, ...metrics }) + "\n");
              if (metrics.overflow > 0) process.exitCode = 1;
            }
          } catch (error) {
            appendFileSync(out + "/views.jsonl", JSON.stringify({ pattern, theme, error: error.name }) + "\n");
            process.exitCode = 1;
          }
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
