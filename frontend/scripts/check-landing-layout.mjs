#!/usr/bin/env node
/**
 * Career Copilot — Comprehensive Landing & Teams Layout, Density, Contrast & Theme Auditor
 * Usage:
 *   node scripts/check-landing-layout.mjs <baseUrl> [--widths=390,1440] [--routes=/,/teams] [--themes=light,dark] [--out=audit-output/shots]
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const baseUrl = (args.find(a => !a.startsWith("--")) || "http://127.0.0.1:4188").replace(/\/$/, "");
const flag = (name, fallback) => {
  const hit = args.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const widths = flag("widths", "320,360,390,768,1024,1366,1440,1920,2560")
  .split(",")
  .map(Number)
  .filter(Boolean);
const routes = flag("routes", "/,/teams").split(",").filter(Boolean);
const themes = flag("themes", "light,dark").split(",").filter(Boolean);
const outDir = flag("out", "");
const logFile = flag("log", "");

const HEIGHT_BY_WIDTH = {
  320: 568,
  360: 740,
  390: 844,
  768: 1024,
  1024: 768,
  1366: 768,
  1440: 900,
  1920: 1080,
  2560: 1440,
};

const findings = [];
const stats = [];

function recordFinding(ctx, code, detail, selector = "", shot = "") {
  findings.push({ ...ctx, code, detail, selector, shot });
}

function parseRgb(str) {
  if (!str) return null;
  const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function isNeonLimeRgb(rgb) {
  if (!rgb || rgb.a < 0.2) return false;
  return rgb.r >= 170 && rgb.r <= 220 && rgb.g >= 230 && rgb.b <= 75;
}

async function analyzeScreenshotPixels(page, screenshotBuffer) {
  // Decode PNG in browser canvas to measure pure #000000 share and neon-lime pixel share
  const b64 = screenshotBuffer.toString("base64");
  return page.evaluate(async dataB64 => {
    const img = new Image();
    img.src = `data:image/png;base64,${dataB64}`;
    await img.decode();
    const c = document.createElement("canvas");
    // Downsample slightly on huge 2560px screens for speed while remaining accurate
    const scale = img.width > 1600 ? 0.5 : 1;
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    const total = c.width * c.height;
    let pureBlack = 0;
    let neonFill = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r === 0 && g === 0 && b === 0) pureBlack++;
      // Neon lime #C6FF1A (198,255,26), neon green #19E67A/#19FF8C, neon violet #B07CFF/#B88CFF
      const isLime = r >= 170 && r <= 225 && g >= 225 && b <= 75;
      if (isLime) neonFill++;
    }
    return {
      blackShare: pureBlack / total,
      neonShare: neonFill / total,
    };
  }, b64);
}

async function runDomAudit(page, ctx) {
  return page.evaluate(({ route, theme, width }) => {
    const issues = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const isVisible = el => {
      if (!el || el.nodeType !== 1) return false;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const selectorOf = el => {
      if (!el) return "";
      const tag = el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : "";
      const cls = typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
        : "";
      return `${tag}${id}${cls}`;
    };

    // 1. Horizontal overflow
    const scrollW = document.documentElement.scrollWidth;
    if (scrollW > vw + 1) {
      issues.push({ code: "horizontal-overflow", detail: `scrollWidth=${scrollW} > innerWidth=${vw}`, selector: "html" });
    }

    // 2. Visible text < 14px, clipped text, neon-on-white, dark surface checks
    const allEls = Array.from(document.querySelectorAll("main *, footer *"));
    const textBoxes = [];

    for (const el of allEls) {
      if (!isVisible(el)) continue;
      const st = getComputedStyle(el);
      const rect = el.getBoundingClientRect();

      // Skip sr-only or hidden aria-hidden kinetic spans (check parent)
      if (rect.width <= 2 && rect.height <= 2) continue;
      if (el.closest("[aria-hidden='true']")) continue;

      const directText = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent.trim())
        .join(" ")
        .trim();

      if (directText.length > 0 && el.tagName !== "STYLE" && el.tagName !== "SCRIPT") {
        const fsPx = parseFloat(st.fontSize);
        if (fsPx < 13.8) {
          issues.push({
            code: "font-too-small",
            detail: `${fsPx.toFixed(1)}px < 14px ("${directText.slice(0, 32)}")`,
            selector: selectorOf(el),
          });
        }

        // Light mode: neon lime text forbidden on white
        if (theme === "light") {
          const m = st.color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (m && Number(m[1]) >= 170 && Number(m[1]) <= 225 && Number(m[2]) >= 225 && Number(m[3]) <= 75) {
            // Only allowed inside a dark stage band
            if (!el.closest("[data-surface='stage']")) {
              issues.push({
                code: "neon-text-on-light",
                detail: `color=${st.color} ("${directText.slice(0, 30)}")`,
                selector: selectorOf(el),
              });
            }
          }
        }

        // Clipped text by overflow:hidden ancestor (excluding intentional marquee/kinetic mask/clip)
        if (
          (st.overflowX === "hidden" || st.overflowY === "hidden") &&
          !el.closest("[data-allow-clip]") &&
          el.scrollWidth > el.clientWidth + 4 &&
          el.clientWidth > 10
        ) {
          issues.push({
            code: "text-clipped",
            detail: `scrollW=${el.scrollWidth} > clientW=${el.clientWidth} ("${directText.slice(0, 28)}")`,
            selector: selectorOf(el),
          });
        }

        if (rect.top < vh * 12 && rect.bottom > -vh) {
          textBoxes.push({ el, rect, text: directText });
        }
      }

      // Dark mode: no surface lighter than #0D0D0D except images, video, svg, neon fills, focus/chips
      if (theme === "dark" && !el.closest("svg") && el.tagName !== "IMG" && el.tagName !== "VIDEO") {
        const bg = st.backgroundColor;
        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (m) {
          const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
          const a = m[4] === undefined ? 1 : Number(m[4]);
          if (a > 0.15) {
            const isNeon =
              (r >= 170 && g >= 220 && b <= 80) || // lime
              (r <= 60 && g >= 210 && b >= 100) || // green
              (r >= 150 && g >= 110 && b >= 220) || // violet
              (r <= 90 && g >= 200 && b >= 230); // cyan
            if (!isNeon && (r > 13 || g > 13 || b > 13)) {
              // Allow tiny dots/progress bars/borders under 24x24
              if (rect.width > 36 && rect.height > 20) {
                issues.push({
                  code: "dark-surface-too-light",
                  detail: `bg=${bg} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
                  selector: selectorOf(el),
                });
              }
            }
          }
        }
      }
    }

    // 3. Text-vs-text overlap (> 2.5px intersection on actual line-fragment rects for non-ancestor pairs)
    const rectsFor = el => Array.from(el.getClientRects()).filter(r => r.width > 1 && r.height > 1);
    const boxRects = textBoxes.map(tb => ({ ...tb, rects: rectsFor(tb.el) }));
    for (let i = 0; i < boxRects.length; i++) {
      const a = boxRects[i];
      for (let j = i + 1; j < boxRects.length; j++) {
        const b = boxRects[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        let maxArea = 0;
        let bestOx = 0;
        let bestOy = 0;
        for (const ra of a.rects) {
          for (const rb of b.rects) {
            const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
            const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
            if (ox > 3 && oy > 3 && ox * oy > maxArea) {
              maxArea = ox * oy;
              bestOx = ox;
              bestOy = oy;
            }
          }
        }
        if (maxArea > 0) {
          issues.push({
            code: "text-overlap",
            detail: `overlap ${Math.round(bestOx)}x${Math.round(bestOy)}px: "${a.text.slice(0, 20)}" vs "${b.text.slice(0, 20)}"`,
            selector: `${selectorOf(a.el)} <> ${selectorOf(b.el)}`,
          });
        }
      }
    }

    // 4. Body, sections, footer background check
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const expectedBg = theme === "dark" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
    if (bodyBg !== expectedBg) {
      issues.push({ code: "theme-body-bg", detail: `body bg=${bodyBg}, expected ${expectedBg}`, selector: "body" });
    }
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    const wantMeta = theme === "dark" ? "#000000" : "#ffffff";
    if (!themeColorMeta || (themeColorMeta.getAttribute("content") || "").toLowerCase() !== wantMeta) {
      issues.push({
        code: "theme-color-meta",
        detail: `meta theme-color=${themeColorMeta?.getAttribute("content")}, expected ${wantMeta}`,
        selector: 'meta[name="theme-color"]',
      });
    }
    for (const sec of document.querySelectorAll("main > section, footer")) {
      if (!isVisible(sec)) continue;
      const bg = getComputedStyle(sec).backgroundColor;
      const isStage = sec.getAttribute("data-surface") === "stage";
      const want = theme === "dark" || isStage ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
      if (bg !== want) {
        issues.push({ code: "theme-section-bg", detail: `bg=${bg}, expected ${want}`, selector: selectorOf(sec) });
      }
    }

    // 5. Text density on "/" (paragraphs <= 25 words, sections <= 45 words except FAQ)
    const sectionWords = [];
    if (route === "/") {
      for (const p of document.querySelectorAll("main p")) {
        if (
          !isVisible(p) ||
          p.closest("[data-faq]") ||
          p.closest("[data-visual]") ||
          p.closest("[data-visual-sample]") ||
          p.closest(".id-root") ||
          p.closest(".lp-scene-card")
        ) continue;
        const words = (p.innerText || "").trim().split(/\s+/).filter(Boolean).length;
        if (words > 25) {
          issues.push({
            code: "paragraph-too-long",
            detail: `${words} words > 25 ("${p.innerText.trim().slice(0, 40)}...")`,
            selector: selectorOf(p),
          });
        }
      }
      for (const sec of document.querySelectorAll("main > section")) {
        if (!isVisible(sec)) continue;
        const isFaq = sec.hasAttribute("data-faq");
        // Count visible editorial copy words (excluding hidden responsive nodes and sample visual internals)
        const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
        const chunks = [];
        let node;
        while ((node = walker.nextNode())) {
          const parent = node.parentElement;
          if (!parent || !isVisible(parent)) continue;
          if (parent.closest("[data-visual-sample], [aria-hidden='true'], .id-root, .lp-scene-card")) continue;
          const t = (node.nodeValue || "").trim();
          if (t) chunks.push(t);
        }
        const words = chunks.join(" ").trim().split(/\s+/).filter(Boolean).length;
        sectionWords.push({ id: sec.id || sec.getAttribute("data-section") || selectorOf(sec), words, isFaq });
        if (!isFaq && words > 45) {
          issues.push({
            code: "section-too-wordy",
            detail: `${words} visible words > 45`,
            selector: selectorOf(sec),
          });
        }
      }
    }

    // 6. Empty vertical voids between consecutive visible sections (> 240px desktop, > 160px mobile)
    const maxVoid = width < 768 ? 160 : 240;
    const sections = Array.from(document.querySelectorAll("main > section")).filter(isVisible);
    for (let i = 0; i < sections.length - 1; i++) {
      const a = sections[i];
      const b = sections[i + 1];
      if (a.hasAttribute("data-space") || b.hasAttribute("data-space")) continue;
      const gap = b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
      if (gap > maxVoid) {
        issues.push({
          code: "empty-void",
          detail: `gap=${Math.round(gap)}px > ${maxVoid}px between ${selectorOf(a)} and ${selectorOf(b)}`,
          selector: selectorOf(b),
        });
      }
    }

    return { issues, sectionWords, docHeight: document.documentElement.scrollHeight };
  }, ctx);
}

async function main() {
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();

  for (const route of routes) {
    for (const theme of themes) {
      for (const width of widths) {
        const height = HEIGHT_BY_WIDTH[width] || 900;
        const ctx = { route, theme, width, height };
        const context = await browser.newContext({
          viewport: { width, height },
          colorScheme: theme,
        });
        const page = await context.newPage();
        await page.addInitScript(t => {
          window.localStorage.setItem("career-copilot-theme", t);
          document.documentElement.dataset.theme = t;
          document.documentElement.style.colorScheme = t;
        }, theme);

        await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
        await page.evaluate(async t => {
          document.documentElement.dataset.theme = t;
          document.documentElement.style.colorScheme = t;
          await document.fonts.ready;
        }, theme);
        await page.waitForTimeout(450);

        const domRes = await runDomAudit(page, ctx);
        for (const iss of domRes.issues) {
          recordFinding(ctx, iss.code, iss.detail, iss.selector);
        }

        // Scroll one viewport at a time for pixel theme/neon audit (top + mid + bottom)
        const maxScroll = Math.max(0, domRes.docHeight - height);
        const scrollStops = maxScroll === 0 ? [0] : [0, Math.round(maxScroll * 0.5), maxScroll];
        let minBlack = 1;
        let maxNeon = 0;

        for (let si = 0; si < scrollStops.length; si++) {
          await page.evaluate(y => window.scrollTo(0, y), scrollStops[si]);
          await page.waitForTimeout(220);
          const buf = await page.screenshot({ type: "png" });
          const px = await analyzeScreenshotPixels(page, buf);
          minBlack = Math.min(minBlack, px.blackShare);
          maxNeon = Math.max(maxNeon, px.neonShare);

          if (outDir && si === 0) {
            const safeRoute = route === "/" ? "home" : route.replace(/^\//, "").replace(/\W+/g, "-");
            const shotName = `${safeRoute}-${width}-${theme}.png`;
            fs.writeFileSync(path.join(outDir, shotName), buf);
          }
          if (px.neonShare > 0.125) {
            recordFinding(
              ctx,
              "neon-budget-exceeded",
              `neonShare=${(px.neonShare * 100).toFixed(1)}% > 12% at y=${scrollStops[si]}`,
              "viewport",
            );
          }
          if (theme === "dark" && px.blackShare < 0.60) {
            recordFinding(
              ctx,
              "dark-amoled-black-low",
              `pureBlack=${(px.blackShare * 100).toFixed(1)}% < 60% at y=${scrollStops[si]}`,
              "viewport",
            );
          }
        }

        stats.push({
          route,
          theme,
          width,
          minBlackPct: Number((minBlack * 100).toFixed(1)),
          maxNeonPct: Number((maxNeon * 100).toFixed(1)),
          sectionWords: domRes.sectionWords,
        });

        await context.close();
      }
    }
  }

  await browser.close();

  const lines = [];
  lines.push(`Layout Audit Summary — ${baseUrl}`);
  lines.push(`Checked: routes=${routes.join(",")} themes=${themes.join(",")} widths=${widths.join(",")}`);
  lines.push("");
  for (const s of stats) {
    const sw = s.sectionWords.length
      ? " | sections: " + s.sectionWords.map(x => `${x.id}=${x.words}w`).join(", ")
      : "";
    lines.push(
      `[STAT] ${s.route} ${s.theme} ${s.width}px | minBlack=${s.minBlackPct}% maxNeon=${s.maxNeonPct}%${sw}`,
    );
  }
  lines.push("");
  if (findings.length === 0) {
    lines.push("PASS: 0 findings across all routes, themes, and viewports.");
  } else {
    lines.push(`FAIL: ${findings.length} finding(s):`);
    for (const f of findings) {
      lines.push(`  - [${f.code}] ${f.route} ${f.theme} ${f.width}px (${f.selector}): ${f.detail}`);
    }
  }

  const output = lines.join("\n") + "\n";
  if (logFile) {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.writeFileSync(logFile, output);
  }
  process.stdout.write(output);
  process.exit(findings.length === 0 ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(2);
});
