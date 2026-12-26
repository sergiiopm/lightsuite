/* Renders the pages of the annex at 300 dpi before they go through paper.py. node scans.mjs <folder with scans.html, fonts and v*.png> */
import { createRequire } from "node:module"; import { pathToFileURL } from "node:url"; import path from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PW || "playwright-core"), dir = path.resolve(process.argv[2]);
const b = await chromium.launch({ executablePath: process.env.CHROME, headless: true }), jobs = Array.from({ length: 12 }, (_, i) => i + 1);
await Promise.all([1, 2, 3].map(async () => { const p = await b.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2481 / 794 }); p.on("pageerror", e => { throw e; }); for (let n; n = jobs.shift();) { await p.goto(pathToFileURL(path.join(dir, "scans.html")).href + "?p=" + n); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: path.join(dir, `s${n}.png`) }); } }));
await b.close();
