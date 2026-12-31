/** Decks made by others, tabs, closing, recovery and changes from outside. */
import assert from "node:assert/strict";
import { copyFile, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { decks, hands, place, parts, readDeck, run, until } from "./harness.mjs";

const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  return t;
};
const own = async (name) => {
  await copyFile(path.join(decks, name), p.file(name));
  return p.file(name);
};
const text = await own("01-text.pptx");
const structure = await own("08-structure.pptx");
const original = await readFile(text);

/** Puts the caret in a text of the slide, as the mouse does. */
const enterText = async (t, words) => {
  const line = await t.page.evaluateHandle((wanted) => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(".p")].find((item) => item.textContent.includes(wanted)), words);
  const at = await line.boundingBox();
  await t.page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
  await t.page.waitForTimeout(50);
};

export const failed = await run("files", {
  async "a deck of others opens without a script"(t) {
    await t.tabsAre("*01-text");
    assert.equal(await t.page.locator(".script").count(), 0);
    await t.slideIs("Quarterly review|Prepared for the board");
    assert.match(await t.status(), /^Diapositiva 1 de \d+$/);
  },
  async "saved without changes it is the same file"(t) {
    await t.press("Control+Shift+s");
    await t.answer(p.file("copy.pptx"));
    await t.tabsAre("*copy");
    assert.deepEqual(await parts(p.file("copy.pptx")), await parts(text));
  },
  async "its text is written on the slide"(t) {
    await enterText(t, "Quarterly");
    await t.press("End");
    await t.type(" of 2026");
    await t.press("Escape");
    await t.slideIs("Quarterly review of 2026|Prepared for the board");
    await enterText(t, "Prepared");
    await t.press("End", "Enter");
    await t.type("and for you");
    await t.press("Shift+Enter");
    await t.type("too");
    // Saving does not need to leave the text.
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(p.file("copy.pptx")), /^script: false\n256 Some\(Cover\) Quarterly review of 2026\n  None 0 Prepared for the board\n  None 0 and for you\x0Btoo\n/);
    await t.press("Escape");
  },
  async "undo brings it back"(t) {
    await t.press("Control+z", "Control+z");
    await t.slideIs("Quarterly review|Prepared for the board");
    await t.press("Control+y");
    await t.slideIs("Quarterly review of 2026|Prepared for the board");
    await t.press("Control+z");
  },
  async "notes below the slide"(t) {
    await t.page.click(".notes textarea");
    await t.type("Say hello");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(p.file("copy.pptx")), /> Say hello/);
  },
  async "slides are duplicated, moved and deleted from the list"(t) {
    const total = Number((await t.status()).split(" ").at(-1));
    await t.page.click(".thumbs [aria-current]");
    await t.press("Control+d");
    await until(async () => (await t.status()) === `Diapositiva 2 de ${total + 1}`, "not duplicated");
    await t.press("Alt+ArrowDown");
    await until(async () => (await t.status()) === `Diapositiva 3 de ${total + 1}`, "not moved");
    await t.slideIs("Quarterly review|Prepared for the board");
    await t.page.click(".thumbs [aria-current]");
    await t.press("Delete");
    await until(async () => (await t.status()) === `Diapositiva 3 de ${total}`, `not deleted: ${await t.status()}`);
    await t.press("ArrowUp");
    await until(async () => (await t.status()) === `Diapositiva 2 de ${total}`, "the arrow did nothing");
    // Without waiting for one before the next.
    await t.press("Control+d", "Alt+ArrowUp", "Alt+ArrowUp", "Delete");
    await until(async () => (await t.status()) === `Diapositiva 1 de ${total}`, `not in order: ${await t.status()}`);
    await t.press("Control+z", "Control+z", "Control+z", "Control+z");
    await until(async () => (await t.status()) === `Diapositiva 2 de ${total}`, `not undone: ${await t.status()}`);
  },
  async "keys typed right after Ctrl+N go to the new deck"(t) {
    await t.press("Control+n");
    await t.type("Nueva");
    await t.scriptIs("*Nueva");
    await t.tabsAre("copy + | *Presentación 1 +");
  },
  async "closing asks, and cancelling changes nothing"(t) {
    await t.press("Control+w");
    await t.page.waitForSelector(".ui-dialog[open]");
    // Pressed for real. The browser had its own F5, which under a question nobody stopped, and loaded the page again.
    await t.page.evaluate(() => window.addEventListener("keydown", ({ key }) => (window.heard = key), true));
    const heard = () => t.page.evaluate(() => window.heard === "F5").catch(() => false);
    assert.equal(await t.ask("key 116"), "ok");
    await until(heard, "the page did not hear the key, or it is another page");
    await t.page.waitForTimeout(1500);
    assert(await heard(), "the page loaded again");
    await t.press("Escape");
    await t.tabsAre("copy + | *Presentación 1 +");
    await t.press("Control+w");
    await t.choose("No guardar");
    await t.tabsAre("*copy +");
  },
  async "a file changed outside says so and is read again"(t) {
    await t.press("Control+s");
    await t.clean();
    await writeFile(p.file("copy.pptx"), original);
    await t.page.waitForSelector('.notice:has-text("Otro programa ha cambiado")', { timeout: 10_000 });
    await t.page.click('.notice .ui-button:text-is("Volver a cargar")');
    await until(async () => (await t.page.locator(".notice").count()) === 0, "the notice stays");
  },
  async "it does not write over what another program wrote"(t) {
    await t.page.click(".notes textarea");
    await t.type("Mine");
    await writeFile(p.file("copy.pptx"), await readFile(structure));
    await utimes(p.file("copy.pptx"), new Date(), new Date(Date.now() + 5000));
    await t.press("Control+s");
    await t.page.waitForSelector('.ui-dialog:has-text("ha cambiado en el disco")');
    await t.press("Escape");
    assert.ok((await readFile(structure)).equals(await readFile(p.file("copy.pptx"))));
  },
  async "work not saved comes back after a crash"(t) {
    await t.press("Control+n");
    await t.type("Sin guardar");
    await t.press("Enter");
    await t.type("a medias");
    // The copy is written 3 s after the last letter; it is there when its description is, and holds the last words.
    await t.page.waitForTimeout(3500);
    await until(async () => (await readdir(path.join(p.data, "recovery")).catch(() => [])).filter((name) => name.endsWith(".json")).length === 2, "no recovery copies");
    process.kill(t.pid);
    await t.stop();
    const next = await start();
    await next.page.waitForSelector('.ui-dialog:has-text("Hay trabajo sin guardar")');
    assert.equal(await next.page.locator(".question-options input").count(), 2);
    await next.choose("Recuperar");
    await next.page.waitForSelector(".ui-dialog", { state: "detached" });
    // The question goes away first, and then they open one by one.
    await until(async () => /Presentación 1 \(recuperada\) \+/.test(await next.tabs()) && (await next.tabs()).split(" | ").length === 2, "not both recovered");
    await next.page.click('.tab:has-text("Presentación 1")');
    await next.scriptIs("*Sin guardar\na medias");
    return next;
  },
  async "closing the window asks for each deck and then ends"(t) {
    await t.ask("close");
    await t.choose("No guardar");
    await t.page.waitForTimeout(200);
    await t.choose("No guardar");
    await until(() => { try { process.kill(t.pid, 0); return false; } catch { return true; } }, "the window did not close");
    await t.stop();
    const next = await start();
    assert.equal(await next.page.locator(".ui-dialog").count(), 0, "it offers what was discarded");
    return next;
  },
  async "what cannot be opened says why"(t) {
    await writeFile(p.file("bad.pptx"), "hello");
    await t.press("Control+o");
    await t.answer(p.file("bad.pptx"));
    await t.page.waitForSelector('.notice[data-tone="error"]:has-text("bad.pptx")');
    await t.tabsAre("*Presentación 1");
  },
  async "several files opened at once with the app closed all come"(t) {
    await t.stop();
    const names = ["uno", "dos", "tres", "cuatro"];
    for (const name of [...names, "cinco"]) await writeFile(p.file(`${name}.pptx`), original);
    const [first, ...later] = names.map((name) => p.file(`${name}.pptx`));
    const next = await start([first], { later });
    const open = async () => (await next.tabs()).replace("*", "").split(" | ").sort().join();
    await until(async () => (await open()) === [...names].sort().join(), "not all are open");
    // And one more when it is open.
    await next.ask(`run ${p.file("cinco.pptx")}`);
    await until(async () => (await open()) === [...names, "cinco"].sort().join(), "the last one is not open");
    return next;
  },
}, await start([text]));
await p.clean();
process.exit(failed);
