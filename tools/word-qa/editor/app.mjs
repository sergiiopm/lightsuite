// Edits files in the real Windows app, on a desktop nobody sees, with mouse and keyboard.
//   node app.mjs <folder> <edit>...   <folder>/<file>/source.txt has the path of the original;
//   the app opens and saves <folder>/<file>/<edit>/<name>.docx, and <folder>/<file>/edits.json tells.
// The app is DOCLIGHT_EXE or target/debug/doclight.exe, see README.md. The clipboard is never used.
import fs from "node:fs/promises";
import path from "node:path";
import { place, tauri, until } from "../../../apps/doclight/src-tauri/tests/app/harness.mjs";

const [folder, ...wanted] = process.argv.slice(2);
const own = wanted.filter((edit) => ["app-copy", "app-copy-all"].includes(edit)).length > 0;
if (own && !wanted.every((edit) => edit.startsWith("app-copy"))) throw new Error("app-copy goes alone, because it needs a clipboard of its own");
const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, "target/debug/doclight.exe");
/** The same records as features.ts. */
const LIST = 'Full name,Amount,Extra\nLucía Ferrer,"1,234.50",one\nOwen Tate,20.00,\nMarc & Soler <SL>,,three\n';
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
  if (!at) return at;
  await t.page.mouse.click(at.x + 0.5, at.y, { clickCount: count });
  if (where !== "cell") return at;
  // A document of 300 pages may still be moving: look where the cursor went, and try again.
  const inCell = () => t.page.evaluate(() => {
    const node = getSelection().focusNode;
    return Boolean((node?.nodeType === 1 ? node : node?.parentElement)?.closest("td, th"));
  });
  for (let round = 0; round < 10 && !(await inCell()); round += 1) {
    await t.page.waitForTimeout(500);
    const place = await find(t.page, where, skip);
    await t.page.mouse.click(place.x + 0.5, place.y, { clickCount: count });
    await t.page.waitForTimeout(50);
  }
  if (!(await inCell())) throw new Error("the click did not reach the cell");
  return at;
};
/** Clicks on the first `selector` of the text, at a part of its width. */
const inside = async (t, selector, part) => {
  const place = () => t.page.evaluate(([view, wanted, share]) => {
    const node = document.querySelector(`${view} .dl-stage > .ProseMirror ${wanted}`);
    if (!node) return null;
    node.scrollIntoView({ block: "center" });
    const box = node.getClientRects()[0];
    return { x: box.left + box.width * share, y: box.top + box.height / 2, text: node.textContent };
  }, [VIEW, selector, part]);
  await place();
  await t.page.waitForTimeout(120);
  const at = await place();
  if (at) await t.page.mouse.click(at.x, at.y);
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

const typeInNew = async (t, name, right) => {
  const place = () => t.page.evaluate(() => {
    const node = getSelection().focusNode;
    const cell = (node.nodeType === 1 ? node : node.parentElement).closest("td, th");
    return cell && { row: [...cell.closest("table").querySelectorAll("tr")].indexOf(cell.closest("tr")), cell: cell.cellIndex };
  });
  if (!(await click(t, "cell"))) return null;
  await t.page.waitForTimeout(300);
  const from = await place();
  await command(t, name);
  await t.page.waitForTimeout(200);
  await t.page.keyboard.type("Nuevo");
  await t.page.waitForTimeout(100);
  const to = await place();
  if (!to || !right(from, to)) throw new Error(`typed in ${JSON.stringify(to)}, from ${JSON.stringify(from)}`);
  return {};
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
    await t.page.waitForTimeout(500);  // with 300 pages the commands take a moment to see the table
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
  "comment-delete": async (t) => {
    const at = await inside(t, ".dl-comment", 0.5);
    if (at) await command(t, "delete comment");
    return at;
  },
  /** A whole paragraph with a comment or a note, deleted with the keyboard: what hung from it goes too. */
  "text-delete": async (t) => {
    const at = await inside(t, "p:has(.dl-comment, .dl-note-ref)", 0.3);
    if (!at) return null;
    await t.page.keyboard.press("Home");
    await t.page.mouse.click(at.x, at.y, { clickCount: 3 });
    await t.page.keyboard.press("Delete");
    return at;
  },
  "note-delete": async (t) => {
    const refs = t.page.locator(`${VIEW} .dl-stage > .ProseMirror .dl-note-ref`);
    const before = await refs.count();
    const at = await inside(t, ".dl-note-ref", 2);
    // The mark is tiny: the caret goes right after it, as the arrow keys would.
    if (at) await t.page.evaluate((view) => {
      const range = document.createRange();
      range.setStartAfter(document.querySelector(`${view} .dl-stage > .ProseMirror .dl-note-ref`));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, VIEW);
    await t.page.waitForTimeout(50);
    for (let press = 0; at && press < 2 && (await refs.count()) === before; press += 1) await t.page.keyboard.press("Backspace");
    if (at && (await refs.count()) !== before - 1) throw new Error("the note was not deleted");
    return at;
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
  "page-break": async (t) => {
    const at = await click(t, "body");
    if (at) await t.page.keyboard.press("Control+Enter");
    return at;
  },
  /** Ctrl+C and Ctrl+V, in a clipboard that is not the user's. */
  copy: async (t) => {
    const at = await click(t, "body", 3);
    if (!at) return null;
    await t.page.keyboard.press("Control+c");
    await t.page.waitForTimeout(100);
    await t.page.keyboard.press("ArrowRight");
    await t.page.keyboard.press("End");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.press("Control+v");
    await t.page.waitForTimeout(200);
    return at;
  },
  /** The whole document into a new one, saved beside the first. */
  "copy-all": async (t, file, where) => {
    if (!(await click(t, "body"))) return null;
    await t.page.keyboard.press("Control+a");
    await t.page.waitForTimeout(500);
    await t.page.keyboard.press("Control+c");
    await t.page.waitForTimeout(1500);
    const name = await t.page.locator(".tab[aria-selected=true] .tab-name").textContent();
    // An empty file that is already there: the dialog to name one does not open in that window station.
    const other = path.join(path.dirname(file), "copy.docx");
    await fs.copyFile(path.join(where, "empty.docx"), other);
    await t.ask(`run ${path.resolve(other)}`);
    await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-name").textContent()) === "copy", "no empty document");
    await t.page.waitForTimeout(300);
    await t.page.locator(`${VIEW} .dl-stage > .ProseMirror`).click();
    await t.page.keyboard.press("Control+v");
    await t.page.waitForTimeout(2500);
    await t.page.keyboard.press("Control+s");
    await patient(async () => !(await t.page.locator(".tab[aria-selected=true] .tab-dot").count()), "the copy was not saved");
    await t.page.keyboard.press("Control+w");
    await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-name").textContent()) === name, "the copy did not close");
    return {};
  },
  f9: async (t) => {
    if (!(await click(t, "body"))) return null;
    await t.page.keyboard.press("F9");
    await t.page.waitForTimeout(1000);
    return (await t.page.locator(".tab[aria-selected=true] .tab-dot").count()) ? { expect: {} } : null;
  },
  /** Writes something, saves, and makes a PDF of the same. */
  pdf: async (t, file) => {
    const at = await click(t, "body");
    if (!at) return null;
    await t.page.keyboard.type("QQ");
    await t.page.keyboard.press("Control+s");
    await patient(async () => !(await t.page.locator(".tab[aria-selected=true] .tab-dot").count()), "it was not saved");
    const pdf = path.join(path.dirname(file), "ours.pdf");
    await command(t, "export to pdf");
    // It asks first when the file has something that is not drawn or a font that is not here.
    await t.page.getByRole("button", { name: "Create the PDF anyway" }).click({ timeout: 1500 }).catch(() => {});
    await until(async () => (await t.ask(`answer ${pdf}`)) === "ok", "no file dialog");
    await patient(() => fs.stat(pdf).then(({ size }) => size > 0, () => false), "no PDF");
    await t.page.waitForTimeout(500);
    return at;
  },
  /** The text goes to the row or the column just added, without a click. */
  "row-type": (t) => typeInNew(t, "row below", (from, to) => to.row === from.row + 1 && to.cell === 0),
  "col-type": (t) => typeInNew(t, "column to the right", (from, to) => to.row === 0 && to.cell === from.cell + 1),
  /** Next to the card of a comment or a change, in a small window and in the usual one. */
  card: async (t) => {
    const usual = await t.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    let count = 0;
    for (const [width, height] of [[820, 600], [1180, 860]]) {
      await t.page.setViewportSize({ width, height });
      await t.page.waitForTimeout(400);
      const at = await inside(t, ":is(.dl-comment, .dl-ins)", 0.5);
      if (!at) {
        await t.page.setViewportSize(usual);
        return null;
      }
      await t.page.waitForTimeout(700);
      const hidden = await t.page.evaluate(() => {
        const node = getSelection().focusNode;
        const block = (node.nodeType === 1 ? node : node.parentElement).closest("p, h1, h2, h3");
        const range = document.createRange();
        range.selectNodeContents(block);
        return [...range.getClientRects()].filter((box) => box.width > 2 && box.top > 0 && box.bottom < innerHeight).flatMap((box) =>
          [0.02, 0.5, 0.98].map((part) => document.elementFromPoint(box.left + box.width * part, (box.top + box.bottom) / 2)))
          .filter((over) => over?.closest(".fx-note, .notice, .fx-margin")).length;
      });
      await t.page.screenshot({ path: path.join(t.folder, `card-${width}.png`) });
      if (hidden) throw new Error(`a card covers the text at ${width} px`);
      await t.page.keyboard.type(MARK);
      count += 1;
    }
    await t.page.setViewportSize(usual);
    return { count };
  },
  /** What Word puts in the clipboard, given to the app as the browser gives it. */
  paste: async (t, file, where) => {
    const at = await click(t, "body");
    await t.page.keyboard.press("Control+End");
    await t.page.keyboard.press("Enter");
    const html = await fs.readFile(path.join(where, "clip.html"), "utf8");
    const rtf = await fs.readFile(path.join(where, "clip.rtf"), "latin1");
    await t.page.evaluate(([view, text, rich]) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/html", text);
      clipboardData.setData("text/rtf", rich);
      document.querySelector(`${view} .dl-stage > .ProseMirror`).dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, [VIEW, html, rtf]);
    await t.page.waitForTimeout(1500);  // the pictures arrive one by one
    return at;
  },
  /** Fields from the panel, then both results. */
  merge: async (t, file) => {
    const folder = path.dirname(file);
    if (!(await click(t, "body"))) return null;
    await command(t, "mail merge");
    await t.page.locator(".fx-stack input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(LIST) });
    await t.page.getByText("3 rows").waitFor();
    await click(t, "body");
    await t.page.keyboard.press("End");
    for (const column of ["Full name", "Amount", "Extra"]) {
      await t.page.keyboard.type(" ");
      await t.page.locator(".fx-fields button", { hasText: column }).click();
    }
    await t.page.keyboard.press("Control+s");
    await patient(async () => !(await t.page.locator(".tab[aria-selected=true] .tab-dot").count()), "the letter was not saved");
    await t.page.getByLabel("Result").selectOption("many");
    const letters = path.join(folder, "letters");
    await fs.mkdir(letters);
    await t.page.getByRole("button", { name: "Save files" }).click();
    await until(async () => (await t.ask(`answer ${letters}`)) === "ok", "no folder dialog");
    await t.page.getByText("3 files saved").waitFor({ timeout: 120_000 });
    await t.page.getByLabel("Result").selectOption("one");
    await t.page.getByRole("button", { name: "Create document" }).click();
    await patient(async () => /merged/.test(await t.page.locator(".tab[aria-selected=true] .tab-name").textContent()), "no merged document");
    await t.page.waitForTimeout(500);
    await t.page.keyboard.press("Control+s");
    const together = path.join(folder, "together.docx");
    await until(async () => (await t.ask(`answer ${together}`)) === "ok", "no file dialog");
    await patient(async () => !(await t.page.locator(".tab[aria-selected=true] .tab-dot").count()), "the merged document was not saved");
    await t.page.keyboard.press("Control+w");
    await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-name").textContent()) === path.basename(file, ".docx"), "the merged document did not close");
    await t.page.locator(".fx-stack").waitFor({ timeout: 2000 }).catch(() => {});
    return {};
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

/** WebView2 may take long to end on a busy PC, and the next app needs its folder. */
const stop = async (t, data) => {
  await t.stop().catch(() => {});
  await patient(() => fs.rm(path.join(data, "EBWebView/lockfile"), { force: true }).then(() => true, () => false), "WebView2 did not end");
};

const files = (await fs.readdir(folder)).sort();

/** One app takes files until none is left. */
async function work() {
  let home = files.shift();
  if (!home) return;
  const mine = await place(exe);
  let t;
  const begin = async () => {
    t = await mine.start([], own ? { DOCLIGHT_OWN_CLIPBOARD: "1" } : {});
    t.page.setDefaultTimeout(8000);
    await t.page.waitForSelector(`${VIEW} .dl-sheet`, { timeout: 30000 });
    if ((await t.page.evaluate(() => localStorage.getItem("doclight.language"))) === "en") return;
    await t.page.evaluate(() => localStorage.setItem("doclight.language", "en"));
    await t.page.waitForTimeout(1500);  // it reaches the disk a moment later
    await stop(t, mine.data);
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
        t.folder = path.dirname(file);
        const target = await EDITS[edit.replace("app-", "")](t, file, where);
        if (target && !edit.endsWith("save-as") && !edit.endsWith("merge") && !["app-copy-all", "app-pdf"].includes(edit)) {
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
        await stop(t, mine.data);
        await fs.rm(path.join(mine.data, "recovery"), { recursive: true, force: true });
        await begin();
        listen();
      }
    }
    await fs.writeFile(path.join(where, "edits.json"), JSON.stringify(report));
  }
  await stop(t, mine.data);
  await mine.clean();
}

await Promise.all(Array.from({ length: Number(process.env.QA_JOBS) || 3 }, work));
