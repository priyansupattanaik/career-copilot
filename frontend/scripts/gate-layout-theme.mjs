#!/usr/bin/env node
/**
 * Gate 1 (Layout & Positioned Overlaps) + Gate 2 (NEON / AMOLED Theme Audit)
 * Checks public routes (/, /teams, /sign-in) and signed-in app routes in demo mode.
 * Usage:
 *   node scripts/gate-layout-theme.mjs <baseUrl> [--widths=390,1440] [--routes=/,/teams,/dashboard] [--themes=light,dark] [--out=...] [--log=...]
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const baseUrl = (args.find(a => !a.startsWith("--")) || "http://127.0.0.1:4190").replace(/\/$/, "");
const flag = (name, fallback) => {
  const hit = args.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const widths = flag("widths", "320,360,390,768,1024,1366,1440,1920,2560").split(",").map(Number).filter(Boolean);
const routes = flag("routes", "/,/teams,/dashboard,/onboarding,/resume-analysis,/mock-interview,/jobs,/learning,/community,/settings/profile,/sign-in")
  .split(",")
  .filter(Boolean);
const themes = flag("themes", "light,dark").split(",").filter(Boolean);
const outDir = flag("out", "");
const logFile = flag("log", "");

const HEIGHT_BY_WIDTH = {
  320: 568, 360: 740, 390: 844, 768: 1024, 1024: 768, 1366: 768, 1440: 900, 1920: 1080, 2560: 1440,
};

const findings = [];
const stats = [];

function record(ctx, code, detail, selector = "") {
  findings.push({ ...ctx, code, detail, selector });
}

async function analyzePixels(page, pngBuffer) {
  const b64 = pngBuffer.toString("base64");
  return page.evaluate(async dataUrl => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const total = c.width * c.height;
    let pureBlack = 0;
    let neon = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], gr = data[i + 1], b = data[i + 2];
      if (r === 0 && gr === 0 && b === 0) pureBlack++;
      const isLime = r >= 165 && gr >= 220 && b <= 85;
      const isGreen = r <= 65 && gr >= 210 && b >= 100 && b <= 170;
      const isViolet = r >= 155 && r <= 205 && gr >= 110 && gr <= 165 && b >= 220;
      const isCyan = r <= 95 && gr >= 200 && b >= 230;
      if (isLime || isGreen || isViolet || isCyan) neon++;
    }
    return { blackShare: pureBlack / total, neonShare: neon / total };
  }, `data:image/png;base64,${b64}`);
}

async function auditDom(page, ctx) {
  return page.evaluate(({ route, theme, width }) => {
    const issues = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isTouch = width <= 768;

    const selOf = el => {
      if (!el) return "";
      const tag = el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : "";
      const cls = typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
        : "";
      return `${tag}${id}${cls}`;
    };

    const isVis = el => {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    // 1. Horizontal overflow
    if (document.documentElement.scrollWidth > vw + 1) {
      issues.push({
        code: "horizontal-overflow",
        detail: `scrollWidth=${document.documentElement.scrollWidth} > vw=${vw}`,
        selector: "html",
      });
    }

    // 2. Floating header edge margin >= 12px on marketing pages
    const headerBar = document.querySelector(".landing-page .lh-bar");
    if (headerBar && isVis(headerBar)) {
      const hr = headerBar.getBoundingClientRect();
      if (hr.left < 12 || vw - hr.right < 12) {
        issues.push({
          code: "header-edge-touch",
          detail: `left=${Math.round(hr.left)}px rightGap=${Math.round(vw - hr.right)}px (< 12px)`,
          selector: selOf(headerBar),
        });
      }
      if (theme === "dark") {
        const bg = getComputedStyle(headerBar).backgroundColor;
        if (bg !== "rgb(0, 0, 0)" && bg !== "rgba(0, 0, 0, 0)" && bg !== "rgb(5, 5, 5)") {
          issues.push({ code: "header-dark-not-black", detail: `bg=${bg}`, selector: selOf(headerBar) });
        }
      }
    }

    // 3. Scan elements: font >= 14px, touch >= 44px (on landing/public), neon-on-white, dark surface check
    const textBoxes = [];
    const positionedOverlays = [];
    const all = Array.from(document.querySelectorAll("body *"));

    for (const el of all) {
      if (!isVis(el)) continue;
      if (el.closest(".sr-only, [aria-hidden='true']")) continue;
      const st = getComputedStyle(el);
      const rect = el.getBoundingClientRect();

      // Track positioned/clip-path decorative overlays that might cover content
      const pos = st.position;
      const hasClip = st.clipPath && st.clipPath !== "none";
      if ((pos === "absolute" || pos === "fixed") && hasClip && st.pointerEvents === "none" && rect.width > 40 && rect.height > 40) {
        positionedOverlays.push({ el, rect });
      }

      // Direct text node check
      let directText = "";
      for (const n of el.childNodes) {
        if (n.nodeType === 3) directText += n.nodeValue || "";
      }
      directText = directText.trim();

      if (directText.length > 0 && !el.closest("svg")) {
        const fsPx = parseFloat(st.fontSize);
        if (fsPx < 13.5 && (route === "/" || route === "/teams")) {
          issues.push({
            code: "font-too-small",
            detail: `${fsPx.toFixed(1)}px < 14px ("${directText.slice(0, 24)}")`,
            selector: selOf(el),
          });
        }
        // Light mode: neon lime never as text on white
        if (theme === "light") {
          const m = st.color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
          if (m && Number(m[1]) >= 165 && Number(m[2]) >= 220 && Number(m[3]) <= 85) {
            issues.push({ code: "neon-text-on-light", detail: `color=${st.color}`, selector: selOf(el) });
          }
        }
        if (rect.top < vh * 12 && rect.bottom > -vh) {
          textBoxes.push({ el, rect, text: directText, rects: Array.from(el.getClientRects()).filter(r => r.width > 1 && r.height > 1) });
        }
      }

      // Touch target >= 44px on landing & teams
      if (isTouch && (route === "/" || route === "/teams") && (el.tagName === "A" || el.tagName === "BUTTON")) {
        if (!el.closest("[data-visual-sample]") && !el.classList.contains("skip-link") && (rect.width < 40 || rect.height < 40)) {
          issues.push({
            code: "touch-target-small",
            detail: `${Math.round(rect.width)}x${Math.round(rect.height)}px < 44px`,
            selector: selOf(el),
          });
        }
      }

      // Dark mode surface check (no grey/navy surfaces > #0D0D0D except media/neon/avatar)
      if (theme === "dark" && !el.closest("svg") && el.tagName !== "IMG" && el.tagName !== "VIDEO" && !el.closest("[data-allow-color]")) {
        const m = st.backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (m) {
          const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
          const a = m[4] === undefined ? 1 : Number(m[4]);
          if (a > 0.25 && rect.width > 48 && rect.height > 28) {
            const isNeon = (r >= 165 && g >= 220 && b <= 85) || (r <= 65 && g >= 210 && b >= 100) || (r >= 150 && g >= 110 && b >= 220) || (r <= 95 && g >= 200 && b >= 230);
            if (!isNeon && (r > 18 || g > 18 || b > 18)) {
              issues.push({
                code: "dark-surface-too-light",
                detail: `bg=${st.backgroundColor} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
                selector: selOf(el),
              });
            }
          }
        }
      }
    }

    // 4. Text-vs-text overlap using actual line-fragment rects
    for (let i = 0; i < textBoxes.length; i++) {
      const a = textBoxes[i];
      for (let j = i + 1; j < textBoxes.length; j++) {
        const b = textBoxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        let overlap = false;
        let oxMax = 0, oyMax = 0;
        for (const ra of a.rects) {
          for (const rb of b.rects) {
            const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
            const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
            if (ox > 3.5 && oy > 3.5) {
              overlap = true;
              oxMax = Math.max(oxMax, ox);
              oyMax = Math.max(oyMax, oy);
            }
          }
        }
        if (overlap) {
          issues.push({
            code: "text-overlap",
            detail: `overlap ${Math.round(oxMax)}x${Math.round(oyMax)}px: "${a.text.slice(0, 18)}" vs "${b.text.slice(0, 18)}"`,
            selector: `${selOf(a.el)} <> ${selOf(b.el)}`,
          });
        }
      }
    }

    // 5. Positioned/clip-path decorative overlays intersecting text
    for (const ov of positionedOverlays) {
      for (const tb of textBoxes) {
        if (ov.el.contains(tb.el) || tb.el.contains(ov.el)) continue;
        const ox = Math.min(ov.rect.right, tb.rect.right) - Math.max(ov.rect.left, tb.rect.left);
        const oy = Math.min(ov.rect.bottom, tb.rect.bottom) - Math.max(ov.rect.top, tb.rect.top);
        if (ox > 4 && oy > 4) {
          issues.push({
            code: "overlay-covers-text",
            detail: `overlay ${selOf(ov.el)} covers "${tb.text.slice(0, 20)}" (${Math.round(ox)}x${Math.round(oy)}px)`,
            selector: selOf(ov.el),
          });
        }
      }
    }

    // 6. Body background + theme-color meta
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const expectedBg = theme === "dark" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
    if (bodyBg !== expectedBg) {
      issues.push({ code: "theme-body-bg", detail: `body=${bodyBg}, want=${expectedBg}`, selector: "body" });
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    const wantMeta = theme === "dark" ? "#000000" : "#ffffff";
    if (!meta || (meta.getAttribute("content") || "").toLowerCase() !== wantMeta) {
      issues.push({ code: "theme-color-meta", detail: `meta=${meta?.getAttribute("content")}, want=${wantMeta}`, selector: 'meta[name="theme-color"]' });
    }

    // 7. Landing density & vertical voids
    const sectionWords = [];
    if (route === "/") {
      for (const sec of document.querySelectorAll("main > section")) {
        if (!isVis(sec)) continue;
        const isFaq = sec.hasAttribute("data-faq");
        const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
        const chunks = [];
        let node;
        while ((node = walker.nextNode())) {
          const p = node.parentElement;
          if (!p || !isVis(p)) continue;
          if (p.closest("[data-visual-sample], [aria-hidden='true'], .id-root, .lp-scene-card, [data-try-flow]")) continue;
          const t = (node.nodeValue || "").trim();
          if (t) chunks.push(t);
        }
        const words = chunks.join(" ").trim().split(/\s+/).filter(Boolean).length;
        sectionWords.push({ id: sec.id || sec.getAttribute("data-section") || selOf(sec), words });
        if (!isFaq && words > 45) {
          issues.push({ code: "section-too-wordy", detail: `${words}w > 45w`, selector: selOf(sec) });
        }
      }
      const maxVoid = width < 768 ? 160 : 240;
      const secs = Array.from(document.querySelectorAll("main > section")).filter(isVis);
      for (let i = 0; i < secs.length - 1; i++) {
        if (secs[i].hasAttribute("data-space") || secs[i + 1].hasAttribute("data-space")) continue;
        const gap = secs[i + 1].getBoundingClientRect().top - secs[i].getBoundingClientRect().bottom;
        if (gap > maxVoid) {
          issues.push({ code: "empty-void", detail: `gap=${Math.round(gap)}px > ${maxVoid}px`, selector: selOf(secs[i + 1]) });
        }
      }
    }

    return { issues, sectionWords, docHeight: document.documentElement.scrollHeight };
  }, ctx);
}

async function main() {
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const parsedUrl = new URL(baseUrl);

  for (const route of routes) {
    const needsDemo = !["/", "/teams", "/sign-in", "/sign-up", "/forgot-password"].includes(route);
    for (const theme of themes) {
      for (const width of widths) {
        const height = HEIGHT_BY_WIDTH[width] || 900;
        const ctx = { route, theme, width, height };
        const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
        if (needsDemo) {
          await context.addCookies([{ name: "career_copilot_demo", value: "1", domain: parsedUrl.hostname, path: "/" }]);
        }
        const page = await context.newPage();
        await page.addInitScript(t => {
          window.localStorage.setItem("career-copilot-theme", t);
          document.documentElement.dataset.theme = t;
          document.documentElement.style.colorScheme = t;
        }, theme);

        await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle", timeout: 30000 }).catch(() => {});
        await page.evaluate(async t => {
          document.documentElement.dataset.theme = t;
          document.documentElement.style.colorScheme = t;
          await document.fonts.ready;
        }, theme);
        await page.waitForTimeout(420);

        const domRes = await auditDom(page, ctx);
        for (const iss of domRes.issues) record(ctx, iss.code, iss.detail, iss.selector);

        const maxScroll = Math.max(0, domRes.docHeight - height);
        const stops = maxScroll === 0 ? [0] : [0, Math.round(maxScroll * 0.5), maxScroll];
        let minBlack = 1, maxNeon = 0;

        for (let i = 0; i < stops.length; i++) {
          await page.evaluate(y => window.scrollTo(0, y), stops[i]);
          await page.waitForTimeout(180);
          const buf = await page.screenshot({ type: "png" });
          const px = await analyzePixels(page, buf);
          minBlack = Math.min(minBlack, px.blackShare);
          maxNeon = Math.max(maxNeon, px.neonShare);
          if (outDir && i === 0) {
            const safe = route === "/" ? "home" : route.replace(/^\//, "").replace(/\W+/g, "-");
            fs.writeFileSync(path.join(outDir, `${safe}-${width}-${theme}.png`), buf);
          }
          if (px.neonShare > 0.125) {
            record(ctx, "neon-budget-exceeded", `neon=${(px.neonShare * 100).toFixed(1)}% > 12% at y=${stops[i]}`, "viewport");
          }
          if (theme === "dark" && px.blackShare < 0.60) {
            record(ctx, "dark-amoled-black-low", `pureBlack=${(px.blackShare * 100).toFixed(1)}% < 60% at y=${stops[i]}`, "viewport");
          }
        }

        stats.push({ route, theme, width, minBlackPct: Number((minBlack * 100).toFixed(1)), maxNeonPct: Number((maxNeon * 100).toFixed(1)), sectionWords: domRes.sectionWords });
        await context.close();
      }
    }
  }

  await browser.close();

  const lines = [
    `Gate 1 & 2 Audit — ${baseUrl}`,
    `Routes: ${routes.join(", ")} | Themes: ${themes.join(", ")} | Widths: ${widths.join(", ")}`,
    "",
  ];
  for (const s of stats) {
    const sw = s.sectionWords.length ? " | " + s.sectionWords.map(x => `${x.id}=${x.words}w`).join(", ") : "";
    lines.push(`[STAT] ${s.route} ${s.theme} ${s.width}px | minBlack=${s.minBlackPct}% maxNeon=${s.maxNeonPct}%${sw}`);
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

  const out = lines.join("\n") + "\n";
  if (logFile) {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.writeFileSync(logFile, out);
  }
  console.log(out);
  process.exit(findings.length === 0 ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(2);
});
