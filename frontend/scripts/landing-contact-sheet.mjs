import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] || "../audit-output/landing-fix/gallery/screenshots");
const sections = ["hero", "journey", "practice", "manifesto", "features", "close", "footer", "teams"];
const browser = await chromium.launch();

for (const [width, cols] of [[390, 4], [1440, 4]]) {
  const tiles = sections.map(name => {
    const file = path.join(dir, `${name}-${width}-light.png`);
    const data = fs.readFileSync(file).toString("base64");
    return `<figure><img src="data:image/png;base64,${data}" alt="${name}"><figcaption>${name} &middot; ${width}px light</figcaption></figure>`;
  }).join("");
  const page = await browser.newPage({ viewport: { width: cols * 396 + 20, height: 900 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;padding:10px;background:#e9ecf3;font:600 13px system-ui,sans-serif;color:#111}
    main{display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px;align-items:start}
    figure{margin:0;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #c9cfdd}
    img{display:block;width:100%;height:auto}
    figcaption{padding:7px 10px;text-transform:capitalize}
  </style><main>${tiles}</main>`);
  await page.evaluate(() => Promise.all([...document.images].map(img => img.decode().catch(() => undefined))));
  await page.screenshot({ path: path.join(dir, `contact-sheet-${width}-light.png`), fullPage: true });
  await page.close();
}
await browser.close();
console.log("CONTACT_SHEETS_DONE");
