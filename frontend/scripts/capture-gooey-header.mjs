import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdirSync } from "node:fs";
import path from "node:path";

const out = path.resolve("../audit-output/gooey-header");
const shots = path.join(out, "screenshots");
const clips = path.join(out, "clips");
mkdirSync(shots, { recursive: true });
mkdirSync(clips, { recursive: true });

const server = await createServer({
  server: { port: 3198, host: "127.0.0.1", strictPort: true },
  logLevel: "silent",
});
await server.listen();
const origin = "http://127.0.0.1:3198";
const browser = await chromium.launch();
const notes = [];

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

try {
  for (const theme of ["light", "dark"]) {
    for (const reduced of [false, true]) {
      const context = await browser.newContext({
        colorScheme: theme,
        reducedMotion: reduced ? "reduce" : "no-preference",
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      });
      await context.addInitScript((value) => localStorage.setItem("career-copilot-theme", value), theme);
      const page = await context.newPage();
      const tag = theme + (reduced ? "-reduced" : "");
      await page.goto(origin + "/", { waitUntil: "networkidle" });
      await settle(page);
      for (const width of [320, 360, 390, 768, 1024, 1280, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
        await settle(page);
        await page.screenshot({ path: path.join(shots, `top-${tag}-${width}.png`) });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await settle(page);
      if (!reduced) {
        const practice = page.locator('[data-lh-item="practice"]');
        await practice.hover();
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(shots, `hover-${tag}-1440.png`) });
        const align = await page.evaluate(() => {
          const item = document.querySelector('[data-lh-item="practice"]').getBoundingClientRect();
          const blob = document.querySelector(".lh-b-hover").getBoundingClientRect();
          return { itemTop: item.top, blobTop: blob.top, itemBottom: item.bottom, blobBottom: blob.bottom };
        });
        notes.push({ theme, align });
        await page.mouse.down();
        await page.waitForTimeout(120);
        await page.screenshot({ path: path.join(shots, `pressed-${tag}-1440.png`) });
        await page.mouse.up();
      }
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.screenshot({ path: path.join(shots, `focus-${tag}-1440.png`) });
      await page.getByRole("button", { name: "Platform", exact: true }).click();
      await page.waitForTimeout(reduced ? 50 : 450);
      await page.screenshot({ path: path.join(shots, `platform-${tag}-1440.png`) });
      await page.keyboard.press("Escape");
      for (let y = 0; y <= 320; y += 40) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(20);
      }
      await page.waitForTimeout(reduced ? 80 : 900);
      await page.screenshot({ path: path.join(shots, `scrolled-${tag}-1440.png`) });
      await page.evaluate(() => window.scrollTo(0, 1600));
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(shots, `hidden-${tag}-1440.png`) });
      await page.evaluate(() => window.scrollTo(0, 0));
      await context.close();
    }

    const mobile = await browser.newContext({
      colorScheme: theme,
      viewport: { width: 390, height: 844 },
      recordVideo: { dir: clips, size: { width: 390, height: 844 } },
    });
    await mobile.addInitScript((value) => localStorage.setItem("career-copilot-theme", value), theme);
    const mpage = await mobile.newPage();
    await mpage.goto(origin + "/", { waitUntil: "networkidle" });
    await settle(mpage);
    await mpage.screenshot({ path: path.join(shots, `mobile-top-${theme}-390.png`) });
    await mpage.getByRole("button", { name: "Open navigation" }).click();
    await mpage.waitForTimeout(1200);
    await mpage.screenshot({ path: path.join(shots, `mobile-open-${theme}-390.png`) });
    await mpage.getByRole("button", { name: "Close menu" }).click();
    await mpage.waitForTimeout(140);
    await mpage.screenshot({ path: path.join(shots, `mobile-closing-${theme}-390.png`) });
    const video = mpage.video();
    await mobile.close();
    if (video) await video.saveAs(path.join(clips, `mobile-menu-${theme}.webm`));
  }

  const desk = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: clips, size: { width: 1440, height: 900 } },
  });
  await desk.addInitScript(() => localStorage.setItem("career-copilot-theme", "light"));
  const dpage = await desk.newPage();
  await dpage.goto(origin + "/", { waitUntil: "networkidle" });
  await settle(dpage);
  const links = ["practice", "system", "platform", "community", "teams"];
  for (const name of links) {
    await dpage.locator(`[data-lh-item="${name}"]`).hover();
    await dpage.waitForTimeout(280);
  }
  await dpage.evaluate(() => window.scrollTo({ top: 420, behavior: "instant" }));
  await dpage.waitForTimeout(900);
  await dpage.getByRole("button", { name: "Platform", exact: true }).click();
  await dpage.waitForTimeout(700);
  await dpage.keyboard.press("Escape");
  const deskVideo = dpage.video();
  await desk.close();
  if (deskVideo) await deskVideo.saveAs(path.join(clips, "desktop-hover-scroll-platform.webm"));
} finally {
  await browser.close();
  await server.close();
}

console.log(JSON.stringify(notes, null, 2));
