/**
 * Cold start of the production build, in a new browser profile each time. Run `npm run build` first.
 *   node tests/app/start.ts
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { preview } from "vite";
import { app } from "./session.ts";

const assets = path.join(app, "dist/assets");
const html = await readFile(path.join(app, "dist/index.html"), "utf8");
const sizes = { start: [0, 0], all: [0, 0] };
for (const name of await readdir(assets)) {
  if (!/\.(js|css)$/.test(name)) continue;
  const content = await readFile(path.join(assets, name));
  const zipped = gzipSync(content).length;
  for (const key of html.includes(name) ? (["start", "all"] as const) : (["all"] as const)) {
    sizes[key][0] += content.length;
    sizes[key][1] += zipped;
  }
}
const kb = (value: number) => `${Math.round(value / 1024)} kB`;
console.log("at start", kb(sizes.start[0]), "gzip", kb(sizes.start[1]), "| everything", kb(sizes.all[0]), "gzip", kb(sizes.all[1]));

const server = await preview({ root: app, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
const executablePath = process.env.DOCLIGHT_CHROMIUM;
try {
  const times: number[] = [];
  for (let run = 0; run < 7; run += 1) {
    const browser = await chromium.launch(executablePath ? { executablePath } : {});
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "es-ES" });
    // Outside Tauri the documents are these files, which a build does not carry.
    await page.route("**/src-tauri/fixtures/**", (route) => route.fulfill({ path: path.join(app, new URL(route.request().url()).pathname) }));
    await page.addInitScript(() => {
      const watch = () => {
        if (document.querySelector(".dl-sheet") && document.querySelector(".tools")) {
          requestAnimationFrame(() => setTimeout(() => Object.assign(window, { ready: performance.now() })));
        } else requestAnimationFrame(watch);
      };
      watch();
    });
    await page.goto(server.resolvedUrls!.local[0]);
    await page.waitForFunction(() => "ready" in window, null, { timeout: 10_000 });
    times.push(await page.evaluate(() => (window as unknown as { ready: number }).ready));
    await browser.close();
  }
  times.sort((a, b) => a - b);
  console.log("blank page ready to write: median", times[3].toFixed(0), "ms, worst", times[6].toFixed(0), "ms");
} finally {
  await server.close();
}
