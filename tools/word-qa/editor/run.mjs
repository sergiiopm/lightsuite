// Drives the editor in headless Chromium.
//   node run.mjs corpus <folder> <edit>...  each <folder>/<file>/opened.json -> <folder>/<file>/<edit>.json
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

const [mode, folder, ...wanted] = process.argv.slice(2);
const cacheDir = path.join(app, `node_modules/.vite-qa-${process.pid}`);
const server = await createServer({
  configFile: false,
  root: here,
  cacheDir,
  // The app's own copies: a second one of these libraries would not recognise the editor's nodes.
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.join(app, "src").replaceAll("\\", "/")}/` },
      { find: /^@tiptap\/core$/, replacement: path.join(app, "node_modules/@tiptap/core") },
      { find: /^@tiptap\/pm\/(.*)$/, replacement: `${app.replaceAll("\\", "/")}/node_modules/@tiptap/pm/dist/$1/index.js` },
    ],
  },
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
const press = (key) => page.keyboard.press(key);
const inStory = (kind, act = type) => async () => {
  if (!(await page.evaluate((which) => window.qa.openStory(which), kind))) return null;
  const target = (await act("body")) ?? (await act("cell"));
  await page.evaluate(() => window.qa.closeStory());
  return target;
};
const tracked = (act) => async () => {
  await page.evaluate(() => window.qa.setTracking(true));
  return act();
};
const command = (name) => (home, media) => page.evaluate(([which, image]) => window.qa.command(which, image), [name, media]);
const paste = (how) => async (home, media) => {
  const html = await fs.readFile(path.join(home, "clip.html"), "utf8");
  const rtf = await fs.readFile(path.join(home, "clip.rtf"), "latin1").catch(() => "");
  const target = await page.evaluate(() => window.qa.target("body"));
  await page.evaluate(({ from }) => window.qa.selectParagraphEnd(from), target);
  await press("Enter");
  const range = await page.evaluate(([text, mode, rich, image]) => window.qa.paste(text, mode, rich, image), [html, how, rtf, media]);
  return { ...range, outline: await page.evaluate(({ from, to }) => window.qa.outline(from, to), range) };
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
  enter: () => split("split"),
  "control-enter": () => split("control"),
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
  delete: async () => {
    const target = await page.evaluate(() => window.qa.target("body"));
    if (!target) return null;
    await page.evaluate(({ from, to }) => window.qa.select(from, to), target);
    await press("Delete");
    return target;
  },
  header: inStory("header"),
  footer: inStory("footer"),
  footnote: inStory("footnote"),
  endnote: inStory("endnote"),
  "header-enter": inStory("header", (where) => split(where)),
  "footnote-enter": inStory("footnote", (where) => split(where)),
  textbox: async () => {
    const at = await page.evaluate(() => window.qa.textBox());
    if (!at) return null;
    await page.mouse.click(at.x, at.y);
    if (!(await page.evaluate(() => window.qa.isInTextBox()))) throw new Error("the text box did not open");
    await page.keyboard.type(MARK);
    return {};
  },
  stories: async () => {
    const count = await page.evaluate((mark) => window.qa.typeInStories(mark), MARK);
    return count ? { count } : null;
  },
  "col-drag": async () => {
    const at = await page.evaluate(() => window.qa.columnEdge());
    if (!at) return null;
    await page.mouse.move(at.x - 20, at.y);
    await page.mouse.move(at.x - 1, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 15, at.y, { steps: 3 });
    await page.mouse.move(at.x + 24, at.y, { steps: 3 });
    await page.mouse.up();
    return {};
  },
  /** A picture alone, as a screenshot or a browser gives it. */
  "paste-picture": async (home, media) => {
    const target = await page.evaluate(() => window.qa.target("body"));
    if (!target) return null;
    await page.evaluate(({ from }) => window.qa.selectParagraphEnd(from), target);
    await page.evaluate(([bytes, image]) => window.qa.pastePicture(bytes, image), [(await fs.readFile(path.join(here, "../fixtures/image.png"))).toString("base64"), media]);
    return {};
  },
  "paste-merge": paste("merge"),
  "paste-source": paste("source"),
  merge: async (home) => {
    const made = await page.evaluate(() => JSON.stringify(window.qa.merge()));
    const { template, ones, fields } = JSON.parse(made) ?? {};
    if (!template) return null;
    await fs.writeFile(path.join(home, "merge@template.json"), JSON.stringify(template));
    for (const [index, one] of ones.entries()) await fs.writeFile(path.join(home, `merge@${index + 1}.json`), JSON.stringify(one));
    return { fields, records: ones.length };
  },
  all: () => page.evaluate((mark) => ({ count: window.qa.typeEverywhere(mark) }), MARK),
};

const split = async (where) => {
  const target = await page.evaluate((place) => window.qa.target(place), where);
  if (!target) return null;
  await page.evaluate(({ from }) => window.qa.select(from), target);
  await press("Enter");
  return target;
};
for (const name of ["type", "delete", "bold", "enter"]) EDITS[`track-${name}`] = tracked(() => EDITS[name]());

const open = (text, paged = false) => page.evaluate(([json, withPages]) => {
  const { body, parts } = JSON.parse(json);
  window.qa.open(body, parts, withPages);
}, [text, paged]);
const save = async (home, edit) => {
  const saved = await page.evaluate(() => JSON.stringify(window.qa.save()));
  await fs.writeFile(path.join(home, `${edit}.json`), saved);
  return saved;
};
const optional = (file) => fs.readFile(file, "utf8").catch(() => null);

try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "yes", null, { timeout: 30000 })
    .catch((error) => { throw new Error(errors.join("\n") || error.message); });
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
      const source = await optional(path.join(home, "opened.json"));
      if (!source) continue;
      const media = JSON.parse((await optional(path.join(home, "media.json"))) ?? "null");
      const report = {};
      for (const edit of wanted) {
        errors = [];
        try {
          await open(source, /^(toc|captions|references)$/.test(edit));
          if (!/^(none|undo|control-enter|track-.*|accept-all|reject-all)$/.test(edit)) await page.evaluate(() => window.qa.setTracking(false));
          const target = await (EDITS[edit] ?? command(edit))(home, media);
          report[edit] = {
            target, errors, ...(await page.evaluate(() => ({ tracking: window.qa.isTracking(), labels: window.qa.labels() }))),
          };
          if (!target) continue;
          const saved = await save(home, edit);
          if (edit.startsWith("track-")) {
            for (const outcome of ["accept", "reject"]) {
              await open(saved);
              await page.evaluate((name) => window.qa.command(name, null), `${outcome}-all`);
              await save(home, `${edit}@${outcome}`);
            }
          }
        } catch (error) {
          report[edit] = { target: null, errors: [...errors, String(error.message ?? error).split("\n")[0]] };
        }
      }
      const original = await optional(path.join(home, "source.json"));
      if (original) {
        await open(original);
        report.source = await page.evaluate(() => window.qa.outline());
      }
      await fs.writeFile(path.join(home, "edits.json"), JSON.stringify(report));
    }
  }
} finally {
  await browser.close();
  await server.close();
  await fs.rm(cacheDir, { recursive: true, force: true });
}
