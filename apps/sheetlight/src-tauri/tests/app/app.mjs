/**
 * What the installed app does with real files: open, type, Ctrl+S, close, and read the file.
 *
 *   npx tauri build --debug --no-bundle      from apps/sheetlight
 *   cargo build --example hidden             from src-tauri
 *   node src-tauri/tests/app/app.mjs [part of a title]
 *
 * `SHEETLIGHT_EXE` tests another build.
 */
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pause, run, tauri, until, workbooks } from "./harness.mjs";

const exe = process.env.SHEETLIGHT_EXE ?? path.join(tauri, "target/debug/sheetlight.exe");
const text = (file) => readFile(file, "utf8");

const tests = {
  async "a workbook is edited, saved, closed and opened again"({ start, file }) {
    await cp(path.join(workbooks, "06-tables.xlsx"), file("Libro año.xlsx"));
    const app = await start(file("Libro año.xlsx"));
    await app.opened("Libro año.xlsx");
    await app.type("K40", "Peña 日本");
    await app.save();
    await app.close();
    await app.ended();
    const again = await start(file("Libro año.xlsx"));
    await again.opened("Libro año.xlsx");
    assert.equal(await again.read("K40"), "Peña 日本");
  },

  async "S1 a comma CSV is saved with commas"({ start, file }) {
    const before = 'id,cliente,importe,codigo\r\n1,"Peña, SL",12.50,08001\r\n2,Luz,1.25,08002\r\n';
    await writeFile(file("comas.csv"), before);
    const app = await start(file("comas.csv"));
    await app.opened("comas.csv");
    await app.type("B3", "Agua");
    await app.save();
    assert.equal(await text(file("comas.csv")), before.replace("Luz", "Agua"));
  },

  async "S1 Ctrl+S without edits leaves a tab CSV as it was"({ start, file }) {
    const before = "a\tb\n1\t2.50\n";
    await writeFile(file("tabuladores.csv"), before);
    const app = await start(file("tabuladores.csv"));
    await app.opened("tabuladores.csv");
    await app.go("A1");
    await app.keys.press("Control+s");
    await pause(800);
    assert.equal(await text(file("tabuladores.csv")), before);
  },

  async "S5 Ctrl+S saves what is being typed"({ start, file }) {
    await writeFile(file("notas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("notas.csv"));
    await app.opened("notas.csv");
    await app.go("B2");
    await app.keys.type("escrito");
    await app.keys.press("Control+s");
    await until(async () => (await text(file("notas.csv"))) === "a;b\r\n1;escrito\r\n", "not saved");
    assert.equal(await app.dirty(), false);
  },

  async "S5 closing the window asks for what is being typed"({ start, file }) {
    await writeFile(file("notas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("notas.csv"));
    await app.opened("notas.csv");
    await app.go("B2");
    await app.keys.type("escrito");
    await app.close();
    await app.dialog.waitFor();
    await app.keys.press("Enter");
    await app.ended();
    assert.equal(await text(file("notas.csv")), "a;b\r\n1;escrito\r\n");
  },

  async "S5 Ctrl+W asks for what is being typed"({ start, file }) {
    await writeFile(file("notas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("notas.csv"));
    await app.opened("notas.csv");
    await app.go("B2");
    await app.keys.type("escrito");
    await app.keys.press("Control+w");
    await app.dialog.waitFor();
    assert.equal(await app.tab(), "notas.csv");
  },

  async "S5 a click on another tab keeps what is being typed"({ start, file }) {
    await writeFile(file("uno.csv"), "a;b\r\n1;2\r\n");
    await writeFile(file("dos.csv"), "c;d\r\n3;4\r\n");
    const app = await start(file("uno.csv"), file("dos.csv"));
    await app.opened("dos.csv");
    await app.go("B2");
    await app.keys.type("escrito");
    await app.page.locator(".tab").first().click();
    await app.opened("uno.csv");
    await app.page.locator(".tab").last().click();
    await app.opened("dos.csv");
    assert.equal(await app.dirty(), true);
    assert.equal(await app.read("B2"), "escrito");
  },

  async "S2 whole thousands are thousands, and stay as they were"({ start, file }) {
    await writeFile(file("gastos.csv"), "concepto;importe\r\nAlquiler;1.234\r\nObra;2.500\r\nLuz;3.000\r\n");
    const app = await start(file("gastos.csv"));
    await app.opened("gastos.csv");
    assert.equal(await app.read("B2"), "1234");
    await app.type("A4", "Agua");
    await app.save();
    assert.equal(await text(file("gastos.csv")), "concepto;importe\r\nAlquiler;1.234\r\nObra;2.500\r\nAgua;3.000\r\n");
  },
};

process.exit((await run(exe, tests, process.argv[2])) ? 1 : 0);
