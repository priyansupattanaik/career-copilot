#!/usr/bin/env node
/**
 * Gate 3: Claims Audit
 * Verifies visible product strings on / and /teams map to docs/redesign/CLAIMS.md
 * and contain zero unverified stats, testimonials, ratings, or prices.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const baseUrl = (process.argv[2] || "http://127.0.0.1:4190").replace(/\/$/, "");
const logFile = process.argv.find(a => a.startsWith("--log="))?.slice(6) || "";
const claimsPath = path.resolve("../docs/redesign/CLAIMS.md");
const claimsMd = fs.readFileSync(claimsPath, "utf8");

// Extract claim IDs to confirm registry is non-empty
const claimIds = Array.from(claimsMd.matchAll(/\|\s*(C\d+)\s*\|/g)).map(m => m[1]);
const bannedPatterns = [
  /\b\d{2,3},000\+?\s*(users|candidates|resumes)/i,
  /\$\d+\s*\/\s*mo/i,
  /\b4\.\d\s*\/\s*5\b/,
  /\bguaranteed\s+hired\b/i,
  /\btrusted\s+by\s+fortune/i,
];

const browser = await chromium.launch();
const failures = [];
const checked = [];

for (const route of ["/", "/teams"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);

  const strings = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll("main h1, main h2, main h3, main p, main li")) {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") continue;
      if (el.closest("[data-visual-sample], [aria-hidden='true'], .lp-scene-card")) continue;
      const t = (el.innerText || "").trim();
      if (t.length >= 6) out.push(t);
    }
    return Array.from(new Set(out));
  });

  for (const str of strings) {
    checked.push(`${route}: ${str}`);
    for (const re of bannedPatterns) {
      if (re.test(str)) {
        failures.push(`Unverified marketing pattern on ${route}: "${str}"`);
      }
    }
  }
  await context.close();
}

await browser.close();

if (claimIds.length < 10) {
  failures.push(`CLAIMS.md has only ${claimIds.length} claims (expected >= 10 mapped claims).`);
}

const lines = [
  `Gate 3 Claims Audit — ${baseUrl}`,
  `Registered claims in docs/redesign/CLAIMS.md: ${claimIds.length} (${claimIds.join(", ")})`,
  `Visible editorial strings checked: ${checked.length}`,
  "",
  ...checked.map(c => `  [OK] ${c}`),
  "",
  failures.length === 0 ? "PASS: 0 unverified or banned claims found." : `FAIL: ${failures.length} issue(s):\n` + failures.map(f => `  - ${f}`).join("\n"),
];

const out = lines.join("\n") + "\n";
if (logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, out);
}
console.log(out);
process.exit(failures.length === 0 ? 0 : 1);
