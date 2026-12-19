import { chromium } from "@playwright/test";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "audit-output", "landing-final", "gallery");
const shots = path.join(out, "screenshots");
const videos = path.join(out, "recordings");
mkdirSync(shots, { recursive: true });
mkdirSync(videos, { recursive: true });
const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const widths = [320, 390, 768, 1366, 1440, 1920, 2560];

async function prepare(page, theme) {
  await page.addInitScript(value => localStorage.setItem("career-copilot-theme", value), theme);
}

const browser = await chromium.launch();
const fit = [];
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await prepare(page, theme);
    for (const width of widths) {
      const height = width === 1366 ? 768 : width >= 1440 ? 900 : 844;
      await page.setViewportSize({ width, height });
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      await page.locator("#home-hero-title").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(shots, `home-${theme}-${width}.png`) });
      if (width === 390 || width === 1440) {
        await page.screenshot({ path: path.join(shots, `home-full-${theme}-${width}.png`), fullPage: true });
      }
      await page.goto(base + "/teams", { waitUntil: "domcontentloaded" });
      await page.locator("h1").first().waitFor();
      await page.screenshot({ path: path.join(shots, `teams-${theme}-${width}.png`) });
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.locator(".req").first().waitFor();
    const metrics = await page.evaluate(() => {
      const hero = document.querySelector(".lp-hero");
      const title = document.querySelector("#home-hero-title");
      const board = document.querySelector(".lp-board");
      const button = document.querySelector(".lp-hero .lp-primary");
      const box = node => {
        const r = node.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width) };
      };
      const h2 = document.querySelector(".lp-h2");
      const body = document.querySelector(".lp-lede");
      const contrast = (a, b) => {
        const parse = color => color.match(/\d+/g).map(Number);
        const lin = c => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const L = color => {
          const [r, g, b] = parse(color).map(lin);
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const [l1, l2] = [L(a), L(b)].sort((x, y) => y - x);
        return (l1 + 0.05) / (l2 + 0.05);
      };
      return {
        title: box(title),
        board: box(board),
        button: box(button),
        heroBottom: Math.round(hero.getBoundingClientRect().bottom),
        innerHeight: innerHeight,
        titleSize: getComputedStyle(title).fontSize,
        h2Size: h2 ? getComputedStyle(h2).fontSize : null,
        contrast: contrast(getComputedStyle(h2).color, getComputedStyle(body).color),
      };
    });
    fit.push({ theme, viewport: "1440x900", ...metrics });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.locator(".lp-board").waitFor();
    const short = await page.evaluate(() => {
      const bottom = document.querySelector(".lp-board").getBoundingClientRect().bottom;
      return { boardBottom: Math.round(bottom), innerHeight: innerHeight, title: getComputedStyle(document.querySelector("#home-hero-title")).fontSize };
    });
    fit.push({ theme, viewport: "1366x768", ...short });
    await page.screenshot({ path: path.join(shots, `hero-fit-${theme}-1366x768.png`) });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.locator(".req").nth(0).click();
    await page.waitForTimeout(280);
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        const target = animation.effect && animation.effect.target;
        if (target && target.closest && target.closest(".trace")) {
          animation.pause();
          animation.currentTime = 300;
        }
      }
    });
    await page.screenshot({ path: path.join(shots, `trace-mid-${theme}-1440.png`) });
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) animation.finish();
    });
    await page.screenshot({ path: path.join(shots, `trace-python-${theme}-1440.png`) });
    await page.locator(".req").nth(2).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shots, `trace-rag-${theme}-1440.png`) });
    await page.locator(".req").nth(3).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `trace-docker-${theme}-1440.png`) });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.locator(".req").nth(1).click();
    await page.screenshot({ path: path.join(shots, `trace-mobile-${theme}-390.png`) });
    await context.close();
  }

  const record = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: videos, size: { width: 1440, height: 900 } },
  });
  const page = await record.newPage();
  await prepare(page, "light");
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.locator("#home-hero-title").waitFor();
  for (let y = 0; y < 6; y += 1) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(400);
  }
  await page.close();
  await record.close();
  console.log(JSON.stringify(fit, null, 2));
} finally {
  await browser.close();
}
