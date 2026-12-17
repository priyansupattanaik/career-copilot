import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const out = "../audit-output/modern/reference";
mkdirSync(out, { recursive:true });
const browser = await chromium.launch();
try {
  for (const [width,height] of [[390,844],[1440,900]]) {
    const page = await browser.newPage({viewport:{width,height}});
    const font = readFileSync("node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2").toString("base64");
    await page.route("https://fonts.googleapis.com/**", route => route.fulfill({
      contentType:"text/css", body:`@font-face{font-family:Onest;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format("woff2")}`
    }));
    await page.goto(pathToFileURL("../docs/redesign/reference.html").href);
    await page.getByRole("button",{name:"Today"}).click();
    await page.reload();
    for (const delay of [120,350,980]) {
      await page.waitForTimeout(delay);
      console.log(width, await page.evaluate(()=>[document.fonts.check("15px Onest"),document.querySelector("[data-n]").textContent,document.getAnimations().length]));
    }
    await page.screenshot({path:out+"/today-"+width+".png"});
    await page.getByRole("button",{name:"Jobs"}).click();
    await page.waitForTimeout(650);
    await page.screenshot({path:out+"/jobs-"+width+".png"});
    await page.locator(".job").last().click();
    console.log(width,await page.locator("#t").innerText());
    await page.getByRole("button",{name:"Today"}).click();
    await page.close();
  }
} finally { await browser.close(); }
