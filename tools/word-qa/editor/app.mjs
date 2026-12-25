// Edits files in the real Windows app, on a desktop nobody sees, with mouse and keyboard.
//   node app.mjs <folder> <edit>...   <folder>/<file>/source.txt has the path of the original;
//   the app opens and saves <folder>/<file>/<edit>/<name>.docx, and <folder>/<file>/edits.json tells.
// The app is DOCLIGHT_EXE or target/debug/doclight.exe, see README.md. The clipboard is never used.
import fs from "node:fs/promises";
import path from "node:path";
import { place, tauri, until } from "../../../apps/doclight/src-tauri/tests/app/harness.mjs";

const [folder, ...wanted] = process.argv.slice(2);
const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, "target/debug/doclight.exe");
const MARK = "\ue000";
const VIEW = ".scroll:not(.is-hidden)";

/** A word in the middle of a paragraph as a person would pick it, with its place on the screen. */
const find = (page, where, skip = 0) => page.evaluate(([view, kind, before]) => {
  let left = before;
  const body = document.querySelector(`${view} .dl-stage > .ProseMirror`);
  const blocks = [...body.querySelectorAll(kind === "cell" ? "td p, th p" : ":scope > *")]
    .filter((node) => /^(P|H\d)$/.test(node.tagName) && !node.querySelector("a, .dl-ins, .dl-del"));
  for (const minimum of kind === "cell" ? [3] : [25, 3]) {
    for (const block of blocks) {
      const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        if (node.data.length < minimum || node.parentElement.closest("[contenteditable=false], .dl-field")) continue;
        const words = [...node.data.matchAll(/[\p{L}\p{N}]{3,}/gu)];
        const word = words[Math.floor(words.length / 2)];
        if (!word) continue;
        if (left > 0) {
          left -= 1;
          break;  // the next paragraph
        }
        block.scrollIntoView({ block: "center" });
        const range = document.createRange();
        range.setStart(node, word.index + 1);
        range.setEnd(node, word.index + 2);
        const box = range.getBoundingClientRect();
        return { x: box.left, y: box.top + box.height / 2, text: word[0] };
      }
    }
  }
  return null;
}, [VIEW, where, skip]);

const click = async (t, where, count = 1, skip = 0) => {
  await find(t.page, where, skip);
  await t.page.waitForTimeout(120);  // the scroll may lay out more pages
  const at = await find(t.page, where, skip);
  if (at) await t.page.mouse.click(at.x + 0.5, at.y, { clickCount: count });
  return at;
};
const type = async (t, where) => {
  const at = await click(t, where);
  if (at) await t.page.keyboard.type(MARK);
  return at;
};
const command = async (t, name) => {
  await t.page.keyboard.press("Control+k");
  await t.page.keyboard.type(name);
  const first = t.page.locator("#palette-list [role=option]").first();
  const text = await first.innerText({ timeout: 3000 });
  if (!text.toLowerCase().includes(name)) throw new Error(`the palette has no "${name}", it offers "${text}"`);
  await t.page.keyboard.press("Enter");
};
const dialog = async (t) => {
  await t.page.locator("dialog[open]").waitFor();
  return t.page.locator("dialog[open]");
};
const accept = async (t, box) => {
  await box.locator("button[type=submit]").click();
  await box.waitFor({ state: "detached" });
};

const EDITS = {
  none: async () => ({}),
  type: (t) => type(t, "body"),
  cell: (t) => type(t, "cell"),
  undo: async (t) => {
    const at = await type(t, "body");
    if (at) await t.page.keyboard.press("Control+z");
    return at;
  },
  bold: async (t) => {
    const at = await click(t, "body", 2);
    if (at) await t.page.keyboard.press("Control+b");
    return at;
  },
  enter: async (t) => {
    // A content control of plain text takes no Enter, so the next paragraph gets it.
    for (let skip = 0; skip < 4; skip += 1) {
      const at = await click(t, "body", 1, skip);
      if (!at) return null;
      await t.page.keyboard.press("Enter");
      await t.page.waitForTimeout(100);
      if (await t.page.locator(".tab[aria-selected=true] .tab-dot").count()) return at;
    }
    throw new Error("Enter did nothing in four paragraphs");
  },
  /** Double click on the first header or footer with words, as in Word. */
  header: async (t) => {
    const look = () => t.page.evaluate((view) => {
      const story = [...document.querySelectorAll(`${view} .dl-story:is([data-kind=header], [data-kind=footer])`)].find((node) => /\p{L}{3,}/u.test(node.textContent));
      if (!story) return null;
      story.scrollIntoView({ block: "center" });
      const { left, top, height } = story.getBoundingClientRect();
      return { x: left + 30, y: top + height / 2 };
    }, VIEW);
    // Only the pages in sight are drawn, and the first may be a cover.
    let at = await look();
    for (let step = 0; !at && step < 8; step += 1) {
      await t.page.evaluate((view) => document.querySelector(view).scrollBy({ top: 700, behavior: "instant" }), VIEW);
      await t.page.waitForTimeout(150);
      at = await look();
    }
    if (!at) return null;
    await t.page.waitForTimeout(150);
    at = await look();
    await t.page.mouse.dblclick(at.x, at.y);
    await t.page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await t.page.keyboard.type(MARK);
    await t.page.keyboard.press("Escape");
    return {};
  },
  "row-insert": async (t) => {
    const at = await click(t, "cell");
    if (at) await command(t, "row below");
    return at;
  },
  setup: async (t) => {
    if (!(await click(t, "body"))) return null;
    await command(t, "page setup");
    const box = await dialog(t);
    await box.locator("select").filter({ has: t.page.locator("option", { hasText: "Landscape" }) }).selectOption({ label: "Landscape" });
    await box.locator("select").filter({ has: t.page.locator("option", { hasText: "Whole document" }) }).selectOption({ label: "Whole document" });
    await accept(t, box);
    return {};
  },
  toc: async (t) => {
    if (!(await click(t, "body"))) return null;
    await t.page.keyboard.press("Home");
    await command(t, "table of contents");
    const box = await dialog(t);
    if (await box.locator("button[type=submit]").isDisabled()) {
      await t.page.keyboard.press("Escape");
      return null;
    }
    await accept(t, box);
    await t.page.waitForTimeout(700);  // the numbers settle once the pages do
    return { expect: { tables: 1 } };
  },
  "save-as": async (t, file) => {
    if (!(await type(t, "body"))) return null;
    const other = path.join(path.dirname(file), "copy.docx");
    await t.page.keyboard.press("Control+Shift+s");
    await until(async () => (await t.ask(`answer ${other}`)) === "ok", "no file dialog");
    await until(() => fs.stat(other).then(() => true, () => false), "no copy");
    return {};
  },
};

/** `until` for what takes longer in a file of 300 pages. */
const patient = async (check, message) => {
  for (let round = 0; round < 5; round += 1) if (await until(check, message).then(() => true, () => false)) return;
  await until(check, message);
};

const files = (await fs.readdir(folder)).sort();

/** One app takes files until none is left. */
async function work() {
  let home = files.shift();
  if (!home) return;
  const mine = await place(exe);
  let t;
  const begin = async () => {
    t = await mine.start();
    t.page.setDefaultTimeout(8000);
    await t.page.waitForSelector(`${VIEW} .dl-sheet`, { timeout: 30000 });
    if ((await t.page.evaluate(() => localStorage.getItem("doclight.language"))) === "en") return;
    await t.page.evaluate(() => localStorage.setItem("doclight.language", "en"));
    await t.page.waitForTimeout(1500);  // it reaches the disk a moment later
    await t.stop();
    await begin();
  };
  await begin();
  let errors = [];
  const listen = () => t.page.on("pageerror", (error) => errors.push(error.message));
  listen();
  for (; home; home = files.shift()) {
    const where = path.join(folder, home);
    const original = (await fs.readFile(path.join(where, "source.txt"), "utf8")).trim();
    const name = path.basename(original, ".docx");
    const report = {};
    for (const edit of wanted) {
      errors = [];
      const file = path.join(where, edit, `${name}.docx`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.copyFile(original, file);
      try {
        await t.ask(`run ${path.resolve(file)}`);
        await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-name").textContent()) === name, "the file did not open");
        await t.page.locator(`${VIEW} .dl-stage > .ProseMirror > *`).first().waitFor();
        const target = await EDITS[edit.replace("app-", "")](t, file);
        if (target && !edit.endsWith("save-as")) {
          await t.page.keyboard.press("Control+s");
          await patient(async () => !(await t.page.locator(".tab[aria-selected=true] .tab-dot").count()), "it was not saved");
          await t.page.waitForTimeout(150);
        }
        report[edit] = { target, errors };
        await t.page.keyboard.press("Control+w");
        await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-name").textContent().catch(() => "")) !== name, "the file did not close");
      } catch (error) {
        const seen = await t.page.locator("dialog[open], .notice").allInnerTexts().catch(() => []);
        report[edit] = { target: null, errors: [...errors, String(error.message ?? error).split("\n")[0], ...seen.map((text) => text.replace(/\s+/g, " "))] };
        await t.page.screenshot({ path: path.join(where, edit, "failed.png") }).catch(() => {});
        // Start clean: whatever is open would spoil the next file.
        await t.stop().catch(() => {});
        await fs.rm(path.join(mine.data, "recovery"), { recursive: true, force: true });
        await begin();
        listen();
      }
    }
    await fs.writeFile(path.join(where, "edits.json"), JSON.stringify(report));
  }
  await t.stop();
  await mine.clean();
}

await Promise.all(Array.from({ length: Number(process.env.QA_JOBS) || 3 }, work));
