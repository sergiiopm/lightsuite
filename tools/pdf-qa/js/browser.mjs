// pdf.js as an app would use it: in headless Chromium, with its worker, drawing on a canvas.
// node browser.mjs <folder with node_modules> <chromium> bench <runs> <jobs.json>
// node browser.mjs <folder with node_modules> <chromium> draw <scale> <jobs.json>
// jobs.json: [{path, name, password, words, pages: [0, ...], out}]. Prints one JSON line per file.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";

const [, , modules, chromium, mode, amount, list] = process.argv;
const { chromium: browserType } = createRequire(pathToFileURL(modules + "/x.js"))("playwright-core");
const jobs = JSON.parse(readFileSync(list, "utf8"));
const root = join(modules, "node_modules", "pdfjs-dist");
const types = { ".mjs": "text/javascript", ".wasm": "application/wasm", ".js": "text/javascript" };
const server = createServer((request, response) => {
  const path = decodeURIComponent(request.url);
  if (path === "/") return response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><canvas></canvas>");
  const file = path.startsWith("/file/") ? jobs[+path.slice(6)].path : join(root, normalize(path));
  try {
    const data = readFileSync(file);
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(data);
  } catch {
    response.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise(done => server.once("listening", done));
const origin = `http://127.0.0.1:${server.address().port}`;

/** Runs inside the page. */
async function work({ index, mode, amount, job }) {
  const pdfjs = await import("/build/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/build/pdf.worker.min.mjs";
  const data = new Uint8Array(await (await fetch(`/file/${index}`)).arrayBuffer());
  const median = times => times.sort((a, b) => a - b)[times.length >> 1];
  const open = () => pdfjs.getDocument({
    data: data.slice(), password: job.password, verbosity: 0, isEvalSupported: false,
    cMapUrl: "/cmaps/", standardFontDataUrl: "/standard_fonts/", wasmUrl: "/wasm/", iccUrl: "/iccs/",
  }).promise;
  const canvas = document.querySelector("canvas");
  const draw = async (doc, number, scale) => {
    const page = await doc.getPage(number + 1);
    const viewport = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    canvas.getContext("2d").getImageData(0, 0, 1, 1); // waits until it is really painted
    page.cleanup();
  };
  const timed = async (runs, run) => {
    const times = [];
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      const doc = await run();
      times.push(performance.now() - start);
      await doc?.loadingTask?.destroy();
    }
    return median(times);
  };
  if (mode === "draw") {
    const doc = await open();
    const out = [];
    for (const number of job.pages) {
      await draw(doc, number, amount);
      out.push(canvas.toDataURL("image/png").slice(22));
    }
    return out;
  }
  const result = { open: await timed(amount, open) };
  result.first = await timed(amount, async () => {
    const doc = await open();
    await draw(doc, 0, 1);
    return doc;
  });
  const doc = await open();
  const step = Math.max(1, Math.floor(doc.numPages / 10));
  const some = Array.from({ length: Math.ceil(doc.numPages / step) }, (_, i) => i * step).slice(0, 10);
  for (const scale of [1, 2]) {
    const each = [];
    for (const number of some) each.push(await timed(Math.min(3, amount), () => draw(doc, number, scale).then(() => null)));
    result[`page${scale}`] = median(each);
  }
  const start = performance.now();
  let hits = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    const text = items.map(item => item.str + (item.hasEOL ? " " : "")).join("").toLowerCase();
    for (let at = text.indexOf(job.words); at >= 0; at = text.indexOf(job.words, at + 1)) hits++;
  }
  return { ...result, search: performance.now() - start, hits, pages: doc.numPages };
}

/** Most memory that the process of the page ever used, in MB. The browser's own processes are not counted. */
async function peak(browser) {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send("SystemInfo.getProcessInfo");
  const ids = processInfo.filter(p => p.type === "renderer").map(p => p.id);
  const said = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${ids.join(",")}).PeakWorkingSet64`]);
  return Math.max(...said.toString().trim().split(/\s+/).map(Number)) / 2 ** 20;
}

for (const [index, job] of jobs.entries()) {
  // A browser for each file, so that each peak of memory belongs to one file.
  const browser = await browserType.launch({ executablePath: chromium, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(origin);
    const result = await page.evaluate(work, { index, mode, amount: +amount, job });
    if (mode === "draw") {
      mkdirSync(job.out, { recursive: true });
      result.forEach((png, i) => writeFileSync(join(job.out, `${job.pages[i]}.png`), Buffer.from(png, "base64")));
      console.log(JSON.stringify({ name: job.name, drawn: result.length }));
    } else console.log(JSON.stringify({ name: job.name, ...result, peak: await peak(browser) }));
  } catch (error) {
    console.log(JSON.stringify({ name: job.name, error: String(error.message).split("\n")[0].slice(0, 200) }));
  }
  await browser.close();
}
server.close();
