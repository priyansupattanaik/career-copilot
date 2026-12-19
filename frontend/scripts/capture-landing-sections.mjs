import { chromium } from "@playwright/test";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const shots = path.join(root, "audit-output", "landing-final", "gallery", "screenshots");
mkdirSync(shots, { recursive: true });
const base = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
await page.addInitScript(() => localStorage.setItem("career-copilot-theme", "light"));
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);

async function shot(name) {
  await page.screenshot({ path: path.join(shots, name) });
}

const track = page.locator(".journey-track");
await page.locator("#journey-title").scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await shot("journey-start-light-1440.png");
const box = await track.boundingBox();
await page.evaluate(y => window.scrollTo(0, y), box.y + box.height * 0.12);
await page.waitForTimeout(350);
await shot("journey-step1-light-1440.png");
await page.evaluate(y => window.scrollTo(0, y), box.y + box.height * 0.37);
await page.waitForTimeout(350);
await shot("journey-step2-light-1440.png");
await page.evaluate(y => window.scrollTo(0, y), box.y + box.height * 0.62);
await page.waitForTimeout(350);
await shot("journey-step3-light-1440.png");

await page.locator(".lp-manifesto-stage").scrollIntoViewIfNeeded();
await page.waitForTimeout(600);
await shot("manifesto-light-1440.png");
await page.locator(".lp-honest").scrollIntoViewIfNeeded();
await page.waitForTimeout(700);
await shot("manifesto-honest-light-1440.png");

await page.locator(".lp-bento").scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await shot("bento-light-1440.png");
await page.locator(".lp-bento-phone").hover();
await page.waitForTimeout(200);
await shot("bento-hover-light-1440.png");

await page.evaluate(() => window.scrollTo(0, 200));
await page.waitForTimeout(200);
await shot("rail-light-1440.png");
for (const width of [1920, 2560]) {
  await page.setViewportSize({ width, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 200));
  await page.waitForTimeout(250);
  await shot(`rail-light-${width}.png`);
}

await page.setViewportSize({ width: 1440, height: 900 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.getByRole("button", { name: "Platform" }).click();
await page.waitForTimeout(250);
await shot("header-platform-light-1440.png");
await page.keyboard.press("Escape");
await page.getByLabel("Primary").getByRole("link", { name: "Get started" }).hover();
await page.waitForTimeout(250);
await shot("header-blob-light-1440.png");

await page.setViewportSize({ width: 390, height: 844 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.getByRole("button", { name: "Open navigation" }).click();
await page.waitForTimeout(300);
await shot("header-sheet-light-390.png");
await page.keyboard.press("Escape");
await page.evaluate(() => window.scrollTo(0, 900));
await page.waitForTimeout(300);
await shot("mobile-cta-light-390.png");
await page.locator(".lp-close").scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await shot("mobile-cta-close-light-390.png");
await page.locator(".journey-scene").first().scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await shot("journey-mobile-light-390.png");

const reduced = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
const quiet = await reduced.newPage();
await quiet.addInitScript(() => localStorage.setItem("career-copilot-theme", "light"));
await quiet.goto(base + "/", { waitUntil: "networkidle" });
await quiet.locator(".lp-manifesto").scrollIntoViewIfNeeded();
await quiet.waitForTimeout(300);
await quiet.screenshot({ path: path.join(shots, "manifesto-reduced-light-1440.png") });
await reduced.close();

const dark = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const darkPage = await dark.newPage();
await darkPage.addInitScript(() => localStorage.setItem("career-copilot-theme", "dark"));
await darkPage.goto(base + "/", { waitUntil: "networkidle" });
await darkPage.locator(".lp-manifesto-stage").scrollIntoViewIfNeeded();
await darkPage.waitForTimeout(500);
await darkPage.screenshot({ path: path.join(shots, "manifesto-dark-1440.png") });
await darkPage.locator(".lp-bento").scrollIntoViewIfNeeded();
await darkPage.waitForTimeout(400);
await darkPage.screenshot({ path: path.join(shots, "bento-dark-1440.png") });
const darkTrack = await darkPage.locator(".journey-track").boundingBox();
await darkPage.evaluate(y => window.scrollTo(0, y), darkTrack.y + darkTrack.height * 0.37);
await darkPage.waitForTimeout(300);
await darkPage.screenshot({ path: path.join(shots, "journey-step2-dark-1440.png") });
await dark.close();

const measure = await page.evaluate(() => {
  const frame = document.querySelector(".lp-frame").getBoundingClientRect().width;
  const img = document.querySelector(".journey-shot img").getBoundingClientRect().width;
  const close = getComputedStyle(document.querySelector(".lp-close"));
  return {
    frame: Math.round(frame),
    journeyImg: Math.round(img),
    ratio: Number((img / frame).toFixed(3)),
    closePad: close.paddingTop,
  };
});
console.log(JSON.stringify(measure));
await browser.close();
