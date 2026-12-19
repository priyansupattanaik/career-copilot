/* Capture real demo-mode product screens for the landing page.
   Output: frontend/public/landing/product/*.webp and *.avif plus shot-meta.json
   These are fixture screens, labelled Sample on the page. No invented copy. */
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "landing", "product");
const tmp = path.join(root, "..", "audit-output", "landing-final", "product-raw");
const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
mkdirSync(outDir, { recursive: true });
mkdirSync(tmp, { recursive: true });

const shots = [
  { name: "report", path: "/resume-analysis/report/demo-ats-1", ready: "Not found", width: 1280, height: 860, clipH: 820 },
  { name: "interview", path: "/mock-interview/setup", ready: "Start practice", width: 1280, height: 860, clipH: 820, start: true },
  { name: "roadmap", path: "/learning/demo-path-1", ready: "Docker", width: 1280, height: 860, clipH: 820 },
  { name: "jobs", path: "/jobs", ready: "Save job", width: 1280, height: 860, clipH: 820, save: true },
  { name: "interview-mobile", path: "/mock-interview/setup", ready: "Resume round", width: 390, height: 844, clipH: 760, start: true, reuseSession: true },
];

function convert(png, destBase) {
  const webp = spawnSync("ffmpeg", ["-y", "-i", png, "-c:v", "libwebp", "-quality", "78", destBase + ".webp"], { encoding: "utf8" });
  if (webp.status !== 0) throw new Error(webp.stderr || "webp failed");
  const avif = spawnSync("ffmpeg", ["-y", "-i", png, "-c:v", "libaom-av1", "-still-picture", "1", "-cpu-used", "8", "-crf", "34", destBase + ".avif"], { encoding: "utf8" });
  if (avif.status !== 0) throw new Error(avif.stderr || "avif failed");
}

async function shoot(page, shot, theme) {
  await page.setViewportSize({ width: shot.width, height: shot.height });
  await page.goto(base + shot.path, { waitUntil: "domcontentloaded" });
  await page.getByText(shot.ready, { exact: false }).first().waitFor({ timeout: 30000 });
  if (shot.start) {
    if (shot.reuseSession) await page.getByRole("link", { name: "Resume round" }).click();
    else await page.getByRole("button", { name: "Start practice" }).click();
    await page.getByText("No performance score", { exact: false }).waitFor({ timeout: 30000 });
  }
  if (shot.save) {
    await page.getByRole("button", { name: "Save job" }).first().click();
    await page.getByRole("button", { name: "Unsave job" }).first().waitFor({ timeout: 15000 });
    await page.goto(base + "/jobs/saved", { waitUntil: "domcontentloaded" });
    await page.getByRole("navigation", { name: "Job pipeline" }).waitFor({ timeout: 20000 });
  }
  await page.evaluate(() => document.fonts.ready);
  const main = page.locator(".workbench-content");
  await main.waitFor();
  const box = await main.boundingBox();
  if (!box) throw new Error("no content box for " + shot.name);
  const png = path.join(tmp, `${shot.name}-${theme}.png`);
  await page.screenshot({
    path: png,
    clip: {
      x: Math.max(0, box.x),
      y: Math.max(0, box.y),
      width: Math.min(box.width, shot.width - box.x),
      height: Math.min(shot.clipH, box.height, shot.height - box.y),
    },
    animations: "disabled",
  });
  const dest = path.join(outDir, `${shot.name}-${theme}`);
  convert(png, dest);
  const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", dest + ".webp"], { encoding: "utf8" });
  const [width, height] = probe.stdout.trim().split(",").map(Number);
  return { width, height };
}

const meta = {};
const browser = await chromium.launch();
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1280, height: 860 } });
    await context.addCookies([{ name: "career_copilot_demo", value: "1", url: base }]);
    await context.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
    const page = await context.newPage();
    for (const shot of shots) {
      if (shot.mobile && theme === "dark") {
        /* Mobile interview is captured once per theme. The desktop start may leave a draft.
           A fresh context would be cleaner; discard by using a new context when the draft blocks start. */
      }
      try {
        const size = await shoot(page, shot, theme);
        meta[`${shot.name}-${theme}`] = size;
        console.log(theme, shot.name, size.width, size.height);
      } catch (error) {
        console.error("FAIL", theme, shot.name, error.message);
        throw error;
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}
writeFileSync(path.join(outDir, "shot-meta.json"), JSON.stringify(meta, null, 2));
console.log("wrote", Object.keys(meta).length, "shots");
rmSync(tmp, { recursive: true, force: true });
