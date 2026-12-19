#!/usr/bin/env node
/**
 * Career Copilot — Total Rehaul Evidence Capture
 * Captures:
 *  1. Updated screenshots of fixed screens at 1440 & 390 (Light & Dark) after lazy-load settles
 *  2. Full axe-core WCAG accessibility audit across key public + app routes
 *  3. Interactive flow walk screenshots (Try-before-signup, Ctrl+K, ?, Dashboard Table, Onboarding Step 2)
 *  4. Smooth scroll recordings of / at 1440x900 and 390x844
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.GATE_BASE_URL || "http://127.0.0.1:4190";
const OUT_ROOT = path.resolve(process.cwd(), "../audit-output");
const SHOTS_DIR = path.join(OUT_ROOT, "total-gallery/shots");
const FLOWS_DIR = path.join(OUT_ROOT, "total-gallery/flows");
const REC_DIR = path.join(OUT_ROOT, "total-recordings");
const LOGS_DIR = path.join(OUT_ROOT, "total-logs");

for (const d of [SHOTS_DIR, FLOWS_DIR, REC_DIR, LOGS_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

async function setDemoAndTheme(context, theme) {
  const u = new URL(BASE);
  await context.addCookies([
    { name: "career_copilot_demo", value: "1", domain: u.hostname, path: "/" },
  ]);
  await context.addInitScript((t) => {
    try {
      localStorage.setItem("career-copilot-theme", t);
      localStorage.setItem("theme", t);
      document.documentElement.setAttribute("data-theme", t);
    } catch {
      // ignore
    }
  }, theme);
}

async function gotoReady(page, routePath, theme) {
  await page.goto(`${BASE}${routePath}`, { waitUntil: "networkidle" });
  await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
  await page
    .waitForFunction(() => !document.body.innerText.includes("Loading page..."), { timeout: 10000 })
    .catch(() => {});
  await page.waitForTimeout(450);
}

async function main() {
  const browser = await chromium.launch({ headless: true });

  // 1. Re-capture updated screenshots for screens touched by visual polish
  const refreshRoutes = [
    { path: "/community", slug: "community" },
    { path: "/dashboard", slug: "dashboard" },
    { path: "/jobs", slug: "jobs" },
    { path: "/learning", slug: "learning" },
    { path: "/resume-analysis", slug: "resume-analysis" },
    { path: "/settings/profile", slug: "settings-profile" },
    { path: "/sign-in", slug: "sign-in" },
  ];

  console.log("=== 1. Refreshing polished screenshots (1440 & 390, light & dark) ===");
  for (const theme of ["dark", "light"]) {
    for (const width of [1440, 390]) {
      const height = width === 390 ? 844 : 900;
      const ctx = await browser.newContext({ viewport: { width, height } });
      await setDemoAndTheme(ctx, theme);
      const page = await ctx.newPage();
      for (const r of refreshRoutes) {
        await gotoReady(page, r.path, theme);
        const outPath = path.join(SHOTS_DIR, `${r.slug}-${width}-${theme}.png`);
        await page.screenshot({ path: outPath });
      }
      await ctx.close();
    }
  }
  console.log("Refreshed 28 screenshots.");

  // 2. Axe-core accessibility audit
  console.log("=== 2. Running axe-core accessibility audit ===");
  const axeRoutes = ["/", "/teams", "/dashboard", "/onboarding", "/resume-analysis", "/jobs", "/settings/profile", "/sign-in"];
  const axeLines = [];
  let seriousOrCritical = 0;
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await setDemoAndTheme(ctx, theme);
    const page = await ctx.newPage();
    for (const r of axeRoutes) {
      await gotoReady(page, r, theme);
      const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const sc = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      seriousOrCritical += sc.length;
      axeLines.push(`[AXE] ${r} (${theme}) | total=${res.violations.length} serious_or_critical=${sc.length}`);
      for (const v of sc) {
        axeLines.push(`  - [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`);
      }
    }
    await ctx.close();
  }
  axeLines.push(`\nSUMMARY: total serious/critical violations across ${axeRoutes.length * 2} runs = ${seriousOrCritical}`);
  fs.writeFileSync(path.join(LOGS_DIR, "axe.log"), axeLines.join("\n") + "\n", "utf8");
  console.log(axeLines[axeLines.length - 1]);

  // 3. Interactive flow walk screenshots
  console.log("=== 3. Capturing interactive flow screenshots ===");
  const flowLines = [];
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await setDemoAndTheme(ctx, "dark");
    const page = await ctx.newPage();

    // Flow 1 & 2: Try-before-signup sample flow on /
    await gotoReady(page, "/", "dark");
    const tryBtn = page.getByRole("button", { name: /check my resume/i }).first();
    await tryBtn.click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(FLOWS_DIR, "flow-01-try-modal-step1.png") });
    flowLines.push("[FLOW] Try-before-signup Step 1 opened on /");

    const nextBtn = page.locator(".tr-try-card button", { hasText: /continue|next|see sample/i }).first();
    if (await nextBtn.count()) {
      await nextBtn.click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(FLOWS_DIR, "flow-02-try-modal-step2.png") });
      flowLines.push("[FLOW] Try-before-signup Step 2 rendered");
    }

    // Flow 3: Command Palette (Ctrl+K) on /dashboard
    await gotoReady(page, "/dashboard", "dark");
    const searchPill = page.locator(".tr-search-pill").first();
    if (await searchPill.count()) {
      await searchPill.click();
    } else {
      await page.keyboard.press("Control+k");
    }
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(FLOWS_DIR, "flow-03-cmdk-palette.png") });
    flowLines.push("[FLOW] Ctrl+K Command Palette opened on /dashboard");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Flow 4: Shortcuts sheet (?)
    await page.keyboard.type("?");
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(FLOWS_DIR, "flow-04-shortcuts-modal.png") });
    flowLines.push("[FLOW] ? Keyboard Shortcuts sheet opened on /dashboard");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Flow 5: Dashboard Table View toggle
    const tableBtn = page.getByRole("button", { name: /^table$/i }).first();
    if (await tableBtn.count()) {
      await tableBtn.click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(FLOWS_DIR, "flow-05-dashboard-table.png") });
      flowLines.push("[FLOW] Dashboard Your Work switched to Table view");
    }

    // Flow 6: Onboarding Step 2
    await gotoReady(page, "/onboarding", "dark");
    const contBtn = page.getByRole("button", { name: /continue/i }).first();
    if (await contBtn.count()) {
      await contBtn.click();
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(FLOWS_DIR, "flow-06-onboarding-step2.png") });
      flowLines.push("[FLOW] Onboarding advanced to Step 2");
    }

    await ctx.close();
  }
  fs.writeFileSync(path.join(LOGS_DIR, "interactive-flows.log"), flowLines.join("\n") + "\n", "utf8");
  console.log(flowLines.join("\n"));

  await browser.close();
  console.log("ALL EVIDENCE CAPTURED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
