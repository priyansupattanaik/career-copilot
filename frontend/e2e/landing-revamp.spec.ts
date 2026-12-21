import { test, expect } from "@playwright/test";

test("trace by keyboard, reduced motion and mobile action", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const requirements = page.locator(".lr-v1-req");
  await expect(requirements.first()).toHaveAttribute("aria-pressed", "true");
  await requirements.nth(1).press("Enter");
  await expect(page.locator(".lr-v1-resume-sheet .lr-hl.is-drawn")).toHaveText("FastAPI");
  await requirements.last().press("Enter");
  await expect(page.locator(".lr-connector-svg")).toHaveCount(0);
  await expect(page.locator(".lr-proof-line.is-missing")).toContainText("Only add it");
  await page.waitForTimeout(1000);
  await expect(requirements.last()).toHaveAttribute("aria-pressed", "true");
  for (const width of [2560,1920,1440,1024,768,390,320]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  await expect(page.locator(".lr-mobile-bar.is-visible")).toBeHidden();
  await page.locator("#practice").scrollIntoViewIfNeeded();
  await expect(page.locator(".lr-mobile-bar.is-visible a")).toBeVisible();
  await expect(page.locator(".lp-scene video")).toHaveCount(0);
});

test("manual pause freezes practice and resumes one clip", async ({page}) => {
  await page.goto("/");
  const scene = page.locator(".lp-scene");
  await scene.evaluate(el => el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(scene).toHaveAttribute("data-playing","true");
  await page.getByRole("button",{name:"Pause practice demo"}).click();
  await expect(scene).toHaveAttribute("data-playing","false");
  const clock = await scene.locator(".lp-scene-clock").textContent();
  await page.waitForTimeout(1200);
  await expect(scene.locator(".lp-scene-clock")).toHaveText(clock!);
  await page.getByRole("button",{name:"Resume practice demo"}).click();
  await expect.poll(() => scene.locator("video").evaluateAll(videos =>
    videos.filter(v => !(v as HTMLVideoElement).paused).length)).toBe(1);
});

test("switch roles and replay, then check the team portraits", async ({page}) => {
  await page.goto("/");
  for (const [role, term] of [["Data","SQL"],["Marketing","GA4"],["Software","Python"]]) {
    await page.getByRole("tab",{name:role,exact:true}).click();
    await expect(page.locator(".lr-v1-resume-sheet .lr-hl.is-drawn")).toHaveText(term);
  }
  await page.getByRole("button",{name:"Replay"}).click();
  await expect(page.locator(".lr-proof-line.is-missing")).toContainText("Docker");
  await page.goto("/teams");
  await expect(page.locator(".teams-photo")).toHaveCount(5);
  for(const width of [320,390,768,1024,1440,1920,2560]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  }
  await expect.poll(()=>page.locator(".teams-photo").evaluateAll(images =>
    images.every(img=>(img as HTMLImageElement).naturalWidth>0))).toBe(true);
});
