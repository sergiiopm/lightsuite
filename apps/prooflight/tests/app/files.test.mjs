/** Files: what cannot be opened, saving, closing with changes, passwords and what a crash leaves. */
import assert from "node:assert/strict";
import { chmod, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

const at = await place();
const one = at.file("One.pdf");
const bytes = pdf(lines(3));
await writeFile(one, bytes);
const text = at.file("Text.pdf");
await writeFile(text, "not a pdf");

const failed = await run("files", {
  async "without files there is a place to start"(t) {
    await t.page.waitForSelector(".empty h1");
    // Windows gives no keys to a window that is not on the screen yet.
    await until(async () => { await t.press("Control+k"); return t.page.waitForSelector(".palette", { timeout: 500 }).catch(() => null); }, "no palette");
    await t.type("abrir");
    await t.page.waitForSelector(".palette [aria-selected=true]");
    await t.press("Escape");
    await t.press("Control+o");
    await t.answer(one);
    await t.tabsAre("*One");
    await t.drawn();
  },
  async "what is not a PDF says so"(t) {
    await t.ask(`run ${text}`);
    await t.page.waitForSelector(".notice:has-text('No es un PDF')");
    await t.page.click(".notice .ui-tool");
    await t.tabsAre("*One");
  },
  async "without changes the copy is the same file"(t) {
    const copy = at.file("Copy.pdf");
    await t.press("Control+Shift+s");
    await t.answer(copy);
    await t.tabsAre("*Copy");
    assert((await readFile(copy)).equals(bytes));
  },
  async "a file that changes outside says so and is read again"(t) {
    await writeFile(at.file("Copy.pdf"), pdf(lines(5)));
    await t.page.click(".notice .ui-button:text-is('Volver a cargar')", { timeout: 30_000 });
    await t.statusIs("Página 1 de 5");
  },
  async "closing the last one leaves the place to start, with the recent ones"(t) {
    await t.press("Control+w");
    await t.page.waitForSelector(".empty section button:has-text('One.pdf')");
    await t.page.click(".empty section button:has-text('One.pdf')");
    await t.tabsAre("*One");
    await until(async () => (await t.status()) === "Página 1 de 3", "not opened again");
  },
  async "what the disk refuses is not lost, and is said"(t) {
    await t.drawn();
    await t.press("Control+m");
    await t.page.click(".sheet >> nth=1");
    await t.press("Delete");
    await t.statusIs("Página 2 de 2");
    // A file that cannot be written.
    await chmod(one, 0o444);
    await t.press("Control+s");
    await t.page.waitForSelector('.ui-dialog:has-text("One.pdf")').finally(() => chmod(one, 0o666));
    await t.choose("Cancelar");
    assert((await readFile(one)).equals(bytes), "the file is not as it was");
    await t.tabsAre("*One +");
  },
  async "work not saved comes back after a crash"(t) {
    const kept = async () => (await readdir(path.join(at.data, "recovery"), { recursive: true }).catch(() => [])).filter((name) => name.endsWith(".json")).length;
    await until(async () => (await kept()) > 0, "no recovery copy", 15);
    process.kill(t.pid);
    await t.stop();
    const next = hands(await at.start());
    await next.page.waitForSelector('.ui-dialog:has-text("Hay trabajo sin guardar")');
    await next.choose("Recuperar");
    await next.tabsAre("*One (recuperado) +");
    await until(async () => (await next.status())?.endsWith("de 2"), "the page that was removed came back");
    assert((await readFile(one)).equals(bytes));
    return next;
  },
  async "closing the window asks, and what is not wanted does not come back"(t) {
    await t.ask("close");
    await t.page.waitForSelector(".ui-dialog");
    // Pressed for real. The browser had its own F5, which under a question nobody stopped, and loaded the page again.
    await t.page.evaluate(() => window.addEventListener("keydown", ({ key }) => (window.heard = key), true));
    const heard = () => t.page.evaluate(() => window.heard === "F5").catch(() => false);
    assert.equal(await t.ask("key 116"), "ok");
    await until(heard, "the page did not hear the key, or it is another page");
    await t.page.waitForTimeout(1500);
    assert(await heard(), "the page loaded again");
    await t.choose("Cancelar");
    await t.page.waitForSelector(".ui-dialog", { state: "detached" });
    await t.tabsAre("*One (recuperado) +");
    await t.ask("close");
    await t.page.waitForSelector(".ui-dialog");
    await t.choose("No guardar");
    await until(() => { try { process.kill(t.pid, 0); return false; } catch { return true; } }, "the window did not close");
    await t.stop();
    const next = hands(await at.start());
    await next.page.waitForSelector(".empty h1");
    await next.page.waitForTimeout(500);
    assert.equal(await next.page.locator(".ui-dialog").count(), 0, "it offers what was discarded");
    return next;
  },
  async "several files opened at once with the app closed all come"(t) {
    await t.stop();
    const names = ["Uno", "Dos", "Tres", "Cuatro"];
    for (const name of names) await writeFile(at.file(`${name}.pdf`), bytes);
    const [first, ...later] = names.map((name) => at.file(`${name}.pdf`));
    const next = hands(await at.start([first], { later }));
    const open = async () => (await next.tabs()).replaceAll("*", "").split(" | ").sort().join();
    await until(async () => (await open()) === [...names].sort().join(), "not all are open");
    // And one more when it is open.
    await next.ask(`run ${one}`);
    await until(async () => (await open()) === [...names, "One"].sort().join(), "the last one is not open");
    return next;
  },
}, hands(await at.start()));
await at.clean();
process.exit(failed);
