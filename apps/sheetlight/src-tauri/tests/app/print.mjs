/** Printing and PDF, never with the window of the system or a printer, and the list of recent files for the launcher. */
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { neverAddsHeaders } from "../../../../doclight/src-tauri/tests/app/print-window.mjs";
import { until, workbooks } from "./harness.mjs";

/** The size of each page of a PDF of Chromium, in points. */
async function pages(file) {
  const text = await readFile(file, "latin1");
  assert.match(text, /^%PDF-/);
  assert.equal(text.match(/\/Type\s*\/Page\b/g).length, text.match(/\/MediaBox/g).length);
  return [...text.matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)].map(([, width, height]) => [Math.round(width), Math.round(height)]);
}

/** Opens the dialog, and says what its pages are. */
async function dialogOf(app) {
  await app.keys.press("Control+p");
  await app.dialog.waitFor();
  const label = app.dialog.locator(".print-pages span");
  const count = async () => Number(/^Página 1 de (\d+)$/.exec(await label.textContent())?.[1] ?? 0);
  await until(count, "no pages");
  await until(async () => (await app.dialog.locator(".print-paper svg text").count()) > 0, "no preview");
  return { count, preview: async () => (await app.dialog.locator(".print-paper svg text").allTextContents()).join("|") };
}

export const print = {
  async "Ctrl+P makes a PDF with the pages of the preview"({ start, file }) {
    await cp(path.join(workbooks, "16-print.xlsx"), file("impreso.xlsx"));
    const app = await start({ dialogs: true }, file("impreso.xlsx"));
    await app.opened("impreso.xlsx");
    const dialog = await dialogOf(app);
    const sheet = await dialog.count();
    await app.dialog.getByLabel("Qué se imprime").selectOption("workbook");
    await until(async () => (await dialog.count()) >= sheet, "no pages of the workbook");
    const count = await dialog.count();
    if (process.env.SHOTS) await app.page.screenshot({ path: path.join(process.env.SHOTS, "print.png") });
    await app.dialog.getByRole("button", { name: "Guardar como PDF" }).click();
    await app.answer(file("impreso.pdf"));
    await until(async () => (await app.said()).includes("impreso.pdf"), "not said", 40);
    const made = await pages(file("impreso.pdf"));
    assert.equal(made.length, count);
    if (process.env.SHOTS) await cp(file("impreso.pdf"), path.join(process.env.SHOTS, "print.pdf"));
    // The file keeps its own setup, and nothing is left of the pages.
    assert.equal(await app.dirty(), false);
    assert.equal(await app.page.locator("#sl-print").count(), 0);
  },

  async "what is chosen changes the paper of the PDF"({ start, file }) {
    await writeFile(file("datos.csv"), "a;b\r\n1;2\r\n");
    const app = await start({ dialogs: true }, file("datos.csv"));
    await app.opened("datos.csv");
    await dialogOf(app);
    await app.dialog.getByLabel("Papel").selectOption("8");
    await app.dialog.getByLabel("Orientación").selectOption("landscape");
    await app.dialog.getByRole("button", { name: "Guardar como PDF" }).click();
    await app.answer(file("datos.pdf"));
    await until(async () => (await app.said()).includes("datos.pdf"), "not said", 40);
    // A3.
    assert.deepEqual(await pages(file("datos.pdf")), [[1191, 842]]);
  },

  async "Print gives all the pages to the window of the system"({ start, file }) {
    await cp(path.join(workbooks, "16-print.xlsx"), file("impreso.xlsx"));
    const app = await start(file("impreso.xlsx"));
    await app.opened("impreso.xlsx");
    await app.page.evaluate(() => {
      window.print = () => { window.printed = document.querySelectorAll("#sl-print > div").length; };
    });
    const count = await (await dialogOf(app)).count();
    await app.dialog.getByRole("button", { name: "Imprimir", exact: true }).click();
    await app.dialog.waitFor({ state: "detached" });
    assert.equal(await app.page.evaluate(() => window.printed), count);
  },

  async "the print window never adds the headers of the browser"({ start, data }) {
    await neverAddsHeaders(data, async () => {
      const app = await start();
      await app.close();
      await app.ended();
    });
  },

  async "the launcher finds what was opened and saved in recent.json"({ start, file, data }) {
    await writeFile(file("uno.csv"), "a;b\r\n1;2\r\n");
    await writeFile(file("dos.csv"), "a;b\r\n1;2\r\n");
    const recent = async () => JSON.parse(await readFile(path.join(data, "recent.json"), "utf8"));
    const names = async () => (await recent()).map((one) => one.name).join();
    const app = await start({ dialogs: true }, file("uno.csv"), file("dos.csv"));
    await app.opened("dos.csv");
    await until(async () => (await names()) === "dos.csv,uno.csv", "not after opening");
    const { openedAt, ...first } = (await recent())[0];
    assert.deepEqual(first, { path: file("dos.csv"), name: "dos.csv", folder: path.dirname(file("dos.csv")) });
    assert(Math.abs(Date.now() - openedAt) < 60_000);
    await app.keys.press("F12");
    await app.answer(file("tres.csv"));
    await until(async () => (await names()) === "tres.csv,dos.csv,uno.csv", "not after saving");
    await app.page.locator("button.mark").click();
    await app.page.getByRole("menuitem", { name: "Recientes" }).click();
    await app.page.getByRole("menuitem", { name: /Vaciar|Borrar|Limpiar/ }).click();
    await until(async () => (await names()) === "", "not cleared");
  },
};
