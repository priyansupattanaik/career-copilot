import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";

const out = "../audit-output/career-copilot-modern-polished-final";
mkdirSync(out, { recursive: true });

function parseColor(value) {
  const match = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (!match) throw new Error(`Unparsed color: ${value}`);
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: match[4] === undefined ? 1 : Number(match[4]) };
}
function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance({ r, g, b }) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function blend(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}
function ratio(fg, bg) {
  const solidBg = bg.a < 1 ? blend(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const solidFg = fg.a < 1 ? blend(fg, solidBg) : fg;
  const l1 = luminance(solidFg);
  const l2 = luminance(solidBg);
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
}
function hex(value) {
  const { r, g, b } = parseColor(value);
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

const results = {
  method: "WCAG 2.1 relative luminance. Foreground is the computed color. Background is the first opaque ancestor, with alpha composited over white when that ancestor is translucent.",
  historicalSamplerMinimums: [
    { element: "Interview hub list: Your saved questions and typed answers, unchanged.", theme: "light", samplerMinimum: 4.23 },
    { element: "Interview hub list: No overall score, readiness band, or confidence estimate.", theme: "light", samplerMinimum: 1.099 },
    { element: "Resume history: Loading past runs…", theme: "dark", samplerMinimum: 2.204 },
  ],
  navigation: [],
  live: [],
};

const server = await createServer({ server: { port: 3197, host: "127.0.0.1", strictPort: true }, logLevel: "silent" });
const origin = "http://127.0.0.1:3197";
await server.listen();
const browser = await chromium.launch();
try {
  async function sample(page, label, selectors) {
    const values = await page.evaluate((list) => {
      function parse(value) {
        const m = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
        return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
      }
      function bgFor(node) {
        let current = node;
        while (current && current.nodeType === 1) {
          const color = parse(getComputedStyle(current).backgroundColor);
          if (color && color.a > 0) return color;
          current = current.parentElement;
        }
        return { r: 255, g: 255, b: 255, a: 1 };
      }
      return list.map(({ name, selector }) => {
        const node = document.querySelector(selector);
        if (!node) return { name, missing: true };
        const style = getComputedStyle(node);
        return { name, color: style.color, background: bgFor(node), opacity: Number(style.opacity || 1) };
      });
    }, selectors);
    for (const item of values) {
      if (item.missing) {
        results.live.push({ page: label, name: item.name, missing: true });
        continue;
      }
      const fg = parseColor(item.color);
      const bg = item.background;
      fg.a *= item.opacity;
      results.live.push({
        page: label,
        name: item.name,
        color: hex(item.color),
        background: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
        ratio: ratio(fg, bg),
        passAA: ratio(fg, bg) >= 4.5,
      });
    }
  }

  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ colorScheme: theme, viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await context.addInitScript((value) => localStorage.setItem("career-copilot-theme", value), theme);
    const page = await context.newPage();
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    await sample(page, `landing-desktop-${theme}`, [
      { name: "pill nav link", selector: ".lp-nav-links .lp-nav-link" },
      { name: "pill brand", selector: ".lp-nav-brand" },
      { name: "pill primary CTA", selector: ".lp-primary-nav" },
      { name: "pill platform control", selector: ".lp-nav-platform" },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await sample(page, `landing-mobile-${theme}`, [
      { name: "mobile pill brand", selector: ".lp-nav-brand" },
      { name: "mobile pill menu control", selector: ".lp-nav-trigger button" },
    ]);
    await page.click(".lp-nav-trigger button");
    await page.waitForSelector('[role="dialog"][aria-label="Mobile navigation"]');
    await sample(page, `landing-mobile-menu-${theme}`, [
      { name: "sheet nav link", selector: ".lp-sheet-links a" },
      { name: "sheet primary CTA", selector: ".lp-sheet-signup" },
    ]);
    await context.close();

    const ws = await browser.newContext({ colorScheme: theme, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await ws.addInitScript((value) => localStorage.setItem("career-copilot-theme", value), theme);
    await ws.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
    const wpage = await ws.newPage();
    await wpage.goto(origin + "/dashboard", { waitUntil: "networkidle" });
    await wpage.waitForSelector(".workbench-bottom-bar");
    await sample(wpage, `dock-${theme}`, [
      { name: "inactive tab label", selector: ".workbench-tab-slot:not([aria-current]):not(.is-active) .workbench-tab-label" },
      { name: "active tab label", selector: ".workbench-tab-slot[aria-current] .workbench-tab-label" },
      { name: "active tab icon", selector: ".workbench-tab-slot[aria-current] .copilot-icon" },
      { name: "inactive tab icon", selector: ".workbench-tab-slot:not([aria-current]):not(.is-active) .copilot-icon" },
    ]);
    await wpage.click('.workbench-bottom-bar button[aria-label="More navigation options"]');
    await wpage.waitForSelector('[role="dialog"]');
    await sample(wpage, `more-sheet-${theme}`, [
      { name: "sheet destination", selector: '.workbench-more-nav a' },
      { name: "sheet logout", selector: '.workbench-more-footer button' },
    ]);
    await wpage.goto(origin + "/mock-interview", { waitUntil: "networkidle" });
    await wpage.waitForSelector(".mi-summary-list li");
    await sample(wpage, `interview-hub-${theme}`, [
      { name: "saved questions line", selector: ".mi-summary-list li:nth-child(1)" },
      { name: "no overall score line", selector: ".mi-summary-list li:nth-child(3)" },
    ]);
    await wpage.setViewportSize({ width: 768, height: 1024 });
    await wpage.goto(origin + "/resume-analysis", { waitUntil: "domcontentloaded" });
    await wpage.waitForSelector(".workbench-content");
    await wpage.evaluate(() => {
      const host = document.querySelector(".workbench-content");
      if (!host || document.querySelector(".ra-summary-line")) return;
      const probe = document.createElement("p");
      probe.className = "ra-summary-line";
      probe.dataset.probe = "loading-past-runs";
      probe.textContent = "Loading past runs…";
      host.prepend(probe);
    });
    await sample(wpage, `resume-history-${theme}`, [
      { name: "loading past runs", selector: ".ra-summary-line" },
    ]);
    await ws.close();
  }
} finally {
  await browser.close();
  await server.close();
}

const liveFailures = results.live.filter((item) => !item.missing && !item.passAA);
results.summary = {
  liveSamples: results.live.filter((item) => !item.missing).length,
  liveFailures: liveFailures.length,
};
writeFileSync(`${out}/contrast-live.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify({ summary: results.summary, liveFailures, historical: results.live.filter((item) => /interview-hub|resume-history/.test(item.page)) }, null, 2));
process.exitCode = results.summary.liveFailures === 0 ? 0 : 1;
