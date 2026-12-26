/** Files: what cannot be opened, saving, closing with changes, passwords and what a crash leaves. */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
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
}, hands(await at.start()));
await at.clean();
process.exit(failed);
