// Run from frontend. Use local demo data only, including for activation probes.
import { chromium } from "@playwright/test";
import { createServer, preview } from "vite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const recheck = process.argv.includes("--recheck");
const activate = recheck || process.argv.includes("--activate");
const origin = activate ? "http://127.0.0.1:3195" : "http://127.0.0.1:3196";
const output = "../audit-output/app-interactions";
mkdirSync(output, { recursive: true });
const ids = { username: "sample_candidate", jobId: "demo-job-1", pathId: "demo-path-1",
  topicId: "demo-item-1", sessionId: "demo-interview-1", reportId: "demo-ats-1" };
const routes = [...readFileSync("src/App.tsx", "utf8").matchAll(/\bpath="([^"]+)"/g)].map(([, route]) =>
  route === "*" ? "/missing/page" : route.startsWith("/") ? route.replace(/:(\w+)/g, (_, key) => ids[key]) : "/settings/" + route);
routes.push("/resume-analysis?tab=upload", "/resume-analysis?tab=resumes");
const local = { host: "127.0.0.1", port: Number(new URL(origin).port), strictPort: true };
const bundled = process.env.E2E_PREVIEW === "development";
const server = bundled
  ? await preview({ preview: local, build: { outDir: "../audit-output/test-browser-build" }, logLevel: "error" })
  : await createServer({ server: local, logLevel: "error" });
if (!bundled) await server.listen();
const browser = await chromium.launch();
const results = [];
const selector = 'button,a[href],input,select,textarea,summary,[role="button"],[role="tab"],[role="switch"]';

function inspect(selector) {
  const controls = [];
  for (const node of document.querySelectorAll(selector)) {
    if (node.closest('[inert],[aria-hidden="true"]') || !node.checkVisibility({visibilityProperty:true})) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const label = node.labels?.[0] || node.closest("label");
    const target = label && ["checkbox","radio","file"].includes(node.type) ? label : node;
    const box = target.getBoundingClientRect();
    const name = (node.getAttribute("aria-label") || node.innerText || node.placeholder || node.name || node.title || node.id || "").trim().slice(0,65);
    const key = node.tagName.toLowerCase() + "." + String(node.className).trim().split(" ").slice(0,2).join(".");
    const disabled = node.matches(":disabled,[aria-disabled=true]");
    const outside = rect.right > innerWidth + 1 || rect.left < -1;
    const font = parseFloat(getComputedStyle(node).fontSize);
    controls.push({ key, name, disabled, outside, w: Math.round(box.width), h: Math.round(box.height),
      zoom: node.matches("textarea,select,input:not([type=checkbox],[type=radio],[type=file],[type=hidden],[type=range])") && font < 16,
      scrollable: Boolean(node.closest('[role=tablist]')) });
  }
  return { actual: location.pathname + location.search, title: document.querySelector("h1")?.innerText,
    overflow: document.documentElement.scrollWidth - innerWidth, controls };
}

async function createContext(width, height) {
  const touch = width <= 1024;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
    reducedMotion: "reduce", serviceWorkers: "block", colorScheme: width === 375 || width === 1024 ? "dark" : "light" });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.endsWith("/public/profiles/sample_candidate")) {
      return route.fulfill({ json: { profile: { username: "sample_candidate", full_name: "Sample Candidate" }, sections: {} } });
    }
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: { message: "Offline audit" } });
    return route.continue();
  });
  return context;
}

async function sweep(width, height) {
  const context = await createContext(width, height);
  const page = await context.newPage();
  let errors = [];
  page.on("console", msg => {
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) errors.push(msg.text().slice(0,160));
  });
  page.on("pageerror", e => errors.push(e.message.slice(0,120)));
  for (const [index, path] of routes.entries()) {
    if (path === "/u/sample_candidate") await context.clearCookies();
    if (path === "/resume-analysis?tab=upload" || index === routes.indexOf("/onboarding")) await context.addCookies([{name:"career_copilot_demo", value:"1", url:origin}]);
    errors = [];
    try {
      if (index === 0 || ["/onboarding", "/u/sample_candidate", "/resume-analysis?tab=upload"].includes(path)) {
        await page.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 30000 });
      } else {
        await navigate(page, path);
      }
      await page.locator("h1:visible, .auth-page, [role=alert]:visible").first().waitFor({timeout:3500}).catch(() => {});
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      const view = await page.evaluate(inspect, selector);
      results.push({path, width, height, ...view, errors});
      if (activate && (width === 375 || width === 1280) && path === view.actual) {
        await probe(page, path, width);
      }
      if (!activate && (width === 320 || width === 1280)) await page.screenshot({ path: output + "/" + width + "-" + index + ".jpg", quality: 68, animations: "disabled" });
    } catch (error) {
      results.push({path, width, error: error.message.slice(0,140)});
    }
    writeFileSync(output + (activate ? "/activation-views.json" : "/views.json"), JSON.stringify(results, null, 2));
  }
  await context.close();
}

async function navigate(page, path) {
  await page.evaluate(path => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await page.waitForTimeout(120);
}

const probes = [];
async function probe(page, path, width) {
  // Index controls in a clean route, then use real pointer input in disposable demo state.
  const candidates = page.locator(selector);
  const buttons = await candidates.evaluateAll(nodes => nodes.flatMap((node, index) => {
    const box = node.getBoundingClientRect();
    if (!node.checkVisibility({visibilityProperty:true}) || box.width < 2 || box.height < 2 || node.closest('[inert],[aria-hidden="true"]') ||
      node.matches(':disabled,[aria-disabled=true],.skip-link,.wb-skip-link,.pp-skip')) return [];
    const name = (node.getAttribute("aria-label") || node.innerText || node.name || node.id || "").trim().slice(0,65);
    return [{index, name, tag: node.tagName, type: node.type, href: node.getAttribute("href")}];
  }));
  for (const item of buttons) {
    const result = { path, width, ...item };
    probes.push(result);
    let el = candidates.nth(item.index);
    try {
      const passive = /delete|remove|permanently|sign out|log out|logout|record|camera|microphone|download|export|upload|publish|start interview/i.test(item.name)
        || item.type === "file" || (item.href && !item.href.startsWith("/") && !item.href.startsWith("#"));
      const matches = (nodes, item) => nodes.findIndex(node =>
        node.tagName === item.tag && node.type === item.type && node.getAttribute("href") === item.href &&
        (node.getAttribute("aria-label") || node.innerText || node.name || node.id || "").trim().slice(0,65) === item.name &&
        node.checkVisibility({visibilityProperty:true}) && node.getBoundingClientRect().width >= 2 && !node.closest('[inert],[aria-hidden="true"]'));
      if (await el.evaluateAll(matches, item) < 0) {
        let index = await candidates.evaluateAll(matches, item);
        if (index < 0) {
          await navigate(page, "/missing/page");
          await navigate(page, path);
          index = await candidates.evaluateAll(matches, item);
        }
        if (index < 0) {
          result.status = "state changed";
          continue;
        }
        el = candidates.nth(index);
      }
      await el.evaluate(node => node.scrollIntoView({ block:"center", inline:"nearest", behavior:"instant" }));
      const options = { timeout: 1300, trial: Boolean(passive) };
      if (width === 375) await el.tap(options);
      else await el.click(options);
      result.status = passive ? "actionable only" : "activated";
      if (!passive) {
        await page.waitForTimeout(70);
        result.destination = new URL(page.url()).pathname;
        await page.keyboard.press("Escape");
        if (new URL(page.url()).pathname + new URL(page.url()).search !== path || await page.locator('[role=dialog]:visible').count()) {
          if (await page.locator('[role=dialog]:visible').count()) await navigate(page, "/missing/page");
          await navigate(page, path);
          await page.waitForTimeout(150);
        }
      }
    } catch (err) {
      result.status = "blocked";
      result.error = err.message.slice(0,650);
    }
    writeFileSync(output + "/probes.json", JSON.stringify(probes, null, 2));
  }
}

// Replay previously deferred actions independently, including changes to disposable demo data.
// No real account cookies, permission grants, local files or external network access are used.
async function replay(width) {
  const original = JSON.parse(readFileSync(output + "/probes.json", "utf8"));
  const todo = original.filter(p => p.width === width && p.status !== "activated");
  const seen = new Map();
  for (const item of todo) {
    const context = await createContext(width, width === 375 ? 812 : 800);
    const result = { ...item, status: "pending" };
    delete result.error;
    probes.push(result);
    try {
      // Previously the setup and draft URLs were both aliases for the live lobby.
      const liveControl = /^(Delete|Enable Camera Preview)$/.test(item.name);
      const path = liveControl && item.path.startsWith("/mock-interview/") ? "/mock-interview" : item.path;
      result.testedPath = path;
      if (!routes.includes(path)) throw new Error("Unknown route");
      const signedIn = !["/", "/teams", "/signin", "/sign-in", "/sign-up", "/signup"].includes(path);
      if (signedIn) await context.addCookies([{ name: "career_copilot_demo", value: "1", url: origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.setDefaultNavigationTimeout(30000);
      page.on("pageerror", error => { result.error = error.message.slice(0, 200); });
      page.on("dialog", dialog => dialog.dismiss());
      const press = target => width === 375 ? target.tap() : target.click();
      if (path === "/jobs/saved" && !/Demo Candidate|Log out/.test(item.name)) {
        await page.goto(origin + "/jobs");
        const save = page.getByRole("button", { name: "Save job", exact: true }).first();
        await press(save);
        await page.getByRole("button", { name: "Unsave job", exact: true }).first().waitFor();
        await navigate(page, path);
      } else {
        await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      }
      const key = JSON.stringify([item.path, item.tag, item.type, item.name, item.href]);
      const occurrence = seen.get(key) || 0;
      seen.set(key, occurrence + 1);
      let target;
      if (path === "/" && item.name === "Published") target = page.getByRole("switch", { name: "Published" });
      else if (path === "/" && item.href === "/") {
        target = page.getByRole("link", { name: item.name, exact: true }).nth(occurrence);
      } else if (path === "/" && item.name.endsWith("\n+")) {
        target = page.getByRole("button", { name: item.name.split("\n")[0], exact: true });
      } else if (path === "/settings/privacy" && /^(Camera,|Microphone,|Recording retention,)/.test(item.name)) {
        target = page.getByRole("combobox", { name: item.name, exact: true });
      } else if (item.name === "New upload" && item.type === "button") {
        target = page.getByRole("tab", { name: item.name, exact: true });
      } else if (item.type === "file") target = page.locator('input[type=file]').nth(occurrence);
      else if (item.name.includes("Demo Candidate")) target = page.locator(".modern-rail-user");
      else if (path === "/signin") target = page.locator(".auth-tile").filter({ hasText: item.name.split("\n")[0] });
      else if (item.tag === "SUMMARY") target = page.locator("summary").filter({ hasText: item.name });
      else if (item.type === "checkbox") target = page.getByRole("checkbox", { name: item.name, exact: true });
      else if (path === "/community" && item.name.endsWith("↗")) {
        target = page.getByRole("button", { name: item.name.split("\n")[0], exact: true });
      } else if (path === "/learning" && item.tag === "SELECT") {
        target = page.getByRole("combobox", { name: "Resume check", exact: true });
      } else if (item.tag === "SELECT") target = page.locator("select:visible").nth(occurrence);
      else if (item.tag === "A" && width === 375 && ["/dashboard", "/jobs", "/mock-interview", "/resume-analysis"].includes(item.href)) {
        target = page.getByRole("link", { name: item.name, exact: true }).nth(occurrence);
      } else if (item.tag === "A") target = page.locator("a:visible").filter({ hasText: item.name.split("\n")[0] }).nth(occurrence);
      else if (path.startsWith("/settings") && ["Resume", "About you", "Experience & education", "Job preferences", "Skills"].includes(item.name)) {
        target = page.getByRole("tab", { name: item.name, exact: true });
      } else target = page.getByRole("button", { name: item.name, exact: true }).nth(occurrence);
      if (path === "/teams") target = page.getByRole("link", { name: item.name, exact: true });
      if (item.type === "file") {
        await target.setInputFiles({ name: "sample.txt", mimeType: "text/plain", buffer: Buffer.from("Sample resume") });
      } else if (item.tag === "SELECT") {
        // The demo account has one saved report. Exercise the picker without inventing a second report.
        const singleReport = path === "/learning" && await target.evaluate(el => el.options.length === 1);
        const index = singleReport ? 0 : 1;
        await target.selectOption({ index });
        if (singleReport) result.singleOption = true;
        if (await target.evaluate(el => el.selectedIndex) !== index) throw new Error("Selection did not change");
      } else {
        await press(target);
      }
      if (item.name === "New upload" && item.type === "button") {
        await page.locator('.ra-hub-tabs [role="tab"][aria-selected="true"]').filter({ hasText: item.name }).waitFor();
      }
      if (path === "/settings/privacy" && /^(Camera,|Microphone,|Recording retention,)/.test(item.name)) {
        await page.getByRole("option").first().waitFor();
      }
      if (item.name === "Published") await page.getByRole("switch", { name: "Private" }).waitFor();
      await page.waitForTimeout(150);
      result.destination = new URL(page.url()).pathname;
      result.status = result.error ? "error" : "activated";
    } catch (error) {
      result.status = "blocked";
      result.error = error.message.slice(0, 480);
    } finally {
      await context.close();
      writeFileSync(output + "/recheck.json", JSON.stringify(probes, null, 2));
    }
  }
}

try {
  const batches = activate ? [[[375,812],[1280,800]]] : [[[320,640],[1280,800]],[[375,812],[768,1024]],[[1024,768],[844,390]]];
  if (recheck) await Promise.all([replay(375), replay(1280)]);
  else for (const pair of batches) {
    await Promise.all(pair.map(size => sweep(...size)));
  }
  const failures = results.filter(view => view.error || view.overflow > 1 || view.errors?.length);
  if (!recheck) console.log(results.length, "views", failures.length, "errors or overflow");
  if (activate) {
    if (!recheck) writeFileSync(output + "/probes.json", JSON.stringify(probes, null, 2));
    for (const status of ["activated", "actionable only", "state changed", "blocked"]) {
      console.log(status, probes.filter(p => p.status === status).length);
    }
  }
  if (failures.length || probes.some(p => p.status === "blocked" || p.status === "error")) process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
