/**
 * The whole app as it ships: the real interface on the real native side.
 *
 *   npx tauri build --no-bundle
 *   cargo build --example hidden        from src-tauri
 *   node src-tauri/tests/app/shell.mjs  from apps/doclight
 */
import assert from "node:assert/strict";
import { cp, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { corpus, place, run, tauri, until, alive } from "./harness.mjs";

/** `--debug` for what `npx tauri build --debug --no-bundle` makes, which builds sooner. */
const exe = path.join(tauri, `target/${process.argv.includes("--debug") ? "debug" : "release"}/doclight.exe`);
const only = process.argv.find((argument) => /^(files|window|clipboard)$/.test(argument));
const SHEET = ".scroll:not(.is-hidden) .dl-sheet";

/** The app with the first page on screen, and what the tests do with it. */
async function open(at, files, more) {
  const app = await at.start(files, more);
  const { page, ask } = app;
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  // Tauri also reads the message that carries dropped files, and complains.
  page.on("console", (message) => message.type() === "error" && !message.text().startsWith("JSON error") && errors.push(message.text()));
  page.setDefaultTimeout(8000);
  await page.waitForSelector(SHEET, { timeout: 20_000 });
  const text = page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror");
  return {
    ...app,
    errors,
    text,
    tab: () => page.locator(".tab[aria-selected=true] .tab-name").textContent(),
    tabs: () => page.locator(".tab").count(),
    dirty: () => page.locator(".tab[aria-selected=true] .tab-dot").count().then(Boolean),
    /** Answers the file dialog of Windows. */
    answer: (file) => until(async () => (await ask(`answer ${file}`)) === "ok", "no file dialog"),
    command: async (name) => {
      await page.keyboard.press("Control+k");
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
    },
  };
}
const isTab = (t, name) => until(async () => (await t.tab()) === name, `the tab is not ${name}`);
const isClean = (t) => until(async () => !(await t.dirty()), "still unsaved");

async function files() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("Propuesta año.docx"));
  await cp(path.join(corpus, "50-contract-es.docx"), at.file("contract.docx"));
  await writeFile(at.file("notes.md"), "# Notes\n\nSome text\n");
  const first = await open(at, [at.file("Propuesta año.docx")]);
  const failed = await run("files", {
    async "starts with a file, saves it and opens it again"(t) {
      await isTab(t, "Propuesta año");
      assert.equal(await t.page.locator(`${SHEET}, .ProseMirror img`).first().isVisible(), true);
      const before = (await stat(at.file("Propuesta año.docx"))).size;
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Añadido 日本 ");
      assert(await t.dirty());
      await t.page.keyboard.press("Control+s");
      await isClean(t);
      assert.notEqual((await stat(at.file("Propuesta año.docx"))).size, before);
      await t.page.keyboard.press("Control+w");
      await until(async () => (await t.tab()) !== "Propuesta año", "not closed");
      await t.page.keyboard.press("Control+o");
      await t.answer(at.file("Propuesta año.docx"));
      await isTab(t, "Propuesta año");
      assert((await t.text.textContent()).includes("Añadido 日本"));
    },
    async "shows the images of the document"(t) {
      const sizes = await t.text.locator("img[src]").evaluateAll((all) => all.map((image) => image.naturalWidth));
      assert(sizes.length > 0 && sizes.every((width) => width > 0), JSON.stringify(sizes));
    },
    async "saves a new document with a name"(t) {
      await t.page.keyboard.press("Control+n");
      await until(async () => (await t.tabs()) === 2, "no new tab");
      await t.page.keyboard.type("Hola mundo");
      await t.page.keyboard.press("Control+s");
      await t.answer(at.file("carta.docx"));
      await isTab(t, "carta");
      assert((await readFile(at.file("carta.docx"))).subarray(0, 2).equals(Buffer.from("PK")));
    },
    async "takes the files of a second launch"(t) {
      assert.equal(await t.ask(`run ${at.file("contract.docx")}`), "true");
      await isTab(t, "contract");
    },
    async "opens files dropped on the window"(t) {
      const devtools = await t.page.context().newCDPSession(t.page);
      const data = { items: [], files: [at.file("notes.md")], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) await devtools.send("Input.dispatchDragEvent", { type, x: 500, y: 400, data });
      await isTab(t, "notes.md").catch(() => isTab(t, "notes"));
    },
    async "offers to reload a file that changed outside"(t) {
      await cp(path.join(corpus, "01-runs-es.docx"), at.file("contract.docx"));
      await t.ask(`run ${at.file("contract.docx")}`);
      await isTab(t, "contract");
      const before = await t.text.textContent();
      await t.page.locator(".notice button, .notices button").first().click();
      await until(async () => (await t.text.textContent()) !== before, "not read again");
    },
    async "nothing failed in the page"(t) {
      assert.deepEqual(t.errors, []);
    },
  }, first);
  await at.clean();
  return failed;
}

async function output() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("doc.docx"));
  const failed = await run("window", {
    async "exports a PDF"(t) {
      await t.command("PDF");
      await t.answer(at.file("out.pdf"));
      await until(() => stat(at.file("out.pdf")).then(({ size }) => size > 10_000, () => false), "no PDF");
      const pdf = (await readFile(at.file("out.pdf"))).toString("latin1");
      const boxes = [...pdf.matchAll(/\/MediaBox ?\[([^\]]+)\]/g)].map((match) => match[1]);
      console.log("  pages:", boxes.length, [...new Set(boxes)]);
      const reference = JSON.parse(await readFile(path.join(corpus, "../reference/51-proposal-en.json"), "utf8"));
      assert.equal(boxes.length, reference.pages);
    },
    async "opens the print dialog"(t) {
      const address = `http://127.0.0.1:${t.port}/json`;
      const dialog = async () => (await (await fetch(address)).json()).find(({ url }) => url.startsWith("edge://print"));
      void t.page.keyboard.press("Control+p").catch(() => {});
      await until(dialog, "no dialog");
      // The page must stay as `@media print` needs it until the dialog closes.
      const free = t.page.evaluate(() => true);
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      assert.equal(await Promise.race([free, wait(1500)]), undefined);
      const socket = new WebSocket((await dialog()).webSocketDebuggerUrl);
      await new Promise((resolve) => (socket.onopen = resolve));
      const cancel = `(function find(root) {
        for (const e of root.querySelectorAll("*")) {
          if (e.matches("fluent-button.cancel")) return e.click(), true;
          if (e.shadowRoot && find(e.shadowRoot)) return true;
        }
      })(document)`;
      socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: cancel } }));
      assert.equal(await Promise.race([free, wait(5000)]), true);
      await t.page.locator(".window-buttons").waitFor();
    },
    async "answers to the window buttons"(t) {
      const button = await t.page.locator(".window-buttons button").nth(1).boundingBox();
      const scale = await t.page.evaluate(() => {
        // Windows sees at once that the mouse is not really there, so the state lasts little.
        const states = (window.states = []);
        const button = document.querySelectorAll(".window-buttons button")[1];
        new MutationObserver(() => states.push(button.dataset.state)).observe(button, { attributeFilter: ["data-state"] });
        return devicePixelRatio;
      });
      const [hit, , , w, h] = (await t.ask("button hover")).split(" ").map(Number);
      assert.deepEqual([hit, w, h], [9, Math.round(button.width * scale), Math.round(button.height * scale)]);
      await until(() => t.page.evaluate(() => window.states.includes("hover")), "no hover");
      await t.ask("button press");
      await t.ask("button release");
      await until(async () => (await t.ask("window")).endsWith("true true"), "not maximized");
      await t.ask("button leave");
      await t.page.locator(".window-buttons button").nth(1).evaluate((element) => element.click());
      await until(async () => (await t.ask("window")).endsWith("true false"), "not restored");
    },
    async "recovers unsaved work after a crash"(t) {
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sin guardar ");
      const { readdir } = await import("node:fs/promises");
      await until(async () => (await readdir(path.join(at.data, "recovery")).catch(() => [])).length > 0, "no snapshot");
      await t.stop();
      const next = await open(at);
      await next.page.locator("dialog[open] button").last().click();
      await isTab(next, "doc");
      assert((await next.text.textContent()).includes("Sin guardar") && (await next.dirty()));
      return next;
    },
    async "asks before closing with changes"(t) {
      await t.page.locator(".window-buttons button").last().click();
      await t.page.locator("dialog[open]").waitFor();
      assert(alive(t.pid));
      await t.page.locator("dialog[open] button").last().click();
      await until(() => !alive(t.pid), "still open");
    },
  }, await open(at, [at.file("doc.docx")]));
  await at.clean();
  return failed;
}

async function clipboard() {
  const at = await place(exe);
  const failed = await run("clipboard", {
    async "copies and pastes"(t) {
      await t.page.keyboard.type("uno dos");
      await t.page.keyboard.press("Control+Shift+ArrowLeft");
      await t.page.keyboard.press("Control+b");
      await t.page.keyboard.press("Control+c");
      await t.page.keyboard.press("End");
      await t.page.keyboard.press("Control+v");
      await until(async () => (await t.text.textContent()).includes("uno dosdos"), "not pasted by keyboard");
      // The menu reads the clipboard through the page, which needs a permission.
      const box = await t.text.locator("p").first().boundingBox();
      await t.page.mouse.click(box.x + 5, box.y + box.height / 2, { button: "right" });
      await t.page.locator(".ui-pop:popover-open [role=menuitem]").nth(3).click();
      await new Promise((resolve) => setTimeout(resolve, 800));
      const content = await t.text.textContent();
      console.log("  by menu:", content, await t.page.evaluate(() => navigator.permissions.query({ name: "clipboard-read" }).then((p) => p.state)));
      assert.equal(content.match(/dos/g).length, 3);
    },
  }, await open(at, [], { DOCLIGHT_OWN_CLIPBOARD: "1" }));
  await at.clean();
  return failed;
}

const failed = (await Promise.all(Object.entries({ files, window: output, clipboard }).map(([name, group]) => (!only || only === name ? group() : 0)))).reduce((a, b) => a + b);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
