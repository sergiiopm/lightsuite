/**
 * The whole app as it ships: the real interface on the real native side.
 *
 *   npx tauri build --no-bundle
 *   cargo build --example hidden        from src-tauri
 *   node src-tauri/tests/app/shell.mjs  from apps/doclight
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { corpus, place, run, tauri, until, alive } from "./harness.mjs";

/** `DOCLIGHT_EXE`, or `--debug` for what `npx tauri build --debug --no-bundle` makes, which builds sooner. */
const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, `target/${process.argv.includes("--debug") ? "debug" : "release"}/doclight.exe`);
const only = process.argv.find((argument) => /^(files|window|keys|clipboard|restart|crash|twins|licenses|panic)$/.test(argument));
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
    async "several files opened at once with the app closed all come"(t) {
      await t.stop();
      const names = ["uno", "dos", "tres", "cuatro"];
      for (const name of [...names, "cinco"]) await cp(path.join(corpus, "01-runs-es.docx"), at.file(`${name}.docx`));
      const [one, ...later] = names.map((name) => at.file(`${name}.docx`));
      const next = await open(at, [one], { later });
      const all = async () => (await next.page.locator(".tab-name").allTextContents()).sort().join();
      await until(async () => (await all()) === [...names].sort().join(), "not all are open");
      // And one more when it is open.
      await next.ask(`run ${at.file("cinco.docx")}`);
      await isTab(next, "cinco");
      assert.equal(await all(), [...names, "cinco"].sort().join());
      assert.deepEqual(next.errors, []);
      return next;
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
      await t.page.keyboard.press("Control+p");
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
      const scale = await t.page.evaluate(() => devicePixelRatio);
      const [hit, , , w, h] = (await t.ask("button hover")).split(" ").map(Number);
      assert.deepEqual([hit, w, h], [9, Math.round(button.width * scale), Math.round(button.height * scale)]);
      // The hover ends at once, because the mouse is not really there.
      await t.ask("button press");
      const state = () => t.page.locator(".window-buttons button").nth(1).getAttribute("data-state");
      await until(async () => (await state()) === "pressed", "the page does not follow the button");
      await t.ask("button release");
      await until(async () => (await t.ask("window")).endsWith("true true"), "not maximized");
      await t.ask("button leave");
      await t.page.locator(".window-buttons button").nth(1).evaluate((element) => element.click());
      await until(async () => (await t.ask("window")).endsWith("true false"), "not restored");
    },
    async "recovers unsaved work after a crash"(t) {
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sin guardar ");
      await until(async () => (await readdir(path.join(at.data, "recovery")).catch(() => [])).some((name) => name.endsWith(".json")), "no snapshot");
      await t.stop();
      const next = await open(at);
      await next.page.locator("dialog[open] button").last().click();
      await until(async () => /^doc \(\w+\)$/.test(await next.tab()), "not recovered");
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

/** Pressed for real, and not only for the page. The browser had its own F5, and under a question nobody stopped it. */
async function keys() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("doc.docx"));
  const failed = await run("keys", {
    async "F5 loads nothing again, also under a question"(t) {
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sin guardar ");
      await t.page.evaluate(() => window.addEventListener("keydown", ({ key }) => (window.heard = [...(window.heard ?? []), key]), true));
      const heard = () => t.page.evaluate(() => window.heard?.includes("F5")).catch(() => false);
      const press = async () => {
        await t.page.evaluate(() => (window.heard = []));
        assert.equal(await t.ask("key 116"), "ok");
        await until(heard, "the page did not hear the key, or it is another page");
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert(await heard(), "the page loaded again");
      };
      await press();
      await t.page.keyboard.press("Control+w");
      await t.page.locator("dialog[open]").waitFor();
      await press();
      await t.page.locator("dialog[open]").waitFor();
      await t.page.keyboard.press("Escape");
      assert((await t.text.textContent()).includes("Sin guardar") && (await t.dirty()));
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

/** What someone does whose Doclight has just died: open it again, at once. */
async function restart() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("doc.docx"));
  const failed = await run("restart", {
    async "comes back ten times after being killed, with the text"(t) {
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sin guardar ");
      await until(async () => (await readdir(path.join(at.data, "recovery")).catch(() => [])).some((name) => name.endsWith(".json")), "no snapshot");
      const times = [];
      for (let i = 0; i < 10; i++) {
        const start = Date.now();
        await t.ask("restart");
        // Every third time it dies again before showing anything.
        if (i % 3 === 2) {
          await new Promise((resolve) => setTimeout(resolve, i * 40));
          await t.ask("restart");
        }
        await until(async () => (await t.ask("window")).includes("true"), `no window after ${i + 1} times`);
        times.push(Date.now() - start);
      }
      console.log("  ms:", times.join(" "));
      const page = await t.connect();
      await page.locator("dialog[open] button").last().click();
      await until(async () => (await page.locator(".ProseMirror").allTextContents()).some((text) => text.includes("Sin guardar")), "the text is lost");
    },
  }, await open(at, [at.file("doc.docx")]));
  await at.clean();
  return failed;
}

const snapshots = (at) => readdir(path.join(at.data, "recovery")).then((names) => names.filter((name) => name.endsWith(".json")), () => []);
/** Chooses to recover, in the question at the start. */
const recovers = async (page, words) => {
  await page.locator("dialog[open] button").last().click();
  await until(async () => (await page.locator(".ProseMirror").allTextContents()).some((text) => text.includes(words)), "the text is lost");
};

/** The page and then the whole browser die. The window must come back and offer the text. */
async function crash() {
  const at = await place(exe);
  await cp(path.join(corpus, "51-proposal-en.docx"), at.file("doc.docx"));
  const failed = await run("crash", {
    async "loads the page again, which offers the text"(t) {
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sin guardar ");
      await until(async () => (await snapshots(at)).length, "no snapshot");
      const devtools = await t.page.context().newCDPSession(t.page);
      void devtools.send("Page.crash").catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const page = await t.connect();
      await recovers(page, "Sin guardar");
      assert(alive(t.pid));
      return { ...t, page };
    },
    async "starts again when the browser dies"(t) {
      const [browser] = await browsers(t.pid);
      // The first seconds are for those that can never start.
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      assert.equal((await snapshots(at)).length, 1);
      const start = Date.now();
      process.kill(browser);
      await until(() => !alive(t.pid), "the old app stays");
      const page = await t.connect();
      console.log("  ms until there is a page again:", Date.now() - start);
      await recovers(page, "Sin guardar");
      // It is another process, which `stop` does not know.
      await page.evaluate(() => void window.__TAURI_INTERNALS__.invoke("window_destroy")).catch(() => {});
      await until(() => fetch(`http://127.0.0.1:${t.port}/json`).then(() => false, () => true), "the new app stays open");
    },
  }, await open(at, [at.file("doc.docx")]));
  await at.clean();
  return failed;
}

/** Processes of WebView2 that this app started. */
async function browsers(pid) {
  const query = `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} and Name='msedgewebview2.exe'").ProcessId`;
  const { stdout } = await promisify(execFile)("powershell", ["-NoProfile", "-Command", query]);
  return stdout.trim().split(/\s+/).map(Number);
}

/** Two names for one data folder are one app: the second must not end the browser of the first. */
async function twins() {
  const at = await place(exe);
  await writeFile(at.file("notes.md"), "# Notes\n");
  const failed = await run("twins", {
    async "hands its files over, however the folder is written"(t) {
      const other = `${path.dirname(at.data)}\\.\\DATA\\`;
      assert.equal(await t.ask(`twin ${other}|${at.file("notes.md")}`), "true", "both were running");
      await isTab(t, "notes.md").catch(() => isTab(t, "notes"));
    },
  }, await open(at));
  await at.clean();
  return failed;
}

/**
 * The engine fails in one tab. Needs an exe that can be asked to:
 *
 *   npx tauri build --no-bundle --features test-panic
 */
async function panic() {
  const at = await place(exe);
  for (const name of ["one.docx", "two.docx"]) await cp(path.join(corpus, "50-contract-es.docx"), at.file(name));
  const before = await readFile(at.file("two.docx"));
  const failed = await run("panic", {
    async "is an error in its tab, and the others go on"(t) {
      await t.ask(`run ${at.file("two.docx")}`);
      await isTab(t, "two");
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("PANIC! ");
      await t.page.keyboard.press("Control+s");
      await t.page.locator(".notice, .notices > *").first().waitFor();
      assert(alive(t.pid) && (await t.dirty()));
      assert.deepEqual(await readFile(at.file("two.docx")), before);
      await t.page.locator(".tab-name", { hasText: "one" }).click();
      await isTab(t, "one");
      await t.text.locator("p").first().click();
      await t.page.keyboard.type("Sigue ");
      await t.page.keyboard.press("Control+s");
      await isClean(t);
      // And the one that failed can be saved once it has nothing to fail for.
      await t.page.locator(".tab-name", { hasText: "two" }).click();
      await isTab(t, "two");
      await t.page.keyboard.press("Control+z");
      await t.page.keyboard.type("Bien ");
      await t.page.keyboard.press("Control+s");
      await isClean(t);
    },
  }, await open(at, [at.file("one.docx")]));
  await at.clean();
  return failed;
}

/** The button of the settings. Never with the licenses in place: they would open on the screen of the user. */
async function licenses() {
  const at = await place(exe);
  // Alone in a folder with a space, as when it is installed.
  const alone = at.file("With a space/app.exe");
  await mkdir(path.dirname(alone));
  await cp(exe, alone);
  const { start } = at;
  const failed = await run("licenses", {
    async "looks for them next to the exe, and says if they are not there"(t) {
      await t.command(await t.page.evaluate(() => (document.documentElement.lang === "es" ? "Ajustes" : "Settings")));
      const dialog = t.page.locator("dialog[open]");
      await dialog.getByRole("button", { name: /Licencias de terceros|Third-party licenses/ }).click();
      await t.page.locator(".notice", { hasText: /No se encuentra|can't be found/ }).waitFor();
      const error = await t.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("show_notices").catch((e) => e));
      assert.equal(error.code, "notFound");
      assert.equal(error.detail.replace("\\\\?\\", "").toLowerCase(), path.join(path.dirname(alone), "THIRD-PARTY-NOTICES.txt").toLowerCase());
    },
  }, await open({ ...at, start: (files, more) => start(files, more, alone) }));
  await at.clean();
  return failed;
}

const groups = { licenses, files, window: output, keys, clipboard, restart, crash, twins, ...(only === "panic" && { panic }) };
const failed = (await Promise.all(Object.entries(groups).map(([name, group]) => (!only || only === name ? group() : 0)))).reduce((a, b) => a + b);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
