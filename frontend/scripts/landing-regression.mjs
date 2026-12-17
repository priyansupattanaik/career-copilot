import assert from "node:assert/strict";

const menuNames = ["Close menu", "Practice", "How it works", "Product", "Community", "Team", "Theme:", "Sign in", "Get started"];
const destinations = [
  ["Practice", "#practice"],
  ["How it works", "#system"],
  ["Community", "/community"],
  ["Team", "/teams"],
  ["Sign in", "/sign-in"],
  ["Get started", "/sign-up"],
];
const productLinks = [
  ["Resume check", "/resume-analysis?tab=upload"],
  ["Practice interview", "/mock-interview/preparation"],
  ["Study plan", "/learning"],
  ["Jobs", "/jobs"],
];

function state(page) {
  return page.evaluate(() => ({
    video: document.querySelector(".lp-demo video").currentTime,
    paused: document.querySelector(".lp-demo video").paused,
    clock: document.querySelector("[data-demo-clock]").textContent,
    question: document.querySelector("[data-demo-question]").textContent,
    response: document.querySelector("[data-demo-response]").textContent,
  }));
}

async function tapControl(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const point = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    return { x, y, owns: element.contains(document.elementFromPoint(x, y)) };
  });
  assert.ok(point.owns, `Touch hit misses ${await locator.textContent()}`);
  await page.touchscreen.tap(point.x, point.y);
}

async function verifyTouch(browser, url, colorScheme, width, height) {
  const context = await browser.newContext({ colorScheme, viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: "reduce" });
  const page = await context.newPage();
  const opener = page.getByRole("button", { name: "Open navigation" });
  const dialog = page.getByRole("dialog", { name: "Mobile navigation" });
  const disclosure = dialog.getByRole("button", { name: "Product", exact: true });
  const practice = dialog.getByRole("link", { name: "Practice", exact: true });
  async function openMenu() {
    await tapControl(page, opener);
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-modal"), "true");
    assert.equal(await page.evaluate(() => document.body.style.overflow), "hidden");
  }
  async function goHome() {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await opener.waitFor();
  }
  async function verifyDestination(route) {
    if (route.startsWith("#")) {
      await page.waitForFunction(hash => location.hash === hash, route);
      await dialog.waitFor({ state: "detached" });
      await page.waitForFunction(hash => document.querySelector(hash).getBoundingClientRect().top >= document.querySelector(".lp-header").getBoundingClientRect().bottom, route);
    } else {
      await page.waitForFunction(target => location.pathname === target || new URLSearchParams(location.search).get("next") === target, route);
    }
  }
  try {
    await goHome();
    await openMenu();
    const names = await dialog.locator("a, button").evaluateAll(controls => controls.map(e => e.getAttribute("aria-label") || e.textContent.trim()));
    assert.equal(names.length, menuNames.length);
    for (const name of menuNames) assert.ok(names.some(text => text.startsWith(name)), name);

    await tapControl(page, dialog.getByRole("button", { name: "Close menu" }));
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Open navigation");
    await openMenu();
    await page.evaluate(() => {
      window.landingClickThrough = false;
      document.querySelector("main").addEventListener("click", () => { window.landingClickThrough = true; }, { once: true });
    });
    assert.equal(await page.evaluate(() => document.elementFromPoint(12, 12).className), "lp-sheet-backdrop");
    await page.touchscreen.tap(12, 12);
    await dialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => window.landingClickThrough), false);

    for (const [name, route] of destinations) {
      await goHome();
      await openMenu();
      await tapControl(page, name === "Practice" ? practice : dialog.getByRole("link", { name, exact: true }));
      await verifyDestination(route);
    }
    for (const [name, route] of productLinks) {
      await goHome();
      await openMenu();
      await tapControl(page, disclosure);
      assert.equal(await disclosure.getAttribute("aria-expanded"), "true");
      await tapControl(page, dialog.getByRole("link", { name, exact: true }));
      await verifyDestination(route);
    }

    await goHome();
    await openMenu();
    const nextTheme = colorScheme === "light" ? "dark" : "light";
    await tapControl(page, dialog.getByRole("button", { name: /^Theme:/ }));
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, nextTheme);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, nextTheme);
    return "9 sheet controls, 4 submenu links, backdrop, return focus and theme persistence";
  } finally {
    await context.close();
  }
}

async function verifyDesktop(browser, url, colorScheme) {
  const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const platform = page.getByRole("button", { name: "Platform", exact: true });
    await platform.hover();
    assert.equal(await platform.getAttribute("aria-expanded"), "false");
    await platform.click();
    assert.equal(await platform.getAttribute("aria-expanded"), "true");
    await page.mouse.move(20, 380);
    assert.equal(await platform.getAttribute("aria-expanded"), "true");
    await platform.click();
    assert.equal(await platform.getAttribute("aria-expanded"), "false");
    await platform.press("Enter");
    assert.equal(await platform.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await platform.getAttribute("aria-expanded"), "false");
    assert.equal(await platform.evaluate(el => el === document.activeElement), true);
    await platform.press("Space");
    assert.equal(await platform.getAttribute("aria-expanded"), "true");
    await page.mouse.click(20, 380);
    assert.equal(await platform.getAttribute("aria-expanded"), "false");
    await platform.click();
    await page.getByRole("link", { name: "Compare resume" }).click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get("next") === "/resume-analysis?tab=upload");

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator("#home-hero-title").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await page.evaluate(() => {
      const h1 = document.querySelector("#home-hero-title");
      const fonts = [h1, ...h1.querySelectorAll("span")].map(e => getComputedStyle(e).fontFamily);
      const buttons = [...document.querySelectorAll(".lp-primary")].filter(e => e.getClientRects().length).map(e => {
        const style = getComputedStyle(e);
        return [style.backgroundColor, style.color, style.borderRadius, style.fontFamily, style.fontWeight].join("|");
      });
      return { fonts, buttonCount: buttons.length, buttonVariants: new Set(buttons).size };
    });
    assert.ok(geometry.fonts.every(f => f.includes("Archivo") && f === geometry.fonts[0]));
    assert.equal(geometry.buttonCount, 3);
    assert.equal(geometry.buttonVariants, 1);
    await page.getByRole("link", { name: "See an example" }).click();
    await page.waitForFunction(() => location.hash === "#practice");
    await page.getByRole("link", { name: "Sign in to start a practice interview" }).click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get("next") === "/mock-interview/preparation");
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Sign in to upload a resume" }).click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get("next") === "/resume-analysis?tab=upload");
    return "Hover, click, keyboard, outside click and protected routes with query; CTA styling and heading family match";
  } finally {
    await context.close();
  }
}

async function revealDemo(page) {
  await page.locator(".lp-demo").evaluate((element) => element.scrollIntoView({ block: "center", inline: "nearest" }));
  await page.waitForFunction(() => {
    const demo = document.querySelector(".lp-demo");
    if (!demo) return false;
    const rect = demo.getBoundingClientRect();
    const visible = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
    return rect.height > 0 && visible / rect.height >= 0.2;
  });
}

async function verifyMotion(browser, url, input) {
  const touch = input === "touch";
  const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: touch, isMobile: touch });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    const button = page.locator(".lp-demo-toggle");
    const activate = () => touch ? tapControl(page, button) : input === "keyboard" ? button.press("Space") : button.click();
    const rect = await button.boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44);
    await page.waitForFunction(() => {
      const video = document.querySelector(".lp-demo video");
      const text = document.querySelector("[data-demo-response]").textContent;
      return !video.paused && video.currentTime > 0 && /^I broke/.test(text) && text.length < 55;
    }, undefined, { timeout: 15000 });
    await activate();
    await page.waitForFunction(() => document.querySelector(".lp-demo video").paused);
    const before = await state(page);
    await page.waitForTimeout(3100);
    const after = await state(page);
    assert.ok(Math.abs(after.video - before.video) <= 0.05);
    assert.equal(after.clock, before.clock);
    assert.equal(after.question, before.question);
    assert.equal(after.response, before.response);
    await activate();
    await page.waitForFunction(previous => {
      const video = document.querySelector(".lp-demo video");
      const response = document.querySelector("[data-demo-response]").textContent;
      return !video.paused && Math.abs(video.currentTime - previous.video) > 0.10 && response.length > previous.response.length;
    }, before);
    return JSON.stringify({ before, after });
  } finally {
    await context.close();
  }
}

async function verifyReduced(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.getByRole("button", { name: "Play demo" }).waitFor();
    const initial = await state(page);
    await page.waitForTimeout(1100);
    assert.deepEqual(await state(page), initial);
    assert.equal(initial.paused, true);
    assert.match(initial.response, /daily milestones/);
    await page.getByRole("button", { name: "Play demo" }).click();
    await page.waitForFunction(() => document.querySelector(".lp-demo video").currentTime > 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(120);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => document.querySelector(".lp-demo video").paused);
    assert.equal(await page.locator(".lp-demo-toggle").getAttribute("aria-label"), "Play demo");
    await page.getByRole("button", { name: "Play demo" }).click();
    await page.waitForFunction(() => !document.querySelector(".lp-demo video").paused);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.waitForFunction(() => document.querySelector(".lp-demo video").paused);
    await revealDemo(page);
    await page.waitForFunction(() => !document.querySelector(".lp-demo video").paused);
    await page.getByRole("button", { name: "Pause demo" }).click();
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    assert.equal((await state(page)).paused, true);
    return "Stable question, response and timer on first navigation; explicit play, dynamic preference, viewport exit and user pause verified";
  } finally {
    await context.close();
  }
}

export async function runLandingRegressions(browser, url, pass, fail) {
  async function run(name, test) {
    try { pass(name, await test()); }
    catch (error) { fail(name, error instanceof Error ? error.message : String(error)); }
  }
  for (const theme of ["light", "dark"]) {
    await run(`desktop-disclosure-and-destinations-${theme}`, () => verifyDesktop(browser, url, theme));
    for (const [width, height] of [[320, 568], [390, 844], [430, 932]]) {
      await run(`touch-menu-${theme}-${width}`, () => verifyTouch(browser, url, theme, width, height));
    }
  }
  for (const input of ["mouse", "keyboard", "touch"]) {
    await run(`motion-pause-and-resume-${input}`, () => verifyMotion(browser, url, input));
  }
  await run("motion-reduced-and-offscreen", () => verifyReduced(browser, url));
}
