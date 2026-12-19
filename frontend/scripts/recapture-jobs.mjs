import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "landing", "product");
const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";

function convert(png, destBase) {
  const webp = spawnSync("ffmpeg", ["-y", "-i", png, "-c:v", "libwebp", "-quality", "78", destBase + ".webp"], { encoding: "utf8" });
  if (webp.status !== 0) throw new Error(webp.stderr || "webp");
  const avif = spawnSync("ffmpeg", ["-y", "-i", png, "-c:v", "libaom-av1", "-still-picture", "1", "-cpu-used", "8", "-crf", "34", destBase + ".avif"], { encoding: "utf8" });
  if (avif.status !== 0) throw new Error(avif.stderr || "avif");
  const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", destBase + ".webp"], { encoding: "utf8" });
  return probe.stdout.trim();
}

const browser = await chromium.launch();
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name: "career_copilot_demo", value: "1", url: base }]);
    await context.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
    const page = await context.newPage();
    await page.goto(base + "/jobs", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Save job" }).first().click();
    await page.getByRole("button", { name: "Unsave job" }).first().waitFor();
    await page.getByRole("link", { name: /^Saved/ }).click();
    await page.getByText("Software Engineer").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const main = page.locator(".workbench-content");
    const box = await main.boundingBox();
    const png = path.join(outDir, `jobs-${theme}.png`);
    await page.screenshot({
      path: png,
      clip: {
        x: box.x,
        y: box.y,
        width: Math.min(box.width, 1280 - box.x),
        height: Math.min(780, box.height),
      },
      animations: "disabled",
    });
    console.log(theme, convert(png, path.join(outDir, `jobs-${theme}`)));
    await context.close();
  }
} finally {
  await browser.close();
}
