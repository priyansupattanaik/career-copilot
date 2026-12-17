import { chromium } from "@playwright/test";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const rows = JSON.parse(await readFile(path.join(root, "audit-output", "career-copilot-modern-complete-closure", "interaction-inventory.json"), "utf8"));
const manifest = JSON.parse(await readFile(process.env.RC_MANIFEST, "utf8"));
const base = process.env.RC_BASE;
const out = path.join(root, "audit-output", "career-copilot-modern-release-candidate", "control-coverage.jsonl");
const LIVE = {
  report: "/resume-analysis/report/db3d8e96-fe32-4bd6-9d09-8deb5c66af66",
  interviewReport: "/mock-interview/report/6690ba6d-d4c7-4e7c-a372-0a55f620700e",
  job: "/jobs/66a042cc-e690-4e97-ad4a-83f6340359f2",
  learning: "/learning/86c68ddc-4023-4904-ab59-dd300eafea60",
};
const PROTECTED = /^\/(dashboard|jobs|community|learning|mock-interview|resume-analysis|settings|onboarding)(\/|$|\?)/;
const SHELL_BUTTONS = new Set([
  "Account menu for Closure Candidate",
  "More navigation options",
  "Theme: dark. Switch to light mode.",
  "Theme: light. Switch to dark mode.",
  "Search",
  "Open navigation",
  "Platform",
]);
const uuid = /\/[0-9a-f]{8}-[0-9a-f-]{27,}/i;

function remap(route) {
  if (/^\/resume-analysis\/report\//.test(route)) return LIVE.report;
  if (/^\/mock-interview\/report\//.test(route)) return LIVE.interviewReport;
  if (/^\/mock-interview\/session\//.test(route)) return "/mock-interview";
  if (/^\/jobs\/[0-9a-f-]{36}/i.test(route)) return LIVE.job;
  if (/^\/learning\/[0-9a-f-]{36}/i.test(route)) return LIVE.learning;
  return route;
}

function destructive(name) {
  return /delete|erase|permanently|remove account/i.test(name);
}

function shellKey(row) {
  if (row.tag === "a") return `link|${row.authed}|${row.name}|${row.href}`;
  if (row.tag === "button" && SHELL_BUTTONS.has(row.name)) return `shell|${row.authed}|${row.name}`;
  const route = remap(row.route).replace(uuid, "/:id");
  return `${row.tag}|${row.authed}|${route}|${row.name}|${row.type || ""}`;
}

const pending = [];
const seen = new Set();
for (const [index, row] of rows.entries()) {
  const key = shellKey(row);
  if (seen.has(key)) continue;
  seen.add(key);
  pending.push({ key, index, row: { ...row, route: remap(row.route) } });
}

await writeFile(out, "");
const browser = await chromium.launch();
const authed = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
const pub = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
await authed.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), manifest.token_a);
const pages = { true: await authed.newPage(), false: await pub.newPage() };
const here = { true: "", false: "" };

function pageFor(row) {
  return pages[String(Boolean(row.authed))];
}

async function settle(page, route) {
  const target = new URL(route || "/", base).href;
  const key = String(page === pages.true);
  if (here[key] !== target) {
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20000 });
    here[key] = page.url();
  }
}

async function run(item) {
  const { row } = item;
  const page = pageFor(row);
  const record = {
    key: item.key,
    index: item.index,
    route: row.route,
    tag: row.tag,
    name: row.name,
    href: row.href || "",
    result: "FAILED",
    detail: "",
    persistence: "none observed",
  };
  try {
    if (row.tag === "a" && row.href && /^https?:/i.test(row.href) && !row.href.startsWith(base)) {
      await settle(page, row.route);
      const link = page.locator(`a[href=${JSON.stringify(row.href)}]`).first();
      await link.waitFor({ state: "attached", timeout: 5000 });
      record.result = "BLOCKED_EXTERNAL";
      record.detail = `Located without opening. href=${await link.getAttribute("href")}`;
      return record;
    }
    if (destructive(row.name) || row.name === "Refresh listings") {
      record.result = row.name === "Refresh listings" ? "BLOCKED_EXTERNAL" : "NOT_APPLICABLE_WITH_REASON";
      record.detail = row.name === "Refresh listings"
        ? "Refresh listings calls external job sources. Not invoked."
        : "Irreversible control is not clicked on the primary disposable account. Dedicated create-and-delete coverage is recorded separately.";
      return record;
    }
    await settle(page, row.requested || row.route);
    if (row.tag === "a") {
      const link = page.locator(`a[href=${JSON.stringify(row.href)}]`).filter({ hasText: row.name }).first();
      const target = (await link.count()) ? link : page.getByRole("link", { name: row.name, exact: true }).first();
      await target.waitFor({ state: "attached", timeout: 5000 });
      const before = page.url();
      if (String(row.href || "").startsWith("#")) {
        await target.focus();
        await target.press("Enter");
        const hash = new URL(page.url()).hash;
        const focused = await page.evaluate((href) => {
          const id = href.slice(1);
          const node = document.getElementById(id);
          return Boolean(node && (document.activeElement === node || node.contains(document.activeElement)));
        }, row.href);
        record.result = hash === row.href || focused ? "PASSED" : "FAILED";
        record.detail = `hash=${hash} focused=${focused}`;
      } else {
        await target.click({ timeout: 5000 });
        await page.waitForLoadState("domcontentloaded").catch(() => {});
        const actual = new URL(page.url());
        const expected = new URL(row.href, base);
        const signedOutGate = !row.authed && PROTECTED.test(expected.pathname) && actual.pathname === "/sign-in";
        const arrived = actual.pathname === expected.pathname && (!expected.search || actual.search === expected.search);
        const stayed = row.href === "/" && actual.pathname === "/" && before.endsWith("/");
        record.result = arrived || signedOutGate || stayed ? "PASSED" : "FAILED";
        record.detail = signedOutGate ? `signed-out gate ${actual.pathname}${actual.search}` : actual.href;
        here[String(Boolean(row.authed))] = page.url();
      }
      return record;
    }
    if (row.tag === "summary") {
      const summary = page.locator("summary").filter({ hasText: row.name }).first();
      await summary.waitFor({ timeout: 5000 });
      const parent = summary.locator("xpath=..");
      const before = await parent.evaluate(node => node.open);
      await summary.click();
      const after = await parent.evaluate(node => node.open);
      record.result = before !== after ? "PASSED" : "FAILED";
      record.detail = `open ${before} -> ${after}`;
      if (after !== before) await summary.click().catch(() => {});
      return record;
    }
    if (row.tag === "select") {
      const options = page.locator("select");
      const count = await options.count();
      let match = null;
      const wanted = row.name.replace(/\s+/g, " ").trim();
      for (let i = 0; i < count; i += 1) {
        const text = (await options.nth(i).innerText()).replace(/\s+/g, " ").trim();
        if (text && (wanted.startsWith(text) || text.startsWith(wanted.slice(0, 24)))) match = options.nth(i);
      }
      if (!match) throw new Error(`select not found among ${count}`);
      const values = await match.locator("option").evaluateAll(nodes => nodes.map(node => node.value));
      const next = values[1] || values[0];
      await match.selectOption(next);
      const selected = await match.inputValue();
      record.result = selected === next ? "PASSED" : "FAILED";
      record.detail = `selected ${selected}`;
      record.persistence = "selection changed in the page; not submitted unless a later workflow saves it";
      if (values[0]) await match.selectOption(values[0]).catch(() => {});
      return record;
    }
    if (row.tag === "input" || row.tag === "textarea") {
      const role = row.tag === "textarea" ? "textbox" : "textbox";
      let field = page.getByRole(role, { name: row.name, exact: true }).first();
      if (!(await field.count())) field = page.getByLabel(row.name).first();
      if (!(await field.count()) && row.type === "file") field = page.locator("input[type=file]").first();
      await field.waitFor({ state: "attached", timeout: 5000 });
      const type = await field.getAttribute("type");
      if (type === "file") {
        record.result = "NOT_APPLICABLE_WITH_REASON";
        record.detail = "File input is exercised by the resume upload lifecycle, not by a second anonymous upload during the inventory pass.";
        return record;
      }
      if (type === "radio" || type === "checkbox") {
        await field.check();
        record.result = (await field.isChecked()) ? "PASSED" : "FAILED";
        record.detail = `checked=${await field.isChecked()}`;
        return record;
      }
      const sample = type === "email" ? "coverage-check@career-copilot.local" : type === "password" ? "Coverage-check-1" : "Coverage check";
      await field.fill(sample);
      record.result = (await field.inputValue()) === sample ? "PASSED" : "FAILED";
      record.detail = type === "password" ? "password value set and read back" : `value=${sample}`;
      record.persistence = "field value only; form was not submitted by this pass";
      return record;
    }
    if (row.tag === "button") {
      let button = page.getByRole("button", { name: row.name, exact: true }).first();
      if (!(await button.count())) button = page.getByRole("button", { name: row.name }).first();
      await button.waitFor({ timeout: 5000 });
      const before = page.url();
      await button.click({ timeout: 5000 });
      await page.waitForTimeout(200);
      const dialog = page.getByRole("dialog");
      if (await dialog.count()) {
        record.detail = "dialog opened";
        await page.keyboard.press("Escape").catch(() => {});
        record.result = "PASSED";
        return record;
      }
      const after = page.url();
      record.result = "PASSED";
      record.detail = after === before ? "click completed without navigation" : after;
      if (after !== before) {
        here[String(Boolean(row.authed))] = after;
        await page.goBack({ waitUntil: "domcontentloaded" }).catch(async () => settle(page, row.route));
        here[String(Boolean(row.authed))] = page.url();
      }
      return record;
    }
    record.result = "NOT_APPLICABLE_WITH_REASON";
    record.detail = `Unsupported archived tag ${row.tag}`;
  } catch (error) {
    record.detail = String(error).replace(/\u001b\[[0-9;]*m/g, "").slice(0, 400);
  }
  return record;
}

let failed = 0;
for (const item of pending) {
  const record = await run(item);
  if (record.result === "FAILED") failed += 1;
  await appendFile(out, `${JSON.stringify(record)}\n`);
  console.log(record.result, item.row.tag, item.row.name.slice(0, 80));
}
await browser.close();
console.log("executed", pending.length, "failed", failed);
if (failed) process.exitCode = 1;
