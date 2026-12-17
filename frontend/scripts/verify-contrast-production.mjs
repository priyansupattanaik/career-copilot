import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(await readFile(process.env.RC_MANIFEST, "utf8"));
const origin = process.env.RC_PREVIEW;
const dir = path.join(root, "audit-output", "career-copilot-modern-release-candidate");
const shots = path.join(dir, "screenshots", "production");
await mkdir(shots, { recursive: true });
const routes = [
  ["dashboard", "/dashboard"],
  ["resume", "/resume-analysis"],
  ["interview", "/mock-interview"],
  ["jobs", "/jobs"],
  ["learning", "/learning"],
  ["community", "/community"],
  ["settings", "/settings/privacy"],
];
const browser = await chromium.launch();
const rows = [];
for (const [size, width, height] of [["desktop", 1440, 900], ["tablet", 768, 1024], ["mobile", 390, 844]]) {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.addInitScript(({ token, origin: expected, theme: mode }) => {
      if (location.origin === expected) localStorage.setItem("career_copilot_access_token", token);
      document.documentElement.dataset.theme = mode;
    }, { token: manifest.token_a, origin, theme });
    const page = await context.newPage();
    for (const [name, route] of routes) {
      await page.goto(origin + route, { waitUntil: "domcontentloaded" });
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.locator("main h1, main h2").first().waitFor({ timeout: 15000 });
      const stem = `${name}-${size}-${theme}`;
      const fg = await page.screenshot({ path: path.join(shots, `${stem}.png`), animations: "disabled" });
      const cells = await page.evaluate(() => {
        const list = [];
        for (const el of document.querySelectorAll("main *")) {
          if (el.children.length || !el.textContent.trim() || !(el instanceof HTMLElement)) continue;
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight || !box.width || box.width * box.height > 150000) continue;
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          if (hit !== el) continue;
          let uncertain = false;
          let layered = false;
          for (let node = el; node; node = node.parentElement) {
            const parent = getComputedStyle(node);
            if (parent.opacity !== "1" || parent.mixBlendMode !== "normal" || parent.filter !== "none" || parent.backgroundClip === "text") uncertain = true;
            if (parent.backgroundImage !== "none") layered = true;
          }
          list.push({
            txt: el.innerText.trim().slice(0, 85),
            rgb: style.webkitTextFillColor || style.color,
            x: Math.ceil(box.x), y: Math.ceil(box.y), r: Math.floor(box.right), b: Math.floor(box.bottom),
            large: parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.667 && parseInt(style.fontWeight, 10) >= 700),
            uncertain, layered,
          });
        }
        return list;
      });
      const style = await page.addStyleTag({ content: "main * {-webkit-text-fill-color:transparent !important;text-shadow:none !important;}" });
      const bg = await page.screenshot({ animations: "disabled" });
      await style.evaluate(node => node.remove());
      const data = await page.evaluate(async ({ before, after, cells: input }) => {
        async function pixels(b64) {
          const image = new Image();
          image.src = `data:image/png;base64,${b64}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, image.width, image.height).data;
        }
        const [front, back] = await Promise.all([pixels(before), pixels(after)]);
        const lum = rgb => rgb.reduce((sum, channel, index) => {
          const value = channel / 255;
          return sum + [0.2126, 0.7152, 0.0722][index] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
        }, 0);
        return input.map(cell => {
          if (cell.uncertain || cell.layered) {
            return { text: cell.txt, color: cell.rgb, layered: cell.layered, uncertain: cell.uncertain, status: "inconclusive", reason: "Gradient, image, opacity, blend, or filter is in the ancestor chain. A single sampled color would mis-state the composited contrast." };
          }
          const nums = cell.rgb.match(/[.\d]+/g)?.map(Number);
          let low = Infinity;
          let hits = 0;
          if (nums && nums.length >= 3 && cell.rgb.startsWith("rgb")) {
            for (let y = cell.y; y < cell.b; y += 2) {
              for (let x = cell.x; x < cell.r; x += 2) {
                const index = (y * innerWidth + x) * 4;
                if (Math.abs(front[index] - back[index]) + Math.abs(front[index + 1] - back[index + 1]) + Math.abs(front[index + 2] - back[index + 2]) < 24) continue;
                const base = [back[index], back[index + 1], back[index + 2]];
                const alpha = nums[3] ?? 1;
                const background = lum(base);
                const foreground = lum(base.map((channel, channelIndex) => alpha * nums[channelIndex] + (1 - alpha) * channel));
                low = Math.min(low, (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05));
                hits += 1;
              }
            }
          }
          const threshold = cell.large ? 3 : 4.5;
          const minimum = hits ? Number(low.toFixed(3)) : null;
          return { text: cell.txt, color: cell.rgb, layered: false, threshold, pixels: hits, minimum, status: minimum == null ? "inconclusive" : minimum >= threshold ? "pass" : "fail" };
        });
      }, { before: fg.toString("base64"), after: bg.toString("base64"), cells });
      const fails = data.filter(item => item.status === "fail");
      rows.push({ stem, fails: fails.length, inconclusive: data.filter(item => item.status === "inconclusive").length, measured: data.filter(item => item.status === "pass" || item.status === "fail").length, sampleFails: fails.slice(0, 8) });
      console.log(stem, "fail", fails.length, "measured", data.filter(item => item.minimum != null).length);
    }
    await context.close();
  }
}
await writeFile(path.join(dir, "contrast.json"), JSON.stringify(rows, null, 2));
await browser.close();
