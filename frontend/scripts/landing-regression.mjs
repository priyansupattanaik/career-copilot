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
    // The full-screen sheet adds a "Career Copilot home" brand link; every original control must still be present.
    assert.equal(names.length, menuNames.length + 1);
    assert.ok(names.includes("Career Copilot home"));
    for (const name of menuNames) assert.ok(names.some(text => text.startsWith(name)), name);

    await tapControl(page, dialog.getByRole("button", { name: "Close menu" }));
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Open navigation");
    await openMenu();
    await page.evaluate(() => {
      window.landingClickThrough = false;
      document.querySelector("main").addEventListener("click", () => { window.landingClickThrough = true; }, { once: true });
    });
    // Full-screen sheet: the top-left corner is the sheet surface, not a backdrop.
    assert.equal(await page.evaluate(() => Boolean(document.elementFromPoint(12, 12).closest(".lh-sheet"))), true);
    await tapControl(page, dialog.getByRole("button", { name: "Close menu" }));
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
      const buttons = [...document.querySelectorAll(".lp-primary")].filter(e => e.getClientRects().length && !e.classList.contains("lh-cta")).map(e => {
        const style = getComputedStyle(e);
        return [style.backgroundColor, style.color, style.borderRadius, style.fontFamily, style.fontWeight].join("|");
      });
      const headerCta = document.querySelector(".lh-actions .lh-cta");
      const ctaBlob = document.querySelector(".lh-b-cta");
      return {
        fonts,
        buttonCount: buttons.length,
        buttonVariants: new Set(buttons).size,
        headerCtaBackground: headerCta ? getComputedStyle(headerCta).backgroundColor : "",
        ctaBlobBackground: ctaBlob ? getComputedStyle(ctaBlob).backgroundColor : "",
      };
    });
    assert.ok(geometry.fonts.every(f => f.includes("Onest") && f === geometry.fonts[0]));
    assert.equal(geometry.buttonCount, 2);
    assert.equal(geometry.buttonVariants, 1);
    assert.equal(geometry.headerCtaBackground, "rgba(0, 0, 0, 0)");
    assert.equal(geometry.ctaBlobBackground, "rgb(201, 245, 59)");
    await page.getByRole("link", { name: "Practice", exact: true }).click();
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

function state(page) {
  return page.evaluate(() => {
    const card = document.querySelector(".lp-scene-card");
    const root = document.querySelector(".lp-scene");
    const conversation = document.querySelector(".lp-scene-conversation");
    const question = document.querySelector("[data-scene-question]");
    const answer = document.querySelector("[data-scene-answer]");
    const placeholder = document.querySelector(".lp-scene-placeholder");
    const videos = [...document.querySelectorAll(".lp-scene video")];
    const activeThumb = document.querySelector('.lp-scene-thumb[data-active="true"]');
    const rect = card?.getBoundingClientRect();
    const visible = rect ? Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0)) : 0;
    return {
      sceneId: root?.getAttribute("data-scene-id") ?? null,
      playingAttr: root?.getAttribute("data-playing") ?? null,
      clock: document.querySelector(".lp-scene-clock")?.textContent ?? "",
      phase: conversation?.getAttribute("data-phase") ?? null,
      marks: conversation?.getAttribute("data-marks") ?? null,
      staticMode: conversation?.getAttribute("data-static") ?? null,
      questionVisible: question ? question.querySelectorAll('.lp-scene-word[data-visible="true"]').length : 0,
      questionTotal: question ? question.querySelectorAll(".lp-scene-word").length : 0,
      questionText: (question?.textContent ?? "").replace(/\s+/g, " ").trim(),
      answerVisible: answer ? answer.querySelectorAll('.lp-scene-word[data-visible="true"]').length : 0,
      answerTotal: answer ? answer.querySelectorAll(".lp-scene-word").length : 0,
      answerText: (answer?.textContent ?? "").replace(/\s+/g, " ").trim(),
      currentWords: answer ? answer.querySelectorAll('.lp-scene-word[data-current="true"]').length : 0,
      answerStarted: document.querySelector(".lp-scene-answer-turn")?.getAttribute("data-visible") ?? null,
      marksVisible: document.querySelector(".lp-scene-evidence")?.getAttribute("data-visible") ?? null,
      noteVisible: document.querySelector(".lp-scene-gap-note")?.getAttribute("data-visible") ?? null,
      placeholder: placeholder ? placeholder.textContent.trim() : null,
      placeholderOpacity: placeholder ? getComputedStyle(placeholder).opacity : null,
      recActive: document.querySelector(".lp-scene-rec")?.getAttribute("data-active") ?? null,
      playControls: document.querySelectorAll(".lp-scene-play, .lp-scene-disclosure").length,
      activeThumb: activeThumb?.getAttribute("aria-label") ?? null,
      activeThumbId: activeThumb?.getAttribute("data-candidate") ?? null,
      ringOffset: document.querySelector(".lp-scene-thumb-progress")?.getAttribute("stroke-dashoffset") ?? null,
      playingCount: videos.filter(video => !video.paused).length,
      videoCount: videos.length,
      videos: videos.map(video => ({
        src: video.currentSrc.split("/").pop() || (video.querySelector("source")?.getAttribute("src") ?? "").split("/").pop(),
        paused: video.paused,
        ended: video.ended,
        time: Number(video.currentTime.toFixed(2)),
        muted: video.muted,
        defaultMuted: video.defaultMuted,
        playsInline: video.playsInline,
        attrMuted: video.hasAttribute("muted"),
        attrPlaysInline: video.hasAttribute("playsinline"),
        preload: video.preload,
        error: video.error?.code ?? null,
      })),
      fallbackStills: document.querySelectorAll(".lp-scene img.lp-scene-frame-img").length,
      layers: [...document.querySelectorAll(".lp-scene-layer")].map(layer => ({
        visible: layer.getAttribute("data-visible"),
        still: layer.getAttribute("data-still"),
        transition: getComputedStyle(layer).transitionDuration,
        hasVideo: Boolean(layer.querySelector("video")),
        hasImg: Boolean(layer.querySelector("img")),
      })),
      cardHeight: rect ? Number(rect.height.toFixed(2)) : null,
      visibleRatio: rect && rect.height ? Number((visible / rect.height).toFixed(2)) : 0,
      cardText: card?.innerText ?? "",
    };
  });
}

async function revealDemo(page) {
  await page.evaluate(() => {
    const root = document.querySelector(".lp-scene");
    root.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  });
  await page.waitForFunction(() => {
    const card = document.querySelector(".lp-scene-card");
    if (!card) return false;
    const rect = card.getBoundingClientRect();
    const visible = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
    return rect.height > 0 && visible / rect.height >= 0.4;
  });
}

async function positionDemo(page, visibleFraction) {
  let ratio = 0;
  for (let attempt = 0; attempt < 25; attempt++) {
    ratio = await page.evaluate(fraction => {
      const card = document.querySelector(".lp-scene-card");
      const rect = card.getBoundingClientRect();
      const visible = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
      const current = rect.height ? visible / rect.height : 0;
      if (Math.abs(current - fraction) > 0.02) {
        window.scrollTo({ top: Math.max(0, rect.top + scrollY + rect.height * fraction - innerHeight), behavior: "instant" });
      }
      return current;
    }, visibleFraction);
    if (Math.abs(ratio - visibleFraction) <= 0.02) return;
    await page.waitForTimeout(120);
  }
  throw new Error(`could not position demo at ${visibleFraction} (ratio=${ratio.toFixed(3)})`);
}

async function verifyMotion(browser, url, input) {
  const touch = input === "touch";
  const context = await browser.newContext({
    viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    const clipRequests = [];
    page.on("request", request => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith("/landing/interview/")) clipRequests.push(pathname.split("/").pop());
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator(".lp-scene-card").waitFor();

    const initial = await state(page);
    assert.equal(initial.sceneId, "priya");
    assert.equal(initial.clock, "00:15");
    assert.equal(initial.videoCount, 0);
    assert.equal(initial.playingCount, 0);
    assert.equal(initial.playControls, 0);
    assert.ok(!/AI-generated|Example session/i.test(initial.cardText));
    assert.deepEqual(clipRequests.filter(name => /\.(mp4|webm)$/.test(name)), []);
    assert.ok(!/%|score/i.test(initial.cardText), "no scores or percentages in the scene");

    // Preload starts when the card first touches the viewport, but autoplay waits for >=40% coverage.
    await positionDemo(page, 0.15);
    await page.waitForFunction(() => document.querySelectorAll(".lp-scene video").length === 2, undefined, { timeout: 5000 });
    await page.waitForTimeout(700);
    const partial = await state(page);
    assert.ok(partial.visibleRatio >= 0.08 && partial.visibleRatio < 0.4, `visibleRatio=${partial.visibleRatio}`);
    assert.equal(partial.playingCount, 0);
    assert.equal(partial.playingAttr, "false");
    assert.equal(partial.clock, "00:15");
    assert.equal(partial.questionVisible, 0);
    assert.equal(partial.phase, "listen");
    assert.equal(partial.playControls, 0);
    assert.equal(partial.videoCount, 2);
    for (const video of partial.videos) {
      assert.equal(video.muted, true);
      assert.equal(video.defaultMuted, true);
      assert.equal(video.attrMuted, true);
      assert.equal(video.playsInline, true);
      assert.equal(video.attrPlaysInline, true);
      assert.equal(video.preload, "metadata");
      assert.equal(video.paused, true);
    }
    assert.equal(await page.locator('link[rel="prefetch"]').getAttribute("href"), "/landing/interview/arjun-listen.mp4");
    const layerTransition = await page.locator(".lp-scene-layer").first().evaluate(element => getComputedStyle(element).transitionDuration);
    assert.ok(layerTransition.split(",").some(value => value.trim() === "0.25s"), `layer transition ${layerTransition}`);

    await revealDemo(page);
    await page.waitForFunction(() => {
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return playing.length === 1 && /priya-listen\.(mp4|webm)$/.test(playing[0].currentSrc) && playing[0].currentTime > 0.15;
    });
    const started = await state(page);
    assert.equal(started.playingAttr, "true");
    assert.equal(started.playControls, 0);
    assert.equal(started.recActive, "true");
    await page.waitForFunction(() => document.querySelector(".lp-scene-clock")?.textContent !== "00:15", undefined, { timeout: 3000 });
    const ticking = await state(page);
    assert.notEqual(ticking.clock, "00:15");
    assert.ok(started.ringOffset !== null && Number(started.ringOffset) > 0);
    assert.equal(started.activeThumb, "Priya, Product designer");
    assert.equal(started.questionText, "Tell me about a time you simplified a complicated flow.");

    // Interviewer question types word by word during LISTEN, before the answer turn appears.
    await page.waitForFunction(() => {
      const question = document.querySelector("[data-scene-question]");
      const visible = question?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      const total = question?.querySelectorAll(".lp-scene-word").length ?? 0;
      return visible >= 2 && visible < total && document.querySelector(".lp-scene-answer-turn")?.getAttribute("data-visible") === "false";
    }, undefined, { timeout: 6000 });
    const typing = await state(page);
    assert.equal(typing.phase, "listen");
    assert.equal(typing.playingCount, 1);
    assert.equal(typing.answerVisible, 0);
    assert.ok(typing.questionVisible > 0 && typing.questionVisible < typing.questionTotal);

    // Answer phase starts at 3.5s: only the ANSWER clip plays, captions grow, current word is emphasised.
    await page.waitForFunction(() => {
      const conversation = document.querySelector(".lp-scene-conversation");
      const answer = document.querySelector("[data-scene-answer]");
      const visible = answer?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      const total = answer?.querySelectorAll(".lp-scene-word").length ?? 0;
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return conversation?.getAttribute("data-phase") === "answer" &&
        playing.length === 1 && /priya-answer\.(mp4|webm)$/.test(playing[0].currentSrc) &&
        visible >= 4 && visible <= total - 12;
    }, undefined, { timeout: 8000 });
    const answering = await state(page);
    assert.equal(answering.playingCount, 1);
    assert.equal(answering.videos.find(video => video.src?.includes("listen"))?.paused, true);
    assert.equal(answering.videos.find(video => video.src?.includes("answer"))?.paused, false);
    assert.equal(answering.answerStarted, "true");
    assert.equal(answering.currentWords, 1);
    assert.ok(answering.answerVisible > 0);
    assert.ok(answering.answerText.includes("At my last studio project"));
    assert.equal(answering.layers.filter(layer => layer.visible === "true").length, 1);
    assert.equal(answering.layers.find(layer => layer.visible === "true")?.hasVideo, true);
    assert.equal(answering.marks, "false");
    const allowedClips = /^(priya-(listen|answer)|arjun-listen)\.(mp4|webm)$/;
    for (const name of new Set(clipRequests.filter(name => /\.(mp4|webm)$/.test(name)))) {
      assert.match(name, allowedClips, `unexpected clip request ${name}`);
    }

    // Out of view: pause and freeze; scrolling back resumes.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.waitForFunction(() => document.querySelector(".lp-scene")?.getAttribute("data-playing") === "false" &&
      [...document.querySelectorAll(".lp-scene video")].every(video => video.paused), undefined, { timeout: 3000 });
    const offscreen = await state(page);
    await page.waitForTimeout(1200);
    const offscreenLater = await state(page);
    assert.equal(offscreenLater.clock, offscreen.clock);
    assert.equal(offscreenLater.answerVisible, offscreen.answerVisible);
    assert.equal(offscreenLater.playingCount, 0);
    assert.deepEqual(offscreenLater.videos.map(video => video.time), offscreen.videos.map(video => video.time));

    await revealDemo(page);
    await page.waitForFunction(previous => {
      const root = document.querySelector(".lp-scene");
      const answer = document.querySelector("[data-scene-answer]");
      const visible = answer?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      return root?.getAttribute("data-playing") === "true" && visible > previous;
    }, offscreen.answerVisible, { timeout: 5000 });

    if (touch) {
      // Tapping a thumbnail jumps to that candidate and restarts the scene.
      await page.getByRole("button", { name: "Arjun, Frontend engineer" }).tap();
      await page.waitForFunction(() => {
        const root = document.querySelector(".lp-scene");
        const active = document.querySelector('.lp-scene-thumb[data-active="true"]');
        const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
        return root?.getAttribute("data-scene-id") === "arjun" &&
          active?.getAttribute("aria-label") === "Arjun, Frontend engineer" &&
          playing.length === 1 && /arjun-listen\.(mp4|webm)$/.test(playing[0].currentSrc);
      }, undefined, { timeout: 5000 });
      const jumped = await state(page);
      assert.equal(jumped.playingCount, 1);
      assert.equal(jumped.cardHeight, typing.cardHeight, "card height stays stable when changing candidates");
      assert.equal(jumped.phase, "listen");
      assert.equal(jumped.questionText, "Describe a bug you tracked down under pressure.");
      assert.equal(jumped.answerStarted, "false");
      assert.equal(jumped.clock === "00:15" || jumped.clock === "00:14", true, `clock=${jumped.clock}`);
    } else {
      // 12s: recording stops, marks and evidence labels appear, gap note is added, no clip plays.
      await page.waitForFunction(() => {
        const conversation = document.querySelector(".lp-scene-conversation");
        return conversation?.getAttribute("data-marks") === "true" &&
          document.querySelector(".lp-scene-evidence")?.getAttribute("data-visible") === "true" &&
          document.querySelector(".lp-scene-rec")?.getAttribute("data-active") === "false" &&
          [...document.querySelectorAll(".lp-scene video")].every(video => video.paused);
      }, undefined, { timeout: 12000 });
      await page.waitForFunction(() => document.querySelector(".lp-scene-gap-note")?.getAttribute("data-visible") === "true", undefined, { timeout: 3500 });
      const marked = await state(page);
      assert.equal(marked.marks, "true");
      assert.equal(marked.marksVisible, "true");
      assert.equal(marked.noteVisible, "true");
      assert.equal(marked.recActive, "false");
      assert.equal(marked.playingCount, 0);
      assert.equal(marked.currentWords, 0);
      assert.equal(marked.cardHeight, started.cardHeight, "card height stays stable through the scene timeline");
      assert.ok(Number(marked.ringOffset) < Number(started.ringOffset));

      // 14.5-15s: panel fades, next candidate loads and plays its LISTEN clip alone.
      await page.waitForFunction(() => {
        const root = document.querySelector(".lp-scene");
        const active = document.querySelector('.lp-scene-thumb[data-active="true"]');
        const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
        return root?.getAttribute("data-scene-id") === "arjun" &&
          active?.getAttribute("aria-label") === "Arjun, Frontend engineer" &&
          playing.length === 1 && /arjun-listen\.(mp4|webm)$/.test(playing[0].currentSrc);
      }, undefined, { timeout: 6000 });
      const nextScene = await state(page);
      assert.equal(nextScene.playingCount, 1);
      assert.equal(nextScene.clock === "00:15" || nextScene.clock === "00:14", true, `clock=${nextScene.clock}`);
      assert.equal(nextScene.phase, "listen");
      assert.equal(nextScene.cardHeight, started.cardHeight, "card height stays stable when the next candidate loads");
      assert.equal(nextScene.questionText, "Describe a bug you tracked down under pressure.");
      assert.equal(nextScene.answerStarted, "false");
      assert.equal(nextScene.activeThumbId, "arjun");
    }
    return JSON.stringify({ typingWords: typing.questionVisible, answeringWords: answering.answerVisible });
  } finally {
    await context.close();
  }
}

async function verifyPageHidden(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.waitForFunction(() => {
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return document.querySelector(".lp-scene")?.getAttribute("data-playing") === "true" && playing.length === 1;
    });
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(() => document.querySelector(".lp-scene")?.getAttribute("data-playing") === "false" &&
      [...document.querySelectorAll(".lp-scene video")].every(video => video.paused));
    const hidden = await state(page);
    assert.equal(hidden.playingCount, 0);
    assert.equal(hidden.playControls, 0);
    await page.waitForTimeout(900);
    const hiddenLater = await state(page);
    assert.equal(hiddenLater.clock, hidden.clock);
    assert.equal(hiddenLater.answerVisible, hidden.answerVisible);
    assert.deepEqual(hiddenLater.videos.map(video => video.time), hidden.videos.map(video => video.time));

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(previous => {
      const root = document.querySelector(".lp-scene");
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      const clock = document.querySelector(".lp-scene-clock")?.textContent ?? "";
      return root?.getAttribute("data-playing") === "true" && playing.length === 1 && clock !== previous;
    }, hidden.clock, { timeout: 4000 });
    const visible = await state(page);
    assert.equal(visible.playingCount, 1);
    return "Hidden tab pauses playback and freezes the clock; returning resumes one clip";
  } finally {
    await context.close();
  }
}

async function verifyReduced(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    const clipRequests = [];
    page.on("request", request => {
      const pathname = new URL(request.url()).pathname;
      if (/^\/landing\/interview\/.*\.(mp4|webm)$/.test(pathname)) clipRequests.push(pathname.split("/").pop());
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.waitForFunction(() => document.querySelector(".lp-scene-conversation")?.getAttribute("data-static") === "true");

    const initial = await state(page);
    assert.equal(initial.playingCount, 0);
    assert.equal(initial.videoCount, 0);
    assert.equal(initial.clock, "00:15");
    assert.equal(initial.phase, "static");
    assert.equal(initial.questionVisible, initial.questionTotal);
    assert.equal(initial.answerVisible, initial.answerTotal);
    assert.equal(initial.answerStarted, "true");
    assert.equal(initial.marks, "true");
    assert.equal(initial.marksVisible, "true");
    assert.equal(initial.noteVisible, "true");
    assert.equal(initial.recActive, "false");
    assert.equal(initial.playControls, 0);
    assert.equal(initial.ringOffset, "0");
    assert.equal(initial.fallbackStills, 1);
    assert.deepEqual(clipRequests, []);
    assert.ok(initial.answerText.includes("Add a number"));
    assert.ok(!/AI-generated|Example session/i.test(initial.cardText));
    await page.waitForTimeout(1100);
    const stillStatic = await state(page);
    assert.equal(stillStatic.clock, initial.clock);
    assert.equal(stillStatic.answerVisible, initial.answerVisible);
    assert.equal(stillStatic.videoCount, 0);
    assert.equal(stillStatic.playingCount, 0);

    // Following the system preference resumes automatic playback once motion is allowed.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => {
      const root = document.querySelector(".lp-scene");
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return root?.getAttribute("data-playing") === "true" && playing.length === 1;
    }, undefined, { timeout: 6000 });
    const motion = await state(page);
    assert.equal(motion.staticMode, "false");
    assert.equal(motion.playControls, 0);
    assert.ok(motion.videoCount >= 1);

    // Returning to reduced motion restores the static frame.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => {
      const root = document.querySelector(".lp-scene");
      return root?.getAttribute("data-playing") === "false" &&
        document.querySelector(".lp-scene-conversation")?.getAttribute("data-static") === "true" &&
        document.querySelectorAll(".lp-scene video").length === 0;
    });
    const restored = await state(page);
    assert.equal(restored.playControls, 0);
    assert.equal(restored.answerVisible, restored.answerTotal);
    assert.equal(restored.marks, "true");
    return "Static still, full answer and drawn marks under reduced motion; auto playback follows preference";
  } finally {
    await context.close();
  }
}

async function verifyLimitedConnection(browser, url) {
  const profiles = [
    ["save-data", { saveData: true, effectiveType: "4g", downlink: 10 }],
    ["slow-connection", { saveData: false, effectiveType: "2g", downlink: 0.4 }],
  ];
  for (const [name, profile] of profiles) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    await context.addInitScript(connection => {
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        get: () => ({ ...connection, addEventListener() {}, removeEventListener() {} }),
      });
    }, profile);
    try {
      const page = await context.newPage();
      const clips = [];
      page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (/^\/landing\/interview\/.*\.(mp4|webm)$/.test(pathname)) clips.push(pathname);
      });
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await revealDemo(page);
      await page.waitForFunction(() => document.querySelector(".lp-scene-conversation")?.getAttribute("data-static") === "true");
      await page.waitForTimeout(350);
      const current = await state(page);
      assert.equal(current.videoCount, 0, name);
      assert.equal(current.playingCount, 0, name);
      assert.equal(current.questionVisible, current.questionTotal, name);
      assert.equal(current.answerVisible, current.answerTotal, name);
      assert.equal(current.marksVisible, "true", name);
      assert.equal(current.playControls, 0, name);
      assert.ok(!/AI-generated|Example session/i.test(current.cardText), name);
      assert.deepEqual(clips, [], name);
    } finally {
      await context.close();
    }
  }
  return "Save-Data and slow connection start on the static scene with no clip requests";
}

async function verifyOmarAnswer(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    const requested = [];
    page.on("request", request => {
      const name = new URL(request.url()).pathname.split("/").pop() ?? "";
      if (/\.(mp4|webm)$/.test(name)) requested.push(name);
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.waitForFunction(() => {
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return playing.length === 1 && /priya-listen\.(mp4|webm)$/.test(playing[0].currentSrc);
    });
    await page.getByRole("button", { name: "Omar, Support specialist" }).click();
    await page.waitForFunction(() => {
      const root = document.querySelector(".lp-scene");
      const active = document.querySelector('.lp-scene-thumb[data-active="true"]');
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return root?.getAttribute("data-scene-id") === "omar" &&
        active?.getAttribute("aria-label") === "Omar, Support specialist" &&
        playing.length === 1 && /omar-listen\.(mp4|webm)$/.test(playing[0].currentSrc);
    }, undefined, { timeout: 5000 });
    const listen = await state(page);
    assert.equal(listen.placeholder, null);
    assert.equal(listen.phase, "listen");
    assert.equal(listen.questionText, "Tell me about a time you turned feedback into a fix.");
    assert.ok(listen.videos.some(video => /^omar-answer\.(mp4|webm)$/.test(video.src)));

    // At the 3.5s answer boundary the supplied ANSWER clip plays normally with no placeholder.
    await page.waitForFunction(() => {
      const conversation = document.querySelector(".lp-scene-conversation");
      const answer = document.querySelector("[data-scene-answer]");
      const visible = answer?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      const playing = [...document.querySelectorAll(".lp-scene video")].filter(video => !video.paused);
      return conversation?.getAttribute("data-phase") === "answer" &&
        playing.length === 1 && /omar-answer\.(mp4|webm)$/.test(playing[0].currentSrc) &&
        visible >= 4;
    }, undefined, { timeout: 7000 });
    const answer = await state(page);
    assert.equal(answer.playingCount, 1);
    assert.equal(answer.placeholder, null);
    assert.equal(answer.layers.find(layer => layer.visible === "true")?.hasVideo, true);
    assert.ok(answer.answerVisible >= 4);
    assert.ok(answer.answerText.includes("Customers kept writing in about a confusing confirmation email."));
    assert.ok(requested.some(name => /^omar-answer\.(mp4|webm)$/.test(name)));
    await page.waitForFunction(previous => {
      const element = document.querySelector("[data-scene-answer]");
      const visible = element?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      return visible > previous;
    }, answer.answerVisible, { timeout: 3000 });
    return "Omar plays both LISTEN and the supplied ANSWER clip with no placeholder and captions advancing";
  } finally {
    await context.close();
  }
}

async function verifyVideoFailure(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "no-preference" });
  await context.route("**/landing/interview/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    if (/\/priya-(listen|answer)\.(mp4|webm)$/.test(pathname)) return route.abort();
    return route.continue();
  });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.waitForFunction(() => {
      const placeholder = document.querySelector(".lp-scene-placeholder");
      return placeholder?.textContent.includes("Placeholder") &&
        placeholder.textContent.includes("listen video unavailable") &&
        Boolean(document.querySelector('.lp-scene-layer[data-visible="true"] img.lp-scene-frame-img'));
    }, undefined, { timeout: 8000 });
    const failed = await state(page);
    assert.equal(failed.playingCount, 0);
    assert.equal(failed.placeholder, "Placeholder · listen video unavailable");
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll(".lp-scene-layer img.lp-scene-frame-img")];
      return images.length > 0 && images.every(image => image.complete && image.naturalWidth > 0);
    });

    // Text animation keeps running after both clips fail.
    await page.waitForFunction(() => {
      const conversation = document.querySelector(".lp-scene-conversation");
      const answer = document.querySelector("[data-scene-answer]");
      const placeholder = document.querySelector(".lp-scene-placeholder");
      const visible = answer?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      return conversation?.getAttribute("data-phase") === "answer" &&
        visible >= 4 &&
        placeholder?.textContent === "Placeholder · answer video unavailable";
    }, undefined, { timeout: 8000 });
    const answer = await state(page);
    const answerLayer = answer.layers.find(layer => layer.visible === "true");
    assert.equal(answer.playingCount, 0);
    assert.equal(answer.placeholder, "Placeholder · answer video unavailable");
    assert.equal(answerLayer.hasImg, true);
    assert.equal(answerLayer.hasVideo, false);
    assert.ok(answer.answerVisible >= 4);
    await page.waitForFunction(previous => {
      const element = document.querySelector("[data-scene-answer]");
      const visible = element?.querySelectorAll('.lp-scene-word[data-visible="true"]').length ?? 0;
      return visible > previous;
    }, answer.answerVisible, { timeout: 3000 });
    return "Failed clips fall back to the still with an unavailable placeholder while captions and clock keep running";
  } finally {
    await context.close();
  }
}

async function verifyKeyboard(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await revealDemo(page);
    await page.waitForFunction(() => document.querySelector(".lp-scene")?.getAttribute("data-playing") === "true");

    assert.equal(await page.locator(".lp-scene-play").count(), 0);
    assert.equal(await page.locator(".lp-scene-disclosure").count(), 0);

    let focused = "";
    for (let index = 0; index < 120; index++) {
      await page.keyboard.press("Tab");
      focused = await page.evaluate(() => {
        const element = document.activeElement;
        return element instanceof HTMLElement ? `${element.tagName}.${element.className}` : "";
      });
      if (focused.includes("lp-scene-thumb")) break;
    }
    assert.ok(focused.includes("lp-scene-thumb"), `did not reach candidate picker, last=${focused}`);
    const thumbFocus = await page.evaluate(() => {
      const element = document.activeElement;
      const style = element ? getComputedStyle(element) : null;
      return {
        className: element?.className ?? "",
        focusVisible: element?.matches(":focus-visible") ?? false,
        outlineStyle: style?.outlineStyle,
        outlineWidth: style?.outlineWidth,
      };
    });
    assert.equal(thumbFocus.focusVisible, true);
    assert.notEqual(thumbFocus.outlineStyle, "none");
    assert.notEqual(thumbFocus.outlineWidth, "0px");

    // Tab reaches the next face; Enter selects that candidate.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".lp-scene")?.getAttribute("data-scene-id") === "arjun");
    const jumped = await state(page);
    assert.equal(jumped.activeThumb, "Arjun, Frontend engineer");
    assert.equal(jumped.answerStarted, "false");
    return "Keyboard focus reaches the candidate picker with visible outlines; Enter selects; no legacy overlay or disclosure is rendered";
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
  for (const input of ["desktop", "touch"]) {
    await run(`motion-autoplay-timeline-${input}`, () => verifyMotion(browser, url, input));
  }
  await run("motion-tab-hidden-pause", () => verifyPageHidden(browser, url));
  await run("motion-reduced-static", () => verifyReduced(browser, url));
  await run("motion-limited-connection-static", () => verifyLimitedConnection(browser, url));
  await run("motion-omar-answer-clip", () => verifyOmarAnswer(browser, url));
  await run("motion-video-failure-fallback", () => verifyVideoFailure(browser, url));
  await run("a11y-keyboard-picker-focus", () => verifyKeyboard(browser, url));
}
