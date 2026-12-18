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
      const rgb = value.match(/^rgba?\(([\d.,\s]+)\)$/);
      if (rgb) {
        const [r, g, b, a = 1] = rgb[1].split(",").map(Number);
        return [r, g, b, a];
      }
      const srgb = value.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/);
      if (srgb) {
        return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
      }
      return null;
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
        if (style.backgroundImage !== "none" || style.mixBlendMode !== "normal" || style.backdropFilter !== "none") {
          return { status: "requires pixel sampling", color: null };
        }
        const layer = rgba(style.backgroundColor);
        if (!layer) return { status: "unsupported color", color: null };
        color = composite(color, layer);
      }
      return color[3] === 1 ? { status: "solid composite", color } : { status: "no opaque surface", color: null };
    }

    const roles = [
      [".match-demo h1", 3], [".match-prompt p", 4.5], [".match-foot .lp-text-action", 4.5],
      [".lp-primary", 4.5], [".lp-eyebrow", 4.5], [".lp-copy h2", 3],
      [".lp-copy > p:not(.lp-eyebrow)", 4.5], [".lp-checklist li", 4.5], ["#practice .lp-text-action", 4.5],
      [".lp-scene-question", 4.5], [".lp-scene-answer", 4.5], [".lp-scene-role", 4.5],
      [".lp-scene-clock", 4.5], [".lp-scene-speaker", 4.5], [".lp-scene-answer-label", 4.5],
      [".lp-scene-gap-note", 4.5], [".lp-scene-evidence-chip", 4.5], [".lp-scene-placeholder", 4.5],
      [".lp-stages h3", 4.5], [".lp-stages li p", 4.5],
      [".lp-sample h3", 4.5], [".lp-caption", 4.5], [".lp-tag", 4.5], [".lp-sample-row p", 4.5],
      [".lp-history-total", 4.5], [".home-profile .lp-copy > p:not(.lp-eyebrow)", 4.5],
      [".lp-final-card h2", 3], [".lp-final-card > p:not(.lp-eyebrow)", 4.5],
      [".lp-final-account", 4.5], [".lp-final-account a", 4.5],
      [".lp-footer p", 4.5], [".lp-footer-links a", 4.5], [".lp-footer-meta", 4.5], [".lp-nav-links a", 4.5],
    ];
    const contrast = roles.flatMap(([selector, minimum]) => {
      const elements = Array.from(document.querySelectorAll(selector)).filter(element => element.getClientRects().length && getComputedStyle(element).visibility === "visible");
      if (!elements.length) return [{ selector, status: "not rendered at viewport", minimum }];
      return elements.map(element => {
        const foreground = getComputedStyle(element).color;
        const background = backgroundFor(element);
        const color = rgba(foreground);
        const foregroundLuma = color && background.color ? luminance(composite(color, background.color)) : null;
        const backgroundLuma = background.color ? luminance(background.color) : null;
        const ratio = foregroundLuma !== null && backgroundLuma !== null ? (Math.max(foregroundLuma, backgroundLuma) + 0.05) / (Math.min(foregroundLuma, backgroundLuma) + 0.05) : null;
        return { selector, minimum, foreground, background: background.color, status: background.status, ratio };
      });
    });

    const selectors = [".lp-header", ".match-demo", ".lp-scene", ".lp-scene-card", "#practice", "#system", ".lp-stages li", ".home-profile", ".lp-final", ".lp-footer"];
    const boxes = selectors.flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        selector, width: rect.width, height: rect.height, x: rect.x, y: rect.y, opacity: style.opacity,
        padding: style.padding, fontFamily: style.fontFamily, fontSize: style.fontSize, radius: style.borderRadius, animationName: style.animationName,
      };
    }));
    const scene = document.querySelector(".lp-scene");
    const card = document.querySelector(".lp-scene-card");
    const videos = [...document.querySelectorAll(".lp-scene video")].map(video => ({
      src: video.currentSrc.split("/").pop() || "",
      width: video.videoWidth,
      height: video.videoHeight,
      paused: video.paused,
      muted: video.muted,
      attrMuted: video.hasAttribute("muted"),
      playsInline: video.playsInline,
      attrPlaysInline: video.hasAttribute("playsinline"),
      preload: video.preload,
      error: video.error?.code ?? null,
      currentTime: Number(video.currentTime.toFixed(2)),
      fit: getComputedStyle(video).objectFit,
    }));
    const frame = document.querySelector(".lp-scene-media-frame")?.getBoundingClientRect();
    const h1 = document.querySelector("h1");
    return {
      theme: document.documentElement.dataset.theme,
      viewport: [innerWidth, innerHeight],
      width: document.documentElement.scrollWidth,
      anchorTop: document.querySelector("#practice").getBoundingClientRect().top,
      h1: h1.textContent.trim().replace(/\s+/g, " "),
      headingFonts: [h1, ...h1.querySelectorAll("span")].map(element => getComputedStyle(element).fontFamily),
      scene: scene && {
        id: scene.getAttribute("data-scene-id"),
        playing: scene.getAttribute("data-playing"),
        playControls: document.querySelectorAll(".lp-scene-play, .lp-scene-disclosure").length,
        thumbs: document.querySelectorAll(".lp-scene-thumb").length,
        activeThumbs: document.querySelectorAll('.lp-scene-thumb[data-active="true"]').length,
        activeThumb: document.querySelector('.lp-scene-thumb[data-active="true"]')?.getAttribute("aria-label") ?? "",
        frame: frame && { width: frame.width, height: frame.height, ratio: Number((frame.width / frame.height).toFixed(3)), fit: getComputedStyle(document.querySelector(".lp-scene-frame-img, .lp-scene-video") ?? card).objectFit },
        cardText: card?.innerText ?? "",
        videos,
      },
      brokenImages: Array.from(document.images).filter(image => image.complete && !image.naturalWidth).map(image => new URL(image.src).pathname),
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
        await page.locator(".match-demo h1").waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(outDir, surface + "-hero.png") });

        // Bring the interview scene into view so lazy media and the 40% visibility gate activate.
        await page.locator(".lp-scene").evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
        await page.waitForFunction(() => {
          const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
          return playing.length === 1 && playing[0].currentTime > 0.1;
        }, undefined, { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(500);
        const view = await inspect(page);
        output.push(view);
        if (!response?.ok()) note("error", "page-load", String(response?.status()));
        if (view.width !== viewport.width) note("error", "horizontal-overflow", surface);
        if (view.h1 !== "What does your resume prove?" || !view.headingFonts.every(font => font === view.headingFonts[0] && font.includes("Onest"))) {
          note("error", "heading-family-or-copy", surface + " " + JSON.stringify({ h1: view.h1, fonts: view.headingFonts }));
        }
        if (view.boxes.some(box => box.width === 0 || box.height === 0 || (box.opacity !== "1" && box.y < viewport.height))) note("error", "hidden-or-missing-content", surface);
        if (view.boxes.filter(box => box.selector === ".lp-stages li").length !== 4) note("error", "workflow-stage-count", surface);
        if (view.brokenImages.length) note("error", "broken-image", view.brokenImages.join(", "));

        const scene = view.scene;
        if (!scene) note("error", "scene-missing", surface);
        else {
          if (scene.id !== "priya" || scene.playing !== "true") note("error", "scene-autoplay", surface + " " + JSON.stringify({ id: scene.id, playing: scene.playing }));
          if (scene.thumbs !== 6 || scene.activeThumbs !== 1 || scene.activeThumb !== "Priya, Product designer") note("error", "scene-picker", surface + " " + JSON.stringify(scene));
          if (scene.playControls !== 0) note("error", "scene-play-control", surface + " " + scene.playControls);
          if (/AI-generated|Example session/i.test(scene.cardText)) note("error", "scene-disclosure-copy", surface);
          if (/%|score/i.test(scene.cardText)) note("error", "scene-copy-scores", surface);
          if (scene.videos.length !== 2) note("error", "scene-video-count", surface + " " + scene.videos.length);
          const playingVideos = scene.videos.filter(video => !video.paused);
          if (playingVideos.length !== 1 || !/priya-listen\.(mp4|webm)$/.test(playingVideos[0]?.src ?? "")) {
            note("error", "scene-video", surface + " " + JSON.stringify(scene.videos));
          }
          for (const video of scene.videos) {
            if (!video.muted || !video.attrMuted || !video.playsInline || !video.attrPlaysInline || video.preload !== "metadata" || video.fit !== "cover" || video.error) {
              note("error", "scene-video-attrs", surface + " " + JSON.stringify(video));
            }
          }
          if (!scene.frame || scene.frame.width === 0 || scene.frame.height === 0) note("error", "scene-frame", surface + " " + JSON.stringify(scene.frame));
          if (viewport.width === 390 && scene.frame && Math.abs(scene.frame.ratio - 0.75) > 0.02) note("error", "mobile-frame-ratio", surface + " " + JSON.stringify(scene.frame));
          if (viewport.width === 1440 && scene.frame && scene.frame.ratio < 0.4) note("error", "desktop-frame-ratio", surface + " " + JSON.stringify(scene.frame));
        }
        for (const sample of view.contrast) {
          if (sample.ratio === null && sample.status !== "not rendered at viewport") note("warn", "contrast-needs-pixels", sample.selector + " " + surface + " " + sample.status);
          if (sample.ratio != null && sample.ratio < sample.minimum) note("error", "contrast", JSON.stringify(sample));
        }
        await page.screenshot({ path: join(outDir, surface + "-practice-motion.png") });

        for (const [section, selector] of [["practice", "#practice"], ["system", "#system"], ["profile", ".home-profile"], ["final", ".lp-final"], ["footer", ".lp-footer"]]) {
          await page.locator(selector).evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
          await page.waitForTimeout(300);
          const stickyTop = await page.locator(".lp-header").evaluate(element => element.getBoundingClientRect().top);
          if (stickyTop < 0 || stickyTop > 24) note("error", "sticky-header", surface + " " + section + " top=" + stickyTop);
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
        note("info", "viewport", surface + " " + JSON.stringify({
          scene: scene && { id: scene.id, playing: scene.playing, videos: scene.videos.map(video => video.src), frame: scene.frame },
          measuredContrast: view.contrast.filter(item => item.ratio != null).length,
        }));
        await context.close();
      }
    }
  } finally {
    await browser.close();
    writeFileSync(join(outDir, "landing-signals.json"), JSON.stringify({ findings, output }, null, 2));
  }
  const errors = findings.filter(finding => finding.level === "error");
  const warns = findings.filter(finding => finding.level === "warn");
  console.log(`\n=== DIAGNOSE SUMMARY ===\nerrors=${errors.length} warns=${warns.length} out=${outDir}`);
  if (errors.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
