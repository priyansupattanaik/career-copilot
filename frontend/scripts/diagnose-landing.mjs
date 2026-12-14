import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const baseUrl = process.argv[2] || process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const outDir = process.argv[3] ? resolve(process.argv[3]) : fileURLToPath(new URL("../test-results/landing-diagnose/", import.meta.url));
mkdirSync(outDir, { recursive: true });

const findings = [];
function note(level, name, detail) {
  findings.push({ level, name, detail });
  console.log(`${level.toUpperCase()}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function inspect(page) {
  return page.evaluate(() => {
    function rgba(value) {
      const match = value.match(/^rgba?\(([\d.,\s]+)\)$/);
      if (!match) return null;
      const [r, g, b, a = 1] = match[1].split(",").map(Number);
      return [r, g, b, a];
    }
    function luminance(rgb) {
      const linear = rgb.slice(0, 3).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    }
    function composite(front, back) {
      const alpha = front[3] + back[3] * (1 - front[3]);
      return [
        ...front.slice(0, 3).map((value, index) => alpha ? (value * front[3] + back[index] * back[3] * (1 - front[3])) / alpha : 0),
        alpha,
      ];
    }

    function backgroundFor(element) {
      let color = [0, 0, 0, 0];
      for (let node = element; node && color[3] < 1; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== "none" || style.opacity !== "1" || style.mixBlendMode !== "normal" || style.backdropFilter !== "none") {
          return { status: "requires pixel sampling", color: null };
        }
        const layer = rgba(style.backgroundColor);
        if (!layer) return { status: "unsupported color", color: null };
        color = composite(color, layer);
      }
      return color[3] === 1 ? { status: "solid composite", color } : { status: "no opaque surface", color: null };
    }

    const roles = [
      [".lp-hero h1", 3], [".lp-hero-description", 4.5], [".lp-eyebrow", 4.5],
      [".lp-primary", 4.5], [".lp-secondary", 4.5], [".lp-demo-question", 4.5],
      [".lp-demo-response", 4.5], [".lp-demo-toggle", 3], [".lp-demo-caption", 4.5],
      ["#practice h2", 3], ["#practice .lp-copy > p:not(.lp-eyebrow)", 4.5],
      ["#practice .lp-tag", 4.5], ["#practice .lp-sample-row p", 4.5], ["#system h2", 3],
      [".lp-stages h3", 4.5], [".lp-stages li p", 4.5], [".lp-evidence q", 4.5],
      [".lp-missing", 4.5], [".home-profile .lp-caption", 4.5],
      [".lp-final h2", 3], [".lp-final p:not(.lp-eyebrow)", 4.5], [".lp-footer", 4.5],
      [".lp-footer-links a", 4.5], [".lp-footer-meta", 4.5], [".lp-nav-links a", 4.5],
    ];
    const contrast = roles.flatMap(([selector, minimum]) => {
      const elements = Array.from(document.querySelectorAll(selector)).filter(e => e.getClientRects().length && getComputedStyle(e).visibility === "visible");
      if (!elements.length) return [{ selector, status: "not rendered at viewport", minimum }];
      return elements.map(element => {
        const style = getComputedStyle(element);
        const foreground = getComputedStyle(element).color;
        const background = backgroundFor(element);
        const color = rgba(foreground);
        const foregroundLuma = color && background.color ? luminance(composite(color, background.color)) : null;
        const backgroundLuma = background.color ? luminance(background.color) : null;
        const ratio = foregroundLuma !== null && backgroundLuma !== null ? (Math.max(foregroundLuma, backgroundLuma) + 0.05) / (Math.min(foregroundLuma, backgroundLuma) + 0.05) : null;
        const border = rgba(style.borderTopColor);
        const borderLuma = border && background.color ? luminance(composite(border, background.color)) : null;
        const boundaryRatio = selector === ".lp-demo-toggle" && borderLuma !== null && backgroundLuma !== null ? (Math.max(borderLuma, backgroundLuma) + 0.05) / (Math.min(borderLuma, backgroundLuma) + 0.05) : null;
        return { selector, minimum, foreground, background: background.color, status: background.status, ratio, boundaryRatio };
      });
    });

    const selectors = [".lp-header", ".lp-hero", ".lp-demo", ".lp-demo video", "#practice", "#system", ".lp-stages li", ".home-profile", ".lp-final", ".lp-footer"];
    const boxes = selectors.flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
      const r = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { selector, width: r.width, height: r.height, x: r.x, y: r.y, opacity: style.opacity, padding: style.padding, fontFamily: style.fontFamily, fontSize: style.fontSize, radius: style.borderRadius, animationName: style.animationName };
    }));
    const video = document.querySelector(".lp-demo video");
    const h1 = document.querySelector("h1");
    return {
      theme: document.documentElement.dataset.theme,
      viewport: [innerWidth, innerHeight],
      width: document.documentElement.scrollWidth,
      anchorTop: document.querySelector("#practice").getBoundingClientRect().top,
      h1: h1.textContent.trim().replace(/\s+/g, " "),
      headingFonts: [h1, ...h1.querySelectorAll("span")].map(element => getComputedStyle(element).fontFamily),
      video: video && { width: video.videoWidth, height: video.videoHeight, paused: video.paused, error: video.error?.code, currentTime: video.currentTime, fit: getComputedStyle(video).objectFit },
      brokenImages: Array.from(document.images).filter(img => img.complete && !img.naturalWidth).map(img => new URL(img.src).pathname),
      contrast,
      boxes,
    };
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const output = [];
  try {
    for (const colorScheme of ["light", "dark"]) {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        const context = await browser.newContext({ colorScheme, viewport });
        const page = await context.newPage();
        const surface = colorScheme + "-" + viewport.width;
        page.on("pageerror", error => note("error", "page-error", error.name));
        page.on("console", message => {
          if (message.type() !== "error") return;
          const origin = message.location().url;
          if (origin.endsWith("/health/live")) note("warn", "optional-backend-health", surface);
          else note("error", "console-error", message.text().slice(0, 250));
        });
        page.on("requestfailed", request => {
          if (!/favicon|fonts\.googleapis|fonts\.gstatic|hot-update|health\/live/i.test(request.url()) &&
              request.failure()?.errorText !== "net::ERR_ABORTED") {
            note("error", "request-failed", new URL(request.url()).pathname);
          }
        });
        const response = await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
        await page.locator(".lp-hero h1").waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => document.querySelector(".lp-demo video")?.readyState >= 2, undefined, { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(500);
        const view = await inspect(page);
        output.push(view);
        if (!response?.ok()) note("error", "page-load", String(response?.status()));
        if (view.width !== viewport.width) note("error", "horizontal-overflow", surface);
        if (!/Know your fit\. Show up ready\./.test(view.h1) || !view.headingFonts.every(font => font === view.headingFonts[0] && font.includes("Instrument Serif"))) note("error", "heading-family-or-copy", surface);
        if (view.boxes.some(box => box.width === 0 || box.height === 0 || (box.opacity !== "1" && box.y < viewport.height))) note("error", "hidden-or-missing-content", surface);
        if (view.boxes.filter(box => box.selector === ".lp-stages li").length !== 3) note("error", "workflow-stage-count", surface);
        if (view.brokenImages.length) note("error", "broken-image", view.brokenImages.join(", "));
        if (!view.video || view.video.paused || !view.video.width || view.video.error || view.video.fit !== "contain") note("error", "video", JSON.stringify(view.video));
        for (const sample of view.contrast) {
          if (sample.ratio === null && sample.status !== "not rendered at viewport") note("warn", "contrast-needs-pixels", sample.selector + " " + surface);
          if ((sample.ratio != null && sample.ratio < sample.minimum) || (sample.boundaryRatio != null && sample.boundaryRatio < 3)) note("error", "contrast", JSON.stringify(sample));
        }
        await page.screenshot({ path: join(outDir, surface + "-hero.png") });
        for (const [section, selector] of [["practice", "#practice"], ["system", "#system"], ["profile", ".lp-profile"], ["final", ".lp-final"], ["footer", ".lp-footer"]]) {
          await page.locator(selector).evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
          await page.waitForTimeout(300);
          const stickyTop = await page.locator(".lp-header").evaluate(el => el.getBoundingClientRect().top);
          if (Math.abs(stickyTop) > 1) note("error", "sticky-header", surface + " " + section);
          await page.screenshot({ path: join(outDir, surface + "-" + section + ".png") });
        }
        await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({ path: join(outDir, surface + "-full.png"), fullPage: true });
        if (viewport.width < 1024) {
          await page.getByRole("button", { name: "Open navigation" }).click();
          const dialog = page.getByRole("dialog", { name: "Mobile navigation" });
          await dialog.waitFor();
          await page.waitForTimeout(260);
          await page.screenshot({ path: join(outDir, surface + "-menu.png") });
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "detached" });
        }
        note("info", "viewport", surface + " " + JSON.stringify({ video: view.video, measuredContrast: view.contrast.filter(item => item.ratio != null).length }));
        await context.close();
      }
    }
  } finally {
    await browser.close();
    writeFileSync(join(outDir, "landing-signals.json"), JSON.stringify({ findings, output }, null, 2));
  }
  const errors = findings.filter(f => f.level === "error");
  const warns = findings.filter(f => f.level === "warn");
  console.log(`\n=== DIAGNOSE SUMMARY ===\nerrors=${errors.length} warns=${warns.length} out=${outDir}`);
  if (errors.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
