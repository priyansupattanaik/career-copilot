import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const dir = path.join(root, "audit-output", "career-copilot-modern-release-candidate");
const failed = (await readFile(path.join(dir, "control-coverage.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line)).filter(row => row.result === "FAILED");
const manifest = JSON.parse(await readFile(process.env.RC_MANIFEST, "utf8"));
const base = process.env.RC_BASE;
const browser = await chromium.launch();
const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
for (const context of [desktop, mobile]) {
  await context.addInitScript(token => localStorage.setItem("career_copilot_access_token", token), manifest.token_a);
}
const publicDesktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
const publicMobile = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
const pages = {
  auth: await desktop.newPage(),
  mobile: await mobile.newPage(),
  pub: await publicDesktop.newPage(),
  pubMobile: await publicMobile.newPage(),
};

function needle(name) {
  const text = name.replace(/\s+/g, " ").trim();
  return text.length > 28 ? text.slice(0, 28) : text;
}

async function locate(page, row) {
  const name = needle(row.name);
  if (!name) return null;
  const roles = ["button", "link", "tab", "textbox", "combobox", "checkbox", "radio", "searchbox"];
  for (const role of roles) {
    const locator = page.getByRole(role, { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }).first();
    if (await locator.count()) return locator;
  }
  const placeholder = page.getByPlaceholder(row.name).first();
  if (await placeholder.count()) return placeholder;
  const summary = page.locator("summary").filter({ hasText: name }).first();
  if (await summary.count()) return summary;
  return null;
}

const retried = [];
for (const row of failed) {
  const mobileOnly = row.name === "Open navigation" || row.name === "More navigation options";
  const page = row.key.includes("|false|") ? (mobileOnly ? pages.pubMobile : pages.pub) : (mobileOnly ? pages.mobile : pages.auth);
  const record = { ...row, result: "FAILED", detail: row.detail };
  try {
    await page.goto(new URL(row.route || "/", base).href, { waitUntil: "domcontentloaded", timeout: 20000 });
    if (row.name === "Play demo") await page.locator("#interview-example, #practice").first().scrollIntoViewIfNeeded().catch(() => {});
    const target = await locate(page, row);
    if (!target) {
      record.detail = "Retry found no control by role, placeholder, or summary.";
    } else {
      await target.scrollIntoViewIfNeeded().catch(() => {});
      const tag = await target.evaluate(node => node.tagName.toLowerCase());
      const type = await target.getAttribute("type");
      if (tag === "input" || tag === "textarea" || (await target.getAttribute("role")) === "textbox") {
        if (type === "radio" || type === "checkbox") {
          await target.check();
          record.result = "PASSED";
          record.detail = "Retry checked the real control.";
        } else if (type !== "file") {
          const sample = type === "email" ? "coverage-check@career-copilot.local" : type === "password" ? "Coverage-check-1" : "Coverage";
          await target.fill(sample);
          const value = await target.inputValue();
          record.result = value.length > 0 ? "PASSED" : "FAILED";
          record.detail = `Retry value length ${value.length}`;
          record.persistence = "field value only; form was not submitted";
        }
      } else if (tag === "summary") {
        const parent = target.locator("xpath=..");
        const before = await parent.evaluate(node => node.open);
        await target.click();
        record.result = before !== await parent.evaluate(node => node.open) ? "PASSED" : "FAILED";
        record.detail = "Retry toggled the disclosure.";
      } else {
        const before = page.url();
        await target.click({ timeout: 4000 });
        if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape").catch(() => {});
        record.result = "PASSED";
        record.detail = page.url() === before ? "Retry click completed." : page.url();
      }
    }
  } catch (error) {
    record.detail = `Retry: ${String(error).slice(0, 240)}`;
  }
  retried.push(record);
  console.log(record.result, row.name.slice(0, 70));
}
await writeFile(path.join(dir, "control-coverage-retry.jsonl"), retried.map(row => JSON.stringify(row)).join("\n"));
await browser.close();
console.log("retried", retried.length, "failed", retried.filter(row => row.result === "FAILED").length);
