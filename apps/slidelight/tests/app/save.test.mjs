/** A save ends on the disk, cancelled by the person, or with the person told. Each trouble is caused on purpose. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { alive, decks, hands, place, readDeck, run, until } from "./harness.mjs";

const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs [aria-current]");
  await t.page.waitForTimeout(300);
  return t;
};
/** See `src-tauri/src/trouble.rs`. */
const trouble = (...lines) => (lines.length ? writeFile(path.join(p.data, "trouble"), lines.join("\n")) : rm(path.join(p.data, "trouble"), { force: true }));
const exists = (file) => stat(file).then(() => true, () => false);
const dialogs = async (t) => (await t.ask("windows")).split("|").filter((name) => name.startsWith("#32770")).length;
const notice = (t, text) => t.page.waitForSelector(`.notice:has-text("${text}")`, { timeout: 9000 });
/** As PowerPoint has a file open: others may read it and not write it. */
const hold = async (file) => {
  const holder = spawn("powershell.exe", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${file}','Open','ReadWrite','Read'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`], { stdio: ["pipe", "pipe", "ignore"] });
  await new Promise((resolve) => holder.stdout.once("data", resolve));
  return () => new Promise((resolve) => { holder.on("exit", resolve); holder.stdin.end("\n"); });
};
const file = p.file("uno.pptx");

export const failed = await run("save", {
  async "a dialog that does not come up is told, and tried again"(t) {
    await t.type("Uno");
    await trouble("dialog 50");
    await t.press("Control+s");
    await notice(t, "No se ha guardado Presentación 1. Windows no ha podido mostrar");
    assert.match(await t.tabs(), /\+$/);
    await trouble();
    await t.page.click('.notice button:text-is("Reintentar")');
    await t.answer(file);
    await t.clean();
    assert.equal(await t.page.locator(".notice").count(), 0);
    assert.match(readDeck(file), /Uno/);
  },
  async "cancelling the dialog is not a save, and says nothing"(t) {
    await t.press("Control+Shift+s");
    await t.page.waitForTimeout(1000);
    await until(async () => (await t.ask("dismiss")) === "ok", "no dialog");
    await until(async () => (await dialogs(t)) === 0, "the dialog stays");
    assert.equal(await t.page.locator(".notice, .ui-dialog").count(), 0);
    // Asked again as soon as it is gone, it comes back.
    await t.press("Control+Shift+s");
    await until(async () => (await t.ask("dismiss")) === "ok", "no dialog the second time");
    await until(async () => (await dialogs(t)) === 0, "the dialog stays");
    await t.page.waitForTimeout(1000);
  },
  async "pressed twice it brings one dialog"(t) {
    await t.press("Control+Shift+s", "Control+Shift+s", "F12");
    await until(async () => (await dialogs(t)) > 0, "no dialog");
    await t.page.waitForTimeout(900);
    assert.equal(await dialogs(t), 1);
    await t.ask("dismiss");
    await until(async () => (await dialogs(t)) === 0, "the dialog stays");
  },
  async "on a slow disk, what is typed meanwhile is still to be saved"(t) {
    await trouble("write 1500");
    await t.type(" dos");
    await t.press("Control+s");
    await t.page.waitForTimeout(400);
    await t.type(" tres");
    await until(async () => !(await t.page.textContent(".status")).includes("Guardando"), "still saving");
    assert.match(readDeck(file), /Uno dos$/m);
    assert.equal(await t.tabs(), "*uno +");
  },
  async "two saves in a row on a slow disk leave the last"(t) {
    await t.press("Control+s");
    await t.type(" cuatro");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /Uno dos tres cuatro$/m);
  },
  async "a disk that does not answer is told while it lasts"(t) {
    await trouble("write 7500");
    await t.type(" cinco");
    await t.press("Control+s");
    await notice(t, "uno se está guardando todavía");
    await t.clean();
    assert.equal(await t.page.locator(".notice").count(), 0);
    assert.match(readDeck(file), /cinco$/m);
  },
  async "a file that another program holds is told, also in another tab"(t) {
    await trouble("write 1500");
    await t.type(" seis");
    const release = await hold(file);
    await t.press("Control+s");
    await t.press("Control+n");
    await t.page.waitForSelector('.ui-dialog:has-text("No se ha guardado uno.pptx")');
    await t.choose("Cancelar");
    assert.equal(await t.tabs(), "uno + | *Presentación 1");
    assert.doesNotMatch(readDeck(file), /seis/);
    await release();
    await trouble();
    await t.press("Control+w");
    await t.tabsAre("*uno +");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /seis$/m);
  },
  async "a change that the engine refuses is not given up, and saving says it"(t) {
    await trouble("refuse 1");
    await t.type(" siete");
    await notice(t, "No se ha hecho el cambio");
    await t.press("Control+s");
    await notice(t, "No se ha guardado uno.pptx");
    assert.equal(await t.tabs(), "*uno +");
    await trouble();
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /seis siete$/m);
  },
  async "closing the window while it saves waits for it"(t) {
    await trouble("write 2000");
    await t.type(" ocho");
    await t.press("Control+s");
    await t.ask("close");
    await t.page.waitForTimeout(600).catch(() => {});
    assert.ok(alive(t.pid), "it did not wait");
    await until(() => !alive(t.pid), "the window did not close");
    await t.stop();
    await trouble();
    assert.match(readDeck(file), /siete ocho$/m);
    await copyFile(path.join(decks, "01-text.pptx"), p.file("otra.pptx"));
    return start([p.file("otra.pptx")]);
  },
  async "closing right after a letter in the notes asks"(t) {
    await t.page.click(".notes textarea");
    await t.type("x");
    await t.ask("close");
    await t.page.waitForSelector('.ui-dialog:has-text("¿Guardar los cambios de otra?")');
    await t.choose("Cancelar");
  },
  async "and right after a letter on the slide"(t) {
    await t.press("Control+s");
    await t.clean();
    const line = await t.page.evaluateHandle(() => document.querySelector(".live .slide").shadowRoot.querySelector(".p"));
    const at = await line.boundingBox();
    await t.page.mouse.dblclick(at.x + 20, at.y + at.height / 2);
    await t.type("x");
    await t.press("Control+w");
    await t.page.waitForSelector('.ui-dialog:has-text("¿Guardar los cambios de otra?")');
    await t.choose("Guardar");
    await t.tabsAre("*Presentación 1");
    assert.match(readDeck(p.file("otra.pptx")), /^\d+ .*x/m);
  },
  // Nothing of it is on the screen yet when it is asked to close: only waiting for the engine tells that there is work.
  async "closing waits for a change on its way, and asks"(t) {
    await copyFile(path.join(decks, "08-structure.pptx"), p.file("viva.pptx"));
    for (const [way, close] of [["tab", () => t.press("Control+w")], ["window", () => t.ask("close")]]) {
      await t.press("Control+o");
      await t.answer(p.file("viva.pptx"));
      await t.tabsAre("*viva");
      await t.page.waitForSelector(".live[data-slide]");
      // On the slide that key is for its shapes.
      await t.page.click(".thumbs [aria-current]");
      await trouble("edit 1500");
      await t.press("Control+d");
      await close();
      await t.page.waitForSelector('.ui-dialog:has-text("¿Guardar los cambios de viva?")', { timeout: 5000 }).catch(() => assert.fail(`${way}: the change was lost without a word`));
      await trouble();
      await t.choose(way === "tab" ? "No guardar" : "Cancelar");
      if (way === "tab") await t.tabsAre("*Presentación 1");
    }
    await t.press("Control+w");
    await t.choose("No guardar");
    await t.tabsAre("*Presentación 1");
  },
  async "a disk that keeps something else is told, and the work stays"(t) {
    await t.type("Leído");
    await trouble("spoil 1");
    await t.press("Control+s");
    await t.answer(p.file("leido.pptx"));
    await notice(t, "El disco no ha guardado bien el archivo");
    assert.match(await t.tabs(), /\+$/);
    await trouble();
    await t.page.click('.notice button:text-is("Reintentar")');
    await t.clean();
    assert.match(readDeck(p.file("leido.pptx")), /Leído/);
    await t.press("Control+w");
    await t.tabsAre("*Presentación 1");
  },
  async "a folder that is gone is told"(t) {
    await mkdir(p.file("sitio"));
    await t.type("Nada");
    await t.press("Control+s");
    await t.answer(p.file("sitio/a.pptx"));
    await t.clean();
    await trouble("write 1000");
    await t.type(" más");
    await t.press("Control+s");
    await rm(p.file("sitio"), { recursive: true });
    await t.page.waitForSelector('.ui-dialog:has-text("No se ha guardado a.pptx")');
    await t.choose("Cancelar");
    assert.equal(await t.tabs(), "*a +");
    assert.ok(!(await exists(p.file("sitio"))));
  },
}, await start());
await p.clean();
process.exit(failed);
