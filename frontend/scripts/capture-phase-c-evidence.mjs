import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const baseUrl = (process.argv[2] || "http://127.0.0.1:4189").replace(/\/$/, "");
const outRoot = path.resolve("../audit-output");
fs.mkdirSync(path.join(outRoot, "logs"), { recursive: true });
fs.mkdirSync(path.join(outRoot, "gallery/sections"), { recursive: true });
fs.mkdirSync(path.join(outRoot, "recordings"), { recursive: true });

const axeLines = [];
const perfLines = [];
const browser = await chromium.launch();

// 1. Axe-core on / and /teams in Light & Dark
for (const route of ["/", "/teams"]) {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    const page = await context.newPage();
    await page.addInitScript(t => {
      window.localStorage.setItem("career-copilot-theme", t);
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.waitForTimeout(350);
    const res = await new AxeBuilder({ page }).analyze();
    axeLines.push(`=== AXE ${route} (${theme}) === violations=${res.violations.length} passes=${res.passes.length}`);
    for (const v of res.violations) {
      axeLines.push(
        `  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} nodes) -> ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join("; ")}`,
      );
    }
    await context.close();
  }
}
fs.writeFileSync(path.join(outRoot, "logs/axe.log"), axeLines.join("\n") + "\n");

// 2. Hero fit (1440x900 & 1366x768), CLS, Long Tasks
for (const vp of [{ w: 1440, h: 900 }, { w: 1366, h: 768 }]) {
  const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, colorScheme: "dark" });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__cls = 0;
    window.__longTasks = [];
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput) window.__cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
    try {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (e.duration > 50) window.__longTasks.push(Math.round(e.duration));
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {}
    window.localStorage.setItem("career-copilot-theme", "dark");
    document.documentElement.dataset.theme = "dark";
  });
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(500);
  const metrics = await page.evaluate(() => {
    const hero = document.querySelector("#hero, main > section");
    const board = document.querySelector(".lr-v1-board, .lr-hero-board");
    const ring = document.querySelector(".lr-v2-ring, [data-visual='v2']");
    const hRect = hero ? hero.getBoundingClientRect() : null;
    const bRect = board ? board.getBoundingClientRect() : null;
    const rRect = ring ? ring.getBoundingClientRect() : null;
    return {
      cls: Number((window.__cls || 0).toFixed(4)),
      longTasks: window.__longTasks || [],
      heroBottom: hRect ? Math.round(hRect.bottom) : null,
      boardWidth: bRect ? Math.round(bRect.width) : null,
      boardBottom: bRect ? Math.round(bRect.bottom) : null,
      ringVisible: rRect ? rRect.bottom <= window.innerHeight + 20 : false,
    };
  });
  perfLines.push(`VP ${vp.w}x${vp.h}: ${JSON.stringify(metrics)}`);
  await context.close();
}

// 3. Keyboard + FAQ + Reduced Motion
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const reqBtn = page.locator(".lr-v1-req").nth(2);
  await reqBtn.focus();
  await page.keyboard.press("Enter");
  const pressed = await reqBtn.getAttribute("aria-pressed");
  const faqBtn = page.locator("[data-faq] button[aria-expanded]").first();
  const faqInit = await faqBtn.getAttribute("aria-expanded");
  await faqBtn.click();
  const faqAfter = await faqBtn.getAttribute("aria-expanded");
  const faqCount = await page.locator("[data-faq] button[aria-expanded]").count();
  perfLines.push(`KEYBOARD & REDUCED-MOTION: reqBtn.aria-pressed=${pressed}, faqCount=${faqCount}, faqInit=${faqInit}, faqAfter=${faqAfter}`);
  await context.close();
}
fs.writeFileSync(path.join(outRoot, "logs/perf-a11y.log"), perfLines.join("\n") + "\n");

// 4. Section-by-section + mid-animation captures (1440x900 Light & Dark)
for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
  const page = await context.newPage();
  await page.addInitScript(t => {
    window.localStorage.setItem("career-copilot-theme", t);
    document.documentElement.dataset.theme = t;
  }, theme);
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(450);

  await page.locator(".lr-v1-req").nth(3).click();
  await page.waitForTimeout(280);
  await page.screenshot({ path: path.join(outRoot, `gallery/sections/hero-docker-gap-${theme}.png`) });

  const storySec = page.locator("#system");
  await storySec.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  const chapterBtns = page.locator("#system .lr-story-step");
  const cCount = await chapterBtns.count();
  for (let i = 0; i < Math.min(cCount, 4); i++) {
    await chapterBtns.nth(i).click();
    await page.waitForTimeout(380);
    await page.screenshot({ path: path.join(outRoot, `gallery/sections/story-ch${i + 1}-${theme}.png`) });
  }

  for (const id of ["evidence-vs-verdict", "practice", "readiness-profile", "manifesto", "faq", "closing"]) {
    const loc = page.locator(`#${id}, [data-section="${id}"]`).first();
    if (await loc.count()) {
      await loc.scrollIntoViewIfNeeded();
      await page.waitForTimeout(420);
      await page.screenshot({ path: path.join(outRoot, `gallery/sections/${id}-${theme}.png`) });
    }
  }
  await context.close();
}

// 5. Scroll recordings at 1440 and 390
for (const rec of [{ name: "scroll-1440", w: 1440, h: 900 }, { name: "scroll-390", w: 390, h: 844 }]) {
  const context = await browser.newContext({
    viewport: { width: rec.w, height: rec.h },
    colorScheme: "dark",
    recordVideo: { dir: path.join(outRoot, "recordings"), size: { width: rec.w, height: rec.h } },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.localStorage.setItem("career-copilot-theme", "dark");
    document.documentElement.dataset.theme = "dark";
  });
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const totalH = await page.evaluate(() => document.documentElement.scrollHeight);
  const step = Math.round(rec.h * 0.65);
  for (let y = 0; y <= totalH; y += step) {
    await page.evaluate(pos => window.scrollTo({ top: pos, behavior: "smooth" }), y);
    await page.waitForTimeout(320);
  }
  await page.waitForTimeout(450);
  const vidPath = await page.video().path();
  await context.close();
  fs.renameSync(vidPath, path.join(outRoot, `recordings/${rec.name}.webm`));
}

await browser.close();
console.log("PHASE_C_EVIDENCE=DONE");
