import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";

const out = "../audit-output/career-copilot-modern-polished-final/after";
mkdirSync(out, { recursive: true });
const port = 3198;
const origin = `http://127.0.0.1:${port}`;
const server = await createServer({
  server: { port, host: "127.0.0.1", strictPort: true },
  logLevel: "silent",
});
await server.listen();
const report = { landing: {}, dock: {}, checks: [] };
function check(name, pass, detail) {
  report.checks.push({ name, pass: Boolean(pass), detail: detail ?? null });
  if (!pass) console.error("FAIL", name, detail ?? "");
}

const browser = await chromium.launch();
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({
      colorScheme: theme,
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    await context.addCookies([{ name: "career_copilot_theme", value: theme, url: origin }]);
    const page = await context.newPage();
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    await page.waitForSelector(".lp-nav-pill");
    const desktop = await page.evaluate(() => {
      const pill = document.querySelector(".lp-nav-pill");
      const rect = pill.getBoundingClientRect();
      const style = getComputedStyle(pill);
      const header = document.querySelector(".lp-header");
      const headerStyle = getComputedStyle(header);
      return {
        top: rect.top,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
        radius: style.borderRadius,
        position: headerStyle.position,
        viewport: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        logo: document.querySelector(".lp-nav-brand")?.textContent?.trim(),
        links: [...document.querySelectorAll(".lp-nav-links a, .lp-nav-links button")].map((el) => el.textContent.trim()),
      };
    });
    report.landing[`desktop-${theme}`] = desktop;
    check(`landing desktop pill height 64-72 (${theme})`, desktop.height >= 64 && desktop.height <= 72, desktop.height);
    check(`landing desktop pill centered (${theme})`, Math.abs((desktop.left + desktop.right) / 2 - desktop.viewport / 2) <= 2, desktop);
    check(`landing desktop pill max 1200 (${theme})`, desktop.width <= 1200.5, desktop.width);
    check(`landing desktop no overflow (${theme})`, desktop.docOverflow <= 0, desktop.docOverflow);
    check(`landing pill top offset (${theme})`, desktop.top >= 8 && desktop.top <= 20, desktop.top);
    await page.screenshot({ path: `${out}/landing-desktop-${theme}.png` });

    // Anchor destination is not hidden under the sticky pill.
    await page.click('.lp-nav-links a[href="#system"]');
    await page.waitForTimeout(150);
    const anchor = await page.evaluate(() => {
      const target = document.querySelector("#system-title");
      const header = document.querySelector(".lp-nav-pill").getBoundingClientRect();
      const heading = target.getBoundingClientRect();
      return { headerBottom: header.bottom, headingTop: heading.top };
    });
    check(`landing anchor clears header (${theme})`, anchor.headingTop >= anchor.headerBottom - 1, anchor);
    await page.evaluate(() => window.scrollTo(0, 0));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const mobile = await page.evaluate(() => {
      const pill = document.querySelector(".lp-nav-pill").getBoundingClientRect();
      return {
        left: pill.left,
        right: pill.right,
        width: pill.width,
        height: pill.height,
        viewport: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        brand: document.querySelector(".lp-nav-brand")?.textContent?.trim(),
        hasTheme: Boolean(document.querySelector(".lp-nav-pill .theme-toggle")),
        menuButton: Boolean(document.querySelector(".lp-nav-trigger button")),
      };
    });
    report.landing[`mobile-${theme}`] = mobile;
    check(`landing mobile pill height 52-68 (${theme})`, mobile.height >= 52 && mobile.height <= 68, mobile.height);
    check(`landing mobile pill margins 8-20 (${theme})`, mobile.left >= 8 && mobile.left <= 20 && mobile.viewport - mobile.right >= 8, mobile);
    check(`landing mobile brand and controls (${theme})`, mobile.brand === "Career Copilot" && mobile.hasTheme && mobile.menuButton, mobile);
    check(`landing mobile no overflow (${theme})`, mobile.docOverflow <= 0, mobile.docOverflow);
    await page.screenshot({ path: `${out}/landing-mobile-${theme}.png` });

    // Mobile menu: open, every link reachable, Escape closes, focus restored.
    await page.click(".lp-nav-trigger button");
    await page.waitForSelector('[role="dialog"][aria-label="Mobile navigation"]');
    const menu = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="Mobile navigation"]');
      return {
        links: [...dialog.querySelectorAll("a")].map((a) => a.textContent.trim()),
        themeControl: Boolean(dialog.querySelector(".theme-toggle")),
        activeTag: document.activeElement?.tagName,
      };
    });
    check(`landing mobile menu shows all destinations (${theme})`,
      ["Practice", "How it works", "Community", "Team", "Sign in", "Get started"].every((label) => menu.links.some((t) => t.includes(label))),
      menu.links);
    if (theme === "light") await page.screenshot({ path: `${out}/landing-mobile-menu-${theme}.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    const afterEscape = await page.evaluate(() => ({
      dialogGone: !document.querySelector('[role="dialog"][aria-label="Mobile navigation"]'),
      focusReturned: document.activeElement === document.querySelector(".lp-nav-trigger button"),
    }));
    check(`landing mobile Escape closes and restores focus (${theme})`, afterEscape.dialogGone && afterEscape.focusReturned, afterEscape);

    // Outside interaction closes the menu.
    await page.click(".lp-nav-trigger button");
    await page.waitForSelector('[role="dialog"][aria-label="Mobile navigation"]');
    await page.mouse.click(10, 10);
    await page.waitForTimeout(250);
    const outside = await page.evaluate(() => !document.querySelector('[role="dialog"][aria-label="Mobile navigation"]'));
    check(`landing mobile outside click closes (${theme})`, outside);
    await context.close();

    // Workspace dock at mobile width.
    const ws = await browser.newContext({
      colorScheme: theme,
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await ws.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
    const wpage = await ws.newPage();
    await wpage.goto(origin + "/dashboard", { waitUntil: "networkidle" });
    await wpage.waitForSelector(".workbench-bottom-bar");
    await wpage.waitForFunction(() => !document.querySelector(".workbench-route-loading"));
    const dock = await wpage.evaluate(() => {
      const bar = document.querySelector(".workbench-bottom-bar");
      const rect = bar.getBoundingClientRect();
      const style = getComputedStyle(bar);
      const slots = [...bar.querySelectorAll(".workbench-tab-slot")].map((slot) => ({
        label: slot.querySelector(".workbench-tab-label")?.textContent?.trim(),
        hasIcon: Boolean(slot.querySelector(".workbench-tab-icon svg")),
        current: slot.getAttribute("aria-current"),
        height: slot.getBoundingClientRect().height,
        width: slot.getBoundingClientRect().width,
      }));
      return {
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        height: rect.height,
        radius: style.borderRadius,
        position: style.position,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        gapBottom: window.innerHeight - rect.bottom,
        slots,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    report.dock[`mobile-${theme}`] = dock;
    check(`dock rounded pill (${theme})`, dock.radius === "999px" || parseFloat(dock.radius) >= 30, dock.radius);
    check(`dock floating above bottom (${theme})`, dock.position === "fixed" && dock.gapBottom >= 8 && dock.gapBottom <= 24, dock.gapBottom);
    check(`dock height 64-76 (${theme})`, dock.height >= 64 && dock.height <= 76, dock.height);
    check(`dock has 5 icon+label slots (${theme})`,
      dock.slots.length === 5 && dock.slots.every((slot) => slot.hasIcon && slot.label) &&
      ["Today", "Resume", "Interview", "Jobs", "More"].every((label) => dock.slots.some((slot) => slot.label === label)),
      dock.slots);
    check(`dock touch targets >= 44px (${theme})`, dock.slots.every((slot) => slot.height >= 44 && slot.width >= 44), dock.slots.map((s) => [s.width, s.height]));
    check(`dock marks current route (${theme})`, dock.slots.some((slot) => slot.current), dock.slots);
    check(`dock no overflow (${theme})`, dock.docOverflow <= 0, dock.docOverflow);
    await wpage.screenshot({ path: `${out}/dock-mobile-${theme}.png` });

    // Active route follows navigation and browser history.
    await wpage.click('.workbench-bottom-bar a[href="/jobs"]');
    await wpage.waitForURL("**/jobs");
    await wpage.waitForFunction(() => document.querySelector('.workbench-bottom-bar [aria-current]')?.textContent?.includes("Jobs"));
    const jobsActive = await wpage.evaluate(() => ({
      current: document.querySelector('.workbench-bottom-bar [aria-current]')?.textContent?.trim(),
      filled: document.querySelector('.workbench-bottom-bar [aria-current] .copilot-icon')?.getAttribute("data-active"),
      iconWeight: document.querySelector('.workbench-bottom-bar [aria-current] .copilot-icon svg')?.getAttribute("fill") !== "none",
    }));
    check(`dock active follows jobs route (${theme})`, jobsActive.current?.includes("Jobs") && jobsActive.filled === "true", jobsActive);
    await wpage.goBack();
    await wpage.waitForURL("**/dashboard");
    await wpage.waitForFunction(() => document.querySelector('.workbench-bottom-bar [aria-current]')?.textContent?.includes("Today"));
    const backActive = await wpage.evaluate(() => document.querySelector('.workbench-bottom-bar [aria-current]')?.textContent?.trim());
    check(`dock active follows browser back (${theme})`, backActive?.includes("Today"), backActive);

    // More sheet exposes learning, community, settings and log out.
    await wpage.click('.workbench-bottom-bar button[aria-label="More navigation options"]');
    await wpage.waitForSelector('[role="dialog"]');
    const more = await wpage.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return {
        labels: [...dialog.querySelectorAll("a")].map((a) => a.textContent.trim()),
        hasLogout: Boolean([...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("Log out"))),
        closeButton: Boolean(dialog.querySelector('button[aria-label="Close more navigation"]')),
      };
    });
    check(`more sheet keeps all destinations (${theme})`,
      ["Learning Path", "Community", "Settings"].every((label) => more.labels.includes(label)) && more.hasLogout,
      more);
    await wpage.keyboard.press("Escape");
    await wpage.waitForTimeout(250);
    const moreClosed = await wpage.evaluate(() => ({
      closed: !document.querySelector('[role="dialog"]'),
      focusRestored: document.activeElement === document.querySelector('.workbench-bottom-bar button[aria-label="More navigation options"]'),
    }));
    check(`more sheet Escape restores focus (${theme})`, moreClosed.closed && moreClosed.focusRestored, moreClosed);
    await ws.close();
  }

  // Smallest viewport and landscape dock geometry.
  const compact = await browser.newContext({ viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });
  await compact.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
  const cpage = await compact.newPage();
  await cpage.goto(origin + "/settings/profile", { waitUntil: "networkidle" });
  await cpage.waitForSelector(".workbench-bottom-bar");
  const small = await cpage.evaluate(() => {
    const bar = document.querySelector(".workbench-bottom-bar").getBoundingClientRect();
    return {
      width: bar.width,
      left: bar.left,
      height: bar.height,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      mainPadBottom: getComputedStyle(document.querySelector(".workbench-main")).paddingBottom,
    };
  });
  report.dock.compact = small;
  check("dock fits 320px viewport", small.left >= 8 && small.width <= 320 - 16 && small.overflow <= 0, small);
  await cpage.screenshot({ path: `${out}/dock-mobile-320.png` });
  await cpage.setViewportSize({ width: 844, height: 390 });
  await cpage.waitForTimeout(150);
  const landscape = await cpage.evaluate(() => {
    const bar = document.querySelector(".workbench-bottom-bar").getBoundingClientRect();
    return { height: bar.height, bottomGap: window.innerHeight - bar.bottom, overflow: document.documentElement.scrollWidth - window.innerWidth };
  });
  report.dock.landscape = landscape;
  check("dock fits landscape short screen", landscape.height <= 60 && landscape.bottomGap >= 8 && landscape.overflow <= 0, landscape);
  await cpage.screenshot({ path: `${out}/dock-landscape-844x390.png` });
  await compact.close();
} finally {
  await browser.close();
  await server.close();
}

const failed = report.checks.filter((item) => !item.pass);
writeFileSync(`${out}/navigation-measurements.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ total: report.checks.length, failed: failed.length, failures: failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
