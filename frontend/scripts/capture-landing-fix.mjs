import { chromium } from "@playwright/test";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "../audit-output/landing-fix/gallery/screenshots";
const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const mode = process.argv[3] || "full";
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const errors = [];
const consoleErrors = [];

async function openContext(width, height, theme, options = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    reducedMotion: options.reducedMotion || "no-preference",
    hasTouch: Boolean(options.touch),
    isMobile: Boolean(options.touch),
    colorScheme: theme,
    recordVideo: options.video ? { dir: options.videoDir, size: { width, height } } : undefined,
  });
  await ctx.addInitScript(t => localStorage.setItem("career-copilot-theme", t), theme);
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(`${width}-${theme}: ${e.message}`));
  page.on("console", m => {
    if (m.type() === "error") consoleErrors.push(`${width}-${theme}: ${m.text()}`);
  });
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" });
  await page.locator("#home-hero-title").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  return { ctx, page };
}

async function metrics(page) {
  return page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    height: document.documentElement.scrollHeight,
    surfaces: [...new Set(
      [...document.querySelectorAll(".lp-section, .lp-card, .lp-footer, .lp-header, .lp-scene-card")]
        .map(el => getComputedStyle(el).backgroundColor)
    )],
  }));
}

if (mode === "full") {
  for (const width of [320, 390, 768, 1440, 1920]) {
    const height = width === 320 ? 568 : width === 390 ? 844 : width === 768 ? 1024 : 980;
    for (const theme of ["light", "dark"]) {
      const { ctx, page } = await openContext(width, height, theme);
      const m = await metrics(page);
      console.log(width, theme, JSON.stringify({ ...m, surfaces: m.surfaces.length }));
      await page.screenshot({ path: `${out}/full-${width}-${theme}.png`, fullPage: true });
      // Section screens
      for (const [name, sel] of [["hero", ".lp-hero"], ["journey", "#system"], ["practice", "#practice"], ["manifesto", ".lp-manifesto"], ["features", ".features"], ["close", ".lp-close"], ["footer", ".lp-footer"]]) {
        const el = page.locator(sel).first();
        await el.evaluate(e => e.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.waitForTimeout(sel === "#practice" ? 1400 : 700);
        await page.screenshot({ path: `${out}/${name}-${width}-${theme}.png` });
      }
      await page.goto(base + "/teams", { waitUntil: "domcontentloaded" });
      await page.locator(".teams-photo").first().waitFor();
      await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll(".teams-photo")];
        for (const img of imgs) {
          img.loading = "eager";
          if (!img.complete) await new Promise(resolve => { img.onload = resolve; img.onerror = resolve; });
        }
        await Promise.all(imgs.map(img => img.decode().catch(() => undefined)));
      });
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${out}/teams-${width}-${theme}.png`, fullPage: true });
      await ctx.close();
    }
  }
  console.log("ERRORS", JSON.stringify(errors));
  console.log("CONSOLE", JSON.stringify(consoleErrors));
}

if (mode === "states") {
  for (const theme of ["light", "dark"]) {
    const { ctx, page } = await openContext(1440, 980, theme);
    await page.locator(".req").nth(1).click();
    await page.waitForTimeout(160);
    await page.screenshot({ path: `${out}/mid-trace-1440-${theme}.png` });
    await page.locator(".req").last().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/hero-missing-1440-${theme}.png` });
    await ctx.close();

    const mobile = await openContext(390, 844, theme, { touch: true });
    await mobile.page.locator(".req").nth(2).scrollIntoViewIfNeeded();
    await mobile.page.locator(".req").nth(2).tap();
    await mobile.page.waitForTimeout(400);
    await mobile.page.screenshot({ path: `${out}/hero-tap-390-${theme}.png` });
    await mobile.ctx.close();
  }
  console.log("ERRORS", JSON.stringify(errors));
}

if (mode === "video") {
  const videoDir = fileURLToPath(new URL("../../audit-output/landing-fix/gallery/recordings/", import.meta.url));
  fs.mkdirSync(videoDir, { recursive: true });
  for (const width of [1440, 390]) {
    const height = width === 390 ? 844 : 900;
    const { ctx, page } = await openContext(width, height, "light", { video: true, videoDir, touch: width === 390 });
    // Hero interaction
    await page.locator(".req").nth(1).click();
    await page.waitForTimeout(900);
    await page.locator(".req").last().click();
    await page.waitForTimeout(700);
    // Scroll tour
    const sections = [".lp-journey", "#practice", ".lp-manifesto", ".features", ".lp-close", ".lp-footer"];
    for (const sel of sections) {
      await page.locator(sel).first().evaluate(e => e.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(sel === "#practice" ? 4300 : 1200);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    const video = page.video();
    await ctx.close();
    if (video) {
      const target = `${videoDir}/tour-${width}.webm`;
      await video.saveAs(target);
      await video.delete();
    }
  }
  console.log("VIDEO_DONE");
}

await browser.close();
