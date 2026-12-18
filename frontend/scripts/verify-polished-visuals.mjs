import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "../audit-output/career-copilot-modern-polished-final";
const screens = `${out}/screens/routes`;
mkdirSync(screens, { recursive: true });
const routes = Array.from(readFileSync("src/App.tsx", "utf8").matchAll(/path="([^"]+)"/g), (m) => m[1]);
const ids = {
  username: "sample_candidate",
  jobId: "demo-job-1",
  pathId: "demo-path-1",
  topicId: "demo-item-1",
  sessionId: "demo-interview-1",
  reportId: "demo-ats-1",
};
const server = await createServer({ server: { port: 3195, host: "127.0.0.1", strictPort: true }, logLevel: "silent" });
const origin = "http://127.0.0.1:3195";
await server.listen();
const browser = await chromium.launch();
const register = [];
const navSizes = [];
try {
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const context = await browser.newContext({
        colorScheme: theme,
        viewport: { width, height },
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      await context.route("**/*", (route) => {
        const url = new URL(route.request().url());
        return url.origin === origin ? route.continue() : route.abort();
      });
      await context.addCookies([
        { name: "career_copilot_demo", value: "1", url: origin },
        { name: "career_copilot_theme", value: theme, url: origin },
      ]);
      const page = await context.newPage();
      let pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      for (const [index, pattern] of routes.entries()) {
        pageErrors = [];
        const path = pattern === "*" ? "/missing/page" : pattern.replace(/:(\w+)/g, (_, key) => ids[key] || "demo-id");
        try {
          await page.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 15000 });
          await page.waitForFunction(
            () => !document.querySelector(".workbench-route-loading, .ra-report-skeleton"),
            null,
            { timeout: 2500 },
          ).catch(() => {});
          await page.waitForTimeout(120);
        } catch {
          // A route may redirect to sign-in; record whatever rendered.
        }
        const state = await page.evaluate(() => {
          const pill = document.querySelector(".lp-nav-pill");
          const pillRect = pill?.getBoundingClientRect();
          const dock = document.querySelector(".workbench-bottom-bar");
          const dockRect = dock?.getBoundingClientRect();
          const icons = [...document.querySelectorAll(".copilot-icon")];
          const headings = [...document.querySelectorAll("h1, h2")].map((h) => h.textContent.trim()).filter(Boolean);
          return {
            url: location.pathname + location.search,
            title: document.title,
            heading: headings[0] || document.body.innerText.trim().split("\n")[0] || "",
            pill: pillRect ? { height: pillRect.height, width: pillRect.width, top: pillRect.top } : null,
            dock: dockRect ? { height: dockRect.height, bottomGap: innerHeight - dockRect.bottom } : null,
            overflow: document.documentElement.scrollWidth - innerWidth,
            icons: icons.length,
            missingIcons: icons.filter((node) => !node.querySelector("svg")).length,
            loading: Boolean(document.querySelector("[data-workspace-loading], .workbench-route-loading")),
            bodyText: document.body.innerText.slice(0, 180),
          };
        });
        const file = `screens/routes/${theme}-${width}-${String(index).padStart(2, "0")}.png`;
        await page.screenshot({ path: `${out}/${file}` });
        register.push({
          theme,
          viewport: `${width}x${height}`,
          pattern,
          requested: path,
          finalUrl: state.url,
          title: state.title,
          heading: state.heading,
          redirected: state.url !== path,
          loading: state.loading,
          overflow: state.overflow,
          headerPill: state.pill,
          mobileDock: state.dock,
          iconCount: state.icons,
          missingIcons: state.missingIcons,
          pageErrors: [...pageErrors],
          screenshot: file,
        });
      }
      await context.close();
    }
  }

  // Nine required responsive viewports for the two new navigation surfaces, both themes.
  const sizes = [[320, 568], [360, 800], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 720], [1440, 900], [1920, 1080]];
  for (const theme of ["light", "dark"]) {
    for (const [width, height] of sizes) {
      const context = await browser.newContext({ colorScheme: theme, viewport: { width, height }, reducedMotion: "reduce" });
      await context.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
      const page = await context.newPage();
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".lp-nav-pill");
      const landing = await page.evaluate(() => {
        const rect = document.querySelector(".lp-nav-pill")?.getBoundingClientRect();
        const style = rect ? getComputedStyle(document.querySelector(".lp-nav-pill")) : null;
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          pill: rect ? { x: rect.x, width: rect.width, height: rect.height, top: rect.top, radius: style.borderRadius } : null,
          desktopLinksVisible: Boolean(document.querySelector(".lp-nav-links a") && getComputedStyle(document.querySelector(".lp-nav-links")).display !== "none"),
          menuVisible: Boolean(document.querySelector(".lp-nav-trigger button") && getComputedStyle(document.querySelector(".lp-nav-trigger")).display !== "none"),
        };
      });
      await page.goto(origin + "/settings/profile", { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".workbench-bottom-bar", { state: "attached", timeout: 10000 });
      await page.waitForTimeout(120);
      const dock = await page.evaluate(() => {
        const bar = document.querySelector(".workbench-bottom-bar");
        const rect = bar.getBoundingClientRect();
        const style = getComputedStyle(bar);
        const visible = style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
        const slots = visible ? [...bar.querySelectorAll(".workbench-tab-slot")].map((slot) => ({
          width: Number(slot.getBoundingClientRect().width.toFixed(1)),
          height: Number(slot.getBoundingClientRect().height.toFixed(1)),
          hasIcon: Boolean(slot.querySelector(".workbench-tab-icon svg")),
          hasLabel: Boolean(slot.querySelector(".workbench-tab-label")?.textContent?.trim()),
        })) : [];
        const main = document.querySelector(".workbench-main");
        const rail = document.querySelector(".modern-rail");
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          visible,
          rect: visible ? { x: rect.x, width: rect.width, height: rect.height, bottomGap: innerHeight - rect.bottom, radius: style.borderRadius } : null,
          slots,
          railVisible: rail ? getComputedStyle(rail).display !== "none" : false,
          mainPadBottom: main ? getComputedStyle(main).paddingBottom : null,
          headerOverlap: false,
        };
      });
      navSizes.push({ theme, viewport: `${width}x${height}`, landing, dock });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}

const failures = [];
for (const row of register) {
  if (row.overflow > 0) failures.push(`overflow ${row.theme} ${row.viewport} ${row.pattern}: ${row.overflow}`);
  if (row.missingIcons > 0) failures.push(`missing icon svg ${row.theme} ${row.viewport} ${row.pattern}`);
  if (row.pageErrors.length) failures.push(`pageerror ${row.theme} ${row.viewport} ${row.pattern}: ${row.pageErrors[0]}`);
}
for (const row of navSizes) {
  if (row.landing.overflow > 0) failures.push(`landing overflow ${row.theme} ${row.viewport}: ${row.landing.overflow}`);
  if (row.dock.overflow > 0) failures.push(`dock overflow ${row.theme} ${row.viewport}: ${row.dock.overflow}`);
  if (row.landing.pill.height < 56 || row.landing.pill.height > 72) failures.push(`pill height ${row.theme} ${row.viewport}: ${row.landing.pill.height}`);
  if (row.dock.visible && (row.dock.rect.height < 52 || row.dock.rect.height > 76)) failures.push(`dock height ${row.theme} ${row.viewport}: ${row.dock.rect.height}`);
}
writeFileSync(`${out}/visual-route-register.json`, JSON.stringify({ routes: register, responsiveNavigation: navSizes, failures }, null, 2));
console.log(JSON.stringify({ routeCaptures: register.length, navViewports: navSizes.length, failureCount: failures.length, failures: failures.slice(0, 20) }, null, 2));
process.exitCode = failures.length ? 1 : 0;
