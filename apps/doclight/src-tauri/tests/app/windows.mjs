/**
 * Documents in several windows of the whole app, where each window is a page of the same browser:
 *
 *   node src-tauri/tests/app/windows.mjs [move|crash|many]     from apps/doclight, after what `shell.mjs` asks for
 */
import assert from "node:assert/strict";
import { cp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { alive, corpus, place, run, tauri, until } from "./harness.mjs";

const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, `target/${process.argv.includes("--debug") ? "debug" : "release"}/doclight.exe`);
const only = process.argv.find((argument) => /^(move|crash|many)$/.test(argument));
const SHEET = ".scroll:not(.is-hidden) .dl-sheet";
const NEW = /^(Mover a una ventana nueva|Move to a new window)/;
const OTHER = /^(Mover a la otra ventana|Move to the other window)/;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One window, by its page. */
function driver(page) {
  page.setDefaultTimeout(8000);
  const text = page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror");
  const tabs = () => page.locator(".tab-name").allTextContents();
  return {
    page, text, tabs,
    has: async (words) => (await text.textContent()).includes(words),
    dirty: () => page.locator(".tab[aria-selected=true] .tab-dot").count().then(Boolean),
    isTab: (name) => until(async () => (await page.locator(".tab[aria-selected=true] .tab-name").textContent()) === name, `the tab is not ${name}`),
    isClean: () => until(async () => !(await page.locator(".tab[aria-selected=true] .tab-dot").count()), "still unsaved"),
    async write(words) {
      await text.locator("p").first().click();
      await page.keyboard.press("Home");
      await page.keyboard.type(words);
    },
    async menu(name, item) {
      await page.locator(".tab", { hasText: name }).click({ button: "right" });
      const items = page.locator(".ui-pop:popover-open [role=menuitem]");
      await items.filter({ hasText: item }).click().catch(async () => assert.fail(`${item} is not in the menu of ${name}: ${(await items.allTextContents()).join(", ")}`));
    },
  };
}

const errors = [];
const watch = (page) => {
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && !message.text().startsWith("JSON error") && errors.push(message.text()));
};

async function open(at, files, more) {
  const app = await at.start(files, more);
  watch(app.page);
  app.page.context().on("page", watch);
  await app.page.waitForSelector(SHEET, { timeout: 20_000 });
  const pages = () => app.page.context().pages();
  return {
    ...app, ...driver(app.page), pages,
    /** Does something that opens a window, and gives its page once it shows a document. */
    async opens(act) {
      const before = new Set(pages());
      const start = Date.now();
      await act();
      await until(() => pages().some((page) => !before.has(page)), "no other window");
      const page = pages().find((one) => !before.has(one));
      await page.waitForSelector(SHEET, { timeout: 20_000 });
      console.log("  ms until its page is there:", Date.now() - start);
      return driver(page);
    },
    /** Place, visibility and whether it is maximized. */
    async at(title) {
      const [x, y, width, height, shown, maximized] = (await app.ask(`in ${title}|window`)).split(" ");
      return { x: +x, y: +y, width: +width, height: +height, shown: shown === "true", maximized: maximized === "true" };
    },
    windows: async () => (await app.ask("windows")).split("|").filter((one) => one.startsWith("Tauri Window")).length,
  };
}
const snapshots = (at) => readdir(path.join(at.data, "recovery")).then((names) => names.filter((name) => name.endsWith(".json")), () => []);

async function move() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("uno.docx"));
  await cp(path.join(corpus, "50-contract-es.docx"), at.file("dos.docx"));
  await writeFile(at.file("notas.md"), "# Notas\n\nUn texto\n");
  let other;
  const failed = await run("move", {
    async "a document goes to a new window, with what is not saved"(t) {
      await until(async () => (await t.tabs()).length === 2, "not both are open");
      await t.isTab("dos");
      await t.write("Sin guardar ");
      other = await t.opens(() => t.menu("dos", NEW));
      await other.isTab("dos");
      assert(await other.has("Sin guardar ") && await other.dirty());
      assert.deepEqual(await t.tabs(), ["uno"]);
      // Its images and its file are still there for it.
      await until(async () => (await t.windows()) === 2, "it is not on the screen");
      const [here, there] = [await t.at("uno"), await t.at("dos")];
      assert(there.shown && there.x > here.x && there.y > here.y && there.width === here.width && there.height === here.height, JSON.stringify([here, there]));
      await other.page.keyboard.press("Control+z");
      await until(async () => !(await other.has("Sin guardar ")), "not undone");
      await other.page.keyboard.press("Control+y");
      const before = (await stat(at.file("dos.docx"))).mtimeMs;
      await other.page.keyboard.press("Control+s");
      await other.isClean();
      assert.notEqual((await stat(at.file("dos.docx"))).mtimeMs, before);
    },
    async "each window is told only of its files"(t) {
      await wait(2500);
      await cp(path.join(corpus, "01-runs-es.docx"), at.file("dos.docx"));
      const changed = (one) => one.page.locator(".notice", { hasText: /ha cambiado este archivo|changed this file/ });
      await changed(other).waitFor({ timeout: 10_000 });
      assert.equal(await changed(t).count(), 0);
      await changed(other).locator("button").first().click();
      await until(async () => !(await other.has("Sin guardar ")), "not read again");
    },
    async "a file is open in one window only"(t) {
      assert.equal(await t.ask(`run ${at.file("dos.docx")}`), "true");
      assert.equal(await t.ask(`run ${at.file("uno.docx")}`), "true");
      await wait(500);
      assert.deepEqual([await t.tabs(), await other.tabs()], [["uno"], ["dos"]]);
    },
    async "files dropped on a window open there"(t) {
      const devtools = await other.page.context().newCDPSession(other.page);
      const data = { items: [], files: [at.file("notas.md")], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) await devtools.send("Input.dispatchDragEvent", { type, x: 500, y: 400, data });
      await until(async () => (await other.tabs()).length === 2, "not open");
      assert.deepEqual(await t.tabs(), ["uno"]);
    },
    async "makes a PDF in the second window"(t) {
      await other.page.locator(".tab", { hasText: "dos" }).click();
      await other.page.keyboard.press("Control+k");
      await other.page.keyboard.type("PDF");
      await other.page.keyboard.press("Enter");
      await until(async () => (await t.ask(`answer ${at.file("dos.pdf")}`)) === "ok", "no file dialog");
      await other.page.locator(".notice", { hasText: "dos.pdf" }).waitFor();
      assert((await stat(at.file("dos.pdf"))).size > 1000);
    },
    async "goes to the other window and back, also a text file"(t) {
      await other.menu("notas", OTHER);
      await t.isTab("notas.md");
      await t.write("Aquí ");
      await t.menu("notas", OTHER);
      await other.isTab("notas.md");
      assert(await other.has("Aquí ") && await other.dirty());
      await other.page.keyboard.press("Control+s");
      await other.isClean();
      assert((await readFile(at.file("notas.md"), "utf8")).includes("Aquí "));
    },
    async "asks for its own changes, and closes alone"(t) {
      await t.write("Aquí tampoco ");
      await other.write("Más ");
      await t.ask("in notas|close");
      await other.page.locator("dialog[open]").waitFor();
      assert.equal(await t.page.locator("dialog[open]").count(), 0);
      await other.page.keyboard.press("Escape");
      assert.equal(await t.windows(), 2);
      await t.ask("in notas|close");
      await other.page.locator("dialog[open] button").first().click();
      await until(async () => (await t.windows()) === 1, "still there");
      assert(alive(t.pid) && await t.dirty() && await t.has("Aquí tampoco "));
      assert(!(await readFile(at.file("notas.md"), "utf8")).includes("Más "));
      await until(() => t.pages().length === 1, "its page goes on");
    },
    async "the last document of a window takes its window away"(t) {
      await t.ask(`run ${at.file("dos.docx")}`);
      await t.isTab("dos");
      const next = await t.opens(() => t.menu("dos", NEW));
      await next.write("Vuelve ");
      await next.menu("dos", OTHER);
      await t.isTab("dos");
      assert(await t.has("Vuelve ") && await t.dirty());
      await until(async () => (await t.windows()) === 1, "it stays empty");
      assert.deepEqual(await t.tabs(), ["uno", "dos"]);
    },
    async "nothing failed in the pages"() {
      assert.deepEqual(errors, []);
    },
    async "the window of the start can go, and the other is the app"(t) {
      const next = await t.opens(() => t.menu("dos", NEW));
      await t.ask("in uno|close");
      await t.page.locator("dialog[open] button").first().click();
      await until(async () => (await t.windows()) === 1, "still there");
      assert(alive(t.pid) && await next.has("Vuelve "));
      // What is opened later goes to the one that is left.
      await t.ask(`run ${at.file("uno.docx")}`);
      await next.isTab("uno");
      await next.page.keyboard.press("Control+w");
      await next.isTab("dos");
      await next.page.keyboard.press("Control+s");
      await next.isClean();
      await t.ask("in dos|close");
      await until(() => !alive(t.pid), "the app stays without a window");
      assert.deepEqual(await snapshots(at), []);
    },
  }, await open(at, [at.file("uno.docx")], { later: [at.file("dos.docx")] }));
  await at.clean();
  return failed;
}

/** A page dies, and then the browser of all. Nothing that was written is lost, and the window that is well does not notice. */
async function crash() {
  const at = await place(exe);
  for (const name of ["uno.docx", "dos.docx"]) await cp(path.join(corpus, "50-contract-es.docx"), at.file(name));
  const failed = await run("crash", {
    async "a page that dies offers its text again, and the other goes on"(t) {
      await until(async () => (await t.tabs()).length === 2, "not both are open");
      await t.write("En la segunda ");
      const other = await t.opens(() => t.menu("dos", NEW));
      await t.write("En la primera ");
      await until(async () => (await snapshots(at)).length === 2, "no recovery copies");
      void (await other.page.context().newCDPSession(other.page)).send("Page.crash").catch(() => {});
      await wait(1500);
      // On a busy PC the one that died takes a while to be back.
      let pages;
      await until(async () => (pages = (await t.connect()).context().pages().map(driver)).length === 2, "the page that died is not back");
      const asks = await Promise.all(pages.map(({ page }) => page.locator("dialog[open]").waitFor({ timeout: 8000 }).then(() => true, () => false)));
      assert.deepEqual([...asks].sort(), [false, true]);
      const [dead, well] = [pages[asks.indexOf(true)], pages[asks.indexOf(false)]];
      await dead.page.locator("dialog[open] button").last().click();
      await until(async () => (await dead.page.locator(".ProseMirror").allTextContents()).some((text) => text.includes("En la segunda ")), "the text is lost");
      assert(await well.has("En la primera ") && await well.dirty());
      assert(alive(t.pid));
    },
    async "the app ends at once, and what was in both windows is offered in the next one"(t) {
      await until(async () => (await snapshots(at)).length === 2, "no recovery copies");
      process.kill(t.pid);
      await t.stop();
      const next = await open(at);
      await next.page.locator("dialog[open] button").last().click();
      await until(async () => (await next.tabs()).length === 2, "not both are open");
      const texts = await next.page.locator(".ProseMirror").allTextContents();
      for (const words of ["En la primera ", "En la segunda "]) assert(texts.some((text) => text.includes(words)), words);
      assert.equal(await next.windows(), 1);
      return next;
    },
  }, await open(at, [at.file("uno.docx")], { later: [at.file("dos.docx")] }));
  await at.clean();
  return failed;
}

/** Several at once, and how much each window costs. */
async function many() {
  const at = await place(exe);
  const names = ["uno", "dos", "tres", "cuatro"];
  for (const name of names) await cp(path.join(corpus, "52-long-report-es.docx"), at.file(`${name}.docx`));
  const failed = await run("many", {
    async "each document in its window, sent without waiting"(t) {
      await until(async () => (await t.tabs()).length === 4, "not all are open");
      const memory = async () => Number((await t.ask("memory")).split(" ")[2]);
      const before = await memory();
      for (const name of names.slice(1)) await t.menu(name, NEW);
      await until(async () => (await t.windows()) === 4, "not all have a window");
      await until(async () => t.pages().length === 4, "not all have a page");
      const all = await Promise.all(t.pages().map((page) => driver(page).tabs()));
      assert.deepEqual(all.flat().sort(), [...names].sort());
      await wait(3000);
      console.log("  MB for each window:", Math.round((await memory() - before) / 3));
    },
    async "all of them come back"(t) {
      for (const page of t.pages().filter((one) => one !== t.page)) {
        const [name] = await driver(page).tabs();
        // With several windows, each one goes by the name of its document.
        const here = await t.page.locator(".tab[aria-selected=true] .tab-name").textContent();
        await driver(page).menu(name, t.pages().length > 2 ? new RegExp(`${here}$`) : OTHER);
        await until(async () => (await t.tabs()).includes(name), `${name} does not come`);
        await until(() => page.isClosed(), "its window stays");
      }
      assert.equal((await t.tabs()).length, 4);
      assert.deepEqual(errors, []);
    },
  }, await open(at, [at.file("uno.docx")], { later: names.slice(1).map((name) => at.file(`${name}.docx`)) }));
  await at.clean();
  return failed;
}

const groups = { move, crash, many };
let failed = 0;
for (const [name, group] of Object.entries(groups)) if (!only || only === name) failed += await group();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
