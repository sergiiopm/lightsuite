// Drives the editor in headless Chromium.
//   node run.mjs corpus <folder>      each <folder>/<file>/opened.json -> <folder>/<file>/<edit>.json
//   node run.mjs equations <folder>   -> <folder>/inline.json, display.json
//   node run.mjs reread <folder>      <folder>/pairs.json, OMML -> <folder>/reread.json, LaTeX
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, "../../../apps/doclight");
const require = createRequire(path.join(app, "package.json"));
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const { createServer } = await import(pathToFileURL(path.join(app, "node_modules/vite/dist/node/index.js")).href);
const playwright = await load("playwright");
const chromium = playwright.chromium ?? playwright.default.chromium;

const [mode, folder] = process.argv.slice(2);
const cacheDir = path.join(app, `node_modules/.vite-qa-${process.pid}`);
const server = await createServer({
  configFile: false,
  root: here,
  cacheDir,
  resolve: { alias: { "@/": `${path.join(app, "src")}/`, "@tiptap/core": path.join(app, "node_modules/@tiptap/core") } },
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [path.resolve(app, "../..")] } },
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: "error",
});
await server.listen();
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1000, height: 900 } })).newPage();
let errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error" && !/favicon|404|ERR_/.test(message.text())) errors.push(message.text());
});

const MARK = "\ue000";
const type = async (where) => {
  const target = await page.evaluate((place) => window.qa.target(place), where);
  if (!target) return null;
  await page.evaluate(({ from }) => window.qa.select(from + 1), target);
  await page.keyboard.type(MARK);
  return target;
};
/** Each returns the word it touched, or null when the document has nowhere to do it. */
const EDITS = {
  none: async () => ({}),
  type: () => type("body"),
  cell: () => type("cell"),
  undo: async () => {
    const target = await type("body");
    if (target) await page.keyboard.press("Control+z");
    return target;
  },
  bold: async () => {
    const target = await page.evaluate(() => window.qa.target("body"));
    if (!target) return null;
    await page.evaluate(({ from, to }) => window.qa.select(from, to), target);
    await page.keyboard.press("Control+b");
    return target;
  },
  enter: async () => {
    const target = await page.evaluate(() => window.qa.target("body"));
    if (!target) return null;
    await page.evaluate(({ from }) => window.qa.select(from), target);
    await page.keyboard.press("Enter");
    return target;
  },
  unbold: async () => {
    const target = await EDITS.bold();
    if (target) await page.keyboard.press("Control+b");
    return target;
  },
  rejoin: async () => {
    const target = await EDITS.enter();
    if (target) await page.keyboard.press("Backspace");
    return target;
  },
  all: () => page.evaluate((mark) => ({ count: window.qa.typeEverywhere(mark) }), MARK),
};

try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "yes", null, { timeout: 30000 });
  if (mode === "equations") {
    for (const display of [false, true]) {
      const result = await page.evaluate((shown) => window.qa.equations(shown), display);
      await fs.writeFile(path.join(folder, `${display ? "display" : "inline"}.json`), JSON.stringify(result));
    }
  } else if (mode === "reread") {
    const pairs = JSON.parse(await fs.readFile(path.join(folder, "pairs.json"), "utf8"));
    await fs.writeFile(path.join(folder, "reread.json"), JSON.stringify(await page.evaluate((list) => window.qa.reread(list), pairs)));
  } else {
    for (const name of await fs.readdir(folder)) {
      const home = path.join(folder, name);
      const source = await fs.readFile(path.join(home, "opened.json"), "utf8").catch(() => null);
      if (!source) continue;
      const report = {};
      for (const [edit, act] of Object.entries(EDITS)) {
        errors = [];
        try {
          await page.evaluate((text) => {
            const { body, parts } = JSON.parse(text);
            window.qa.open(body, parts);
          }, source);
          const target = await act();
          if (target) {
            const saved = await page.evaluate(() => JSON.stringify(window.qa.save()));
            await fs.writeFile(path.join(home, `${edit}.json`), saved);
          }
          report[edit] = { target, tracking: await page.evaluate(() => window.qa.isTracking()), errors };
        } catch (error) {
          report[edit] = { target: null, errors: [...errors, String(error.message ?? error).split("\n")[0]] };
        }
      }
      await fs.writeFile(path.join(home, "edits.json"), JSON.stringify(report));
    }
  }
} finally {
  await browser.close();
  await server.close();
  await fs.rm(cacheDir, { recursive: true, force: true });
}
