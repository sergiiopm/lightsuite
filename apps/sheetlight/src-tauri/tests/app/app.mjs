/**
 * What the installed app does with real files: open, type, Ctrl+S, close, and read the file.
 *
 *   npx tauri build --debug --no-bundle      from apps/sheetlight
 *   cargo build --example hidden             from src-tauri
 *   node src-tauri/tests/app/app.mjs [part of a title]
 *
 * `cargo test` leaves in its place an exe that looks for the development server: build it again after it.
 * `SHEETLIGHT_EXE` tests another build, and `SHEETLIGHT_EDITION="Sheetlight Beta 1.1.0-beta.6"` wants that name and version.
 */
import assert from "node:assert/strict";
import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pause, run, tauri, until, workbooks } from "./harness.mjs";
import { day } from "./day.mjs";
import { formats } from "./formats.mjs";
import { lists } from "./lists.mjs";
import { marks } from "./marks.mjs";
import { print } from "./print.mjs";
import { refused } from "./refused.mjs";
import { rules } from "./rules.mjs";
import { typing } from "./typing.mjs";

const exe = process.env.SHEETLIGHT_EXE ?? path.join(tauri, "target/debug/sheetlight.exe");
const text = (file) => readFile(file, "utf8");

/** With the header that Windows wants, which counts bytes. */
function clipboardHtml(html) {
  const head = (end) => `Version:0.9\r\nStartHTML:0000000105\r\nEndHTML:${end}\r\nStartFragment:0000000105\r\nEndFragment:${end}\r\n`;
  const start = head("0000000000").length;
  assert.equal(start, 105);
  return head(String(start + Buffer.byteLength(html)).padStart(10, "0")) + html;
}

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

  async "several files opened at once with the app closed all come"({ start, file }) {
    const names = ["uno.csv", "dos.csv", "tres.csv", "cuatro.csv"];
    for (const name of [...names, "cinco.csv"]) await writeFile(file(name), `${name};1\r\n`);
    const [first, ...later] = names.map(file);
    const app = await start(first, { later });
    const open = async () => (await app.page.locator(".tab-name").allTextContents()).sort().join();
    await until(async () => (await open()) === [...names].sort().join(), "not all are open");
    // And one more when it is open.
    await app.ask(`run ${file("cinco.csv")}`);
    await app.opened("cinco.csv");
    assert.equal(await open(), [...names, "cinco.csv"].sort().join());
  },

  async "H1 what was not saved comes back after the app is killed"({ start, file, data }) {
    await writeFile(file("ventas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("ventas.csv"));
    await app.opened("ventas.csv");
    await app.type("B2", "perdido");
    const copies = path.join(data, "recovery");
    await until(async () => (await readdir(copies)).some((name) => name.endsWith(".json")), "no copy", 20); // The last one written.
    await app.stop(true);
    const again = await start();
    await again.dialog.waitFor({ timeout: 20_000 });
    assert.match(await again.dialog.textContent(), /ventas\.csv/);
    await again.keys.press("Enter");
    await again.opened("ventas.csv");
    assert.equal(await again.dirty(), true);
    assert.equal(await again.read("B2"), "perdido");
    await again.save();
    assert.equal(await text(file("ventas.csv")), "a;b\r\n1;perdido\r\n");
    assert.deepEqual(await readdir(copies), []);
    await again.close();
    await again.ended();
  },

  async "H1 what the user discards when closing is not offered"({ start, file, data }) {
    const app = await start();
    await app.type("A1", "borrador");
    const copies = path.join(data, "recovery");
    await until(async () => (await readdir(copies)).some((name) => name.endsWith(".json")), "no copy", 20); // The last one written.
    await app.close();
    await app.dialog.waitFor();
    await app.dialog.locator("button.is-danger, button[data-variant=danger], button", { hasText: "No guardar" }).first().click();
    await app.ended();
    assert.deepEqual(await readdir(copies), []);
  },

  async "H1 a page that starts again offers what was not saved, also after a crash"({ start, file, data }) {
    await writeFile(file("ventas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("ventas.csv"));
    await app.opened("ventas.csv");
    await app.type("B2", "perdido");
    // There was no time for a copy.
    await app.page.reload();
    await app.dialog.waitFor({ timeout: 20_000 });
    assert.match(await app.dialog.textContent(), /ventas\.csv/);
    await app.keys.press("Enter");
    await app.opened("ventas.csv");
    assert.deepEqual([await app.dirty(), await app.read("B2")], [true, "perdido"]);
    await app.type("A2", "también");
    assert.equal(await app.read("A2"), "también");
    const next = await app.crash();
    await next.dialog.waitFor({ timeout: 20_000 });
    await next.keys.press("Enter");
    await next.opened("ventas.csv");
    assert.deepEqual([await next.read("A2"), await next.read("B2")], ["también", "perdido"]);
    await next.save();
    assert.equal(await text(file("ventas.csv")), "a;b\r\ntambién;perdido\r\n");
    assert.deepEqual(await readdir(path.join(data, "recovery")), []);
    await next.close();
    await next.ended();
  },

  async "H1 a page that hangs closes at the second try, and what was not saved is offered"({ start, file, data }) {
    await writeFile(file("ventas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("ventas.csv"));
    await app.opened("ventas.csv");
    await app.type("B2", "perdido");
    await until(async () => (await readdir(path.join(data, "recovery"))).some((name) => name.endsWith(".json")), "no copy", 20);
    // While it answers it asks, however many times.
    await app.close();
    await app.dialog.waitFor();
    await pause(4500);
    await app.close();
    await app.keys.press("Escape");
    await app.dialog.waitFor({ state: "detached" });
    void app.page.evaluate(() => { for (;;); }).catch(() => {});
    await pause(500);
    await app.close();
    await pause(4500);
    assert.notEqual(await app.ask("window"), "none", "it closed at once");
    await app.close();
    await app.ended();
    const again = await start();
    await again.dialog.waitFor({ timeout: 20_000 });
    await again.keys.press("Enter");
    await again.opened("ventas.csv");
    assert.equal(await again.read("B2"), "perdido");
  },

  async "F5 loads nothing again under a question"({ start, file }) {
    await writeFile(file("ventas.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("ventas.csv"), { dialogs: true });
    await app.opened("ventas.csv");
    await app.type("B2", "escrito");
    await app.keys.press("Control+w");
    await app.dialog.waitFor();
    // Pressed for real. The browser had its own F5, which under a question nobody stopped.
    await app.page.evaluate(() => window.addEventListener("keydown", ({ key }) => (window.heard = key), true));
    const heard = () => app.page.evaluate(() => window.heard === "F5").catch(() => false);
    assert.equal(await app.ask("key 116"), "ok");
    await until(heard, "the page did not hear the key, or it is another page");
    await pause(1500);
    assert(await heard(), "the page loaded again");
    assert.equal(await app.tab(), "ventas.csv");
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
    // The window may be gone before the key is answered.
    await app.keys.press("Enter").catch(() => {});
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

  async "S4 Delete and copy in a filtered list leave its hidden rows"({ start, file }) {
    await cp(path.join(workbooks, "15-filter-views.xlsx"), file("filtro.xlsx"));
    const app = await start(file("filtro.xlsx"));
    await app.opened("filtro.xlsx");
    // Row 6 is hidden.
    const before = [await app.read("C5"), await app.read("C6"), await app.read("C7")];
    await app.go("C5:C7");
    await app.keys.press("Control+c");
    await app.go("K1");
    await app.keys.press("Control+v");
    await until(app.dirty, "not pasted");
    assert.deepEqual([await app.read("K1"), await app.read("K2"), await app.read("K3")], [before[0], before[2], ""]);
    await app.go("C5:C7");
    await app.keys.press("Delete");
    await pause(300);
    assert.deepEqual([await app.read("C5"), await app.read("C6"), await app.read("C7")], ["", before[1], ""]);
  },

  async "a table is filtered by its buttons, and saved so"({ start, file }) {
    await cp(path.join(workbooks, "06-tables.xlsx"), file("tabla.xlsx"));
    const app = await start(file("tabla.xlsx"));
    await app.opened("tabla.xlsx");
    // The one of "Región", with the keyboard as in Excel.
    await app.go("B1");
    await app.keys.press("Alt+ArrowDown");
    const search = app.page.locator(".filter-menu .ui-input");
    await search.waitFor();
    await app.page.locator(".filter-value").first().waitFor();
    await search.fill("Norte");
    await app.keys.press("Enter");
    await until(app.dirty, "not filtered");
    // Rows 3 and 4 are hidden.
    const before = [await app.read("D3"), await app.read("D4")];
    await app.go("D2:D5");
    await app.keys.press("Delete");
    await pause(300);
    assert.deepEqual([await app.read("D2"), await app.read("D3"), await app.read("D4"), await app.read("D5")], ["", ...before, ""]);
    await app.save();
    await app.close();
    await app.ended();
    const again = await start(file("tabla.xlsx"));
    await again.opened("tabla.xlsx");
    await again.go("B1");
    await again.keys.press("Alt+ArrowDown");
    const checked = again.page.locator(".filter-value:has(:checked), .filter-value:has([aria-checked=true])");
    await until(async () => (await checked.count()) === 1, "the filter did not come back");
    assert.match(await checked.first().textContent(), /Norte/);
  },

  async "the pictures of a workbook are seen, and go with their cells"({ start, file }) {
    await cp(path.join(workbooks, "09-images-shapes.xlsx"), file("fotos.xlsx"));
    const app = await start(file("fotos.xlsx"));
    await app.opened("fotos.xlsx");
    const drawn = () => app.page.locator(".sl-pictures img").evaluateAll((all) => all.map((one) => one.naturalWidth > 0));
    await until(async () => String(await drawn()) === "true,true", "they are not drawn");
    if (process.env.SHOTS) await app.page.screenshot({ path: path.join(process.env.SHOTS, "pictures.png") });
    const top = () => app.page.locator(".sl-pictures > div").first().evaluate((one) => one.getBoundingClientRect().top);
    const before = await top();
    // The one below is typed in through the picture.
    await app.page.locator(".sl-pictures > div").first().evaluate((one) => {
      const box = one.getBoundingClientRect();
      if (document.elementFromPoint(box.x + 5, box.y + 5)?.closest(".sl-pictures")) throw new Error("it takes the pointer");
    });
    await app.go("A1:A2");
    await app.keys.press("Shift+Space");
    await app.keys.press("Control+Shift+Equal");
    await until(async () => (await top()) > before + 20, "it did not move");
  },

  async "H4 what Excel copies keeps its values, and goes back to it with them"({ start, file }) {
    const app = await start();
    const example = (name) => readFile(path.join(tauri, "tests/clipboard", name), "utf8");
    await writeFile(file("copied.html"), clipboardHtml(await example("excel.html")));
    await writeFile(file("copied.xml"), await example("excel.xml"));
    const formats = `HTML Format=${file("copied.html")}|XML Spreadsheet=${file("copied.xml")}`;
    assert.equal(await app.ask(`clipboard ${formats}`), "ok");
    await app.go("A1");
    await app.keys.press("Control+v");
    await until(app.dirty, "not pasted");
    assert.equal(await app.read("A1"), "08001");
    assert.equal(await app.read("B1"), "1234567890123456789");
    assert.equal(await app.read("A2"), "12,345%");
    assert.equal(await app.read("B2"), "1234,567");
    await app.go("A1:C6");
    await app.keys.press("Control+c");
    const out = file("out.html");
    await until(async () => (await app.ask(`copied HTML Format=${out}`)) === "ok" && (await text(out)).includes("x:num"), "not copied");
    const html = await text(out);
    assert.match(html, /<td x:str="?"?[^>]*mso-number-format[^>]*>08001</);
    assert.match(html, /x:num="1234\.567"/);
    assert.match(html, /mso-displayed-decimal-separator/);
  },

  async "P1 what Excel copies keeps its values however it is pasted"({ start, file }) {
    const app = await start();
    const { page, keys, dialog } = app;
    const example = (name) => readFile(path.join(tauri, "tests/clipboard", name), "utf8");
    await writeFile(file("copied.html"), clipboardHtml(await example("excel.html")));
    await writeFile(file("copied.xml"), await example("excel.xml"));
    assert.equal(await app.ask(`clipboard HTML Format=${file("copied.html")}|XML Spreadsheet=${file("copied.xml")}`), "ok");
    const ways = {
      "Ctrl+V": () => keys.press("Control+v"),
      "Shift+Insert": () => keys.press("Shift+Insert"),
      "Ctrl+Shift+V": () => keys.press("Control+Shift+v"),
      menu: async (cell) => {
        await app.clickCell(cell, { button: "right" });
        await page.getByRole("menuitem", { name: /^Pegar(?! valores| especial)/ }).first().click();
      },
      "menu, values": async (cell) => {
        await app.clickCell(cell, { button: "right" });
        await page.getByRole("menuitem", { name: /^Pegar valores/ }).first().click();
      },
      search: async () => {
        await keys.press("Control+k");
        await keys.type("Pegar");
        await page.getByRole("option", { name: /^Pegar(?! valores| especial)/ }).first().click();
      },
      special: async () => {
        await keys.press("Control+Alt+v");
        await dialog.waitFor();
        await dialog.getByText("Valores", { exact: true }).click();
        await keys.press("Enter");
        await dialog.waitFor({ state: "detached" });
      },
    };
    for (const [name, way] of Object.entries(ways)) {
      await app.go("A1:C6");
      await keys.press("Delete");
      await app.go("A1");
      assert.equal(await app.read("A1"), "", name);
      await way("A1");
      await until(async () => (await app.read("A1")) !== "", `${name} did nothing`);
      const got = [];
      for (const cell of ["A1", "B1", "C1", "A2", "B2", "A6"]) got.push(await app.read(cell));
      const values = ["08001", "1234567890123456789", "00123", "0,12345", "1234,567", "un texto que no cabe en su columna"];
      // With its format, a percentage is written as one.
      assert.deepEqual(got.map((one) => one.replace(/^'/, "").replace("12,345%", "0,12345")), values, name);
    }
  },

  async "P2 a paste that waits does not go to another workbook, nor over what is typed"({ start, file }) {
    await writeFile(file("uno.csv"), "a;b\r\n1;2\r\n");
    await writeFile(file("dos.csv"), "c;d\r\n3;4\r\n");
    const app = await start(file("uno.csv"), file("dos.csv"));
    const { page, keys } = app;
    await app.opened("dos.csv");
    // As when another program has the clipboard, until `free`.
    await page.evaluate(async () => {
      await navigator.clipboard.writeText("pegado");
      const read = navigator.clipboard.read.bind(navigator.clipboard);
      navigator.clipboard.read = (...given) => new Promise((resolve) => { window.free = () => resolve(read(...given)); });
    });
    const told = (message) => until(async () => /No se ha pegado nada/.test(await app.said()), message);
    await app.go("A1");
    await keys.press("Control+Shift+v");
    await page.locator(".tab").first().click();
    await app.opened("uno.csv");
    await page.evaluate(() => window.free());
    await told("nothing said of the other workbook");
    assert.equal(await app.read("A1"), "a");
    await page.locator(".tab").last().click();
    await app.opened("dos.csv");
    assert.equal(await app.read("A1"), "c");
    await page.locator(".notice button").last().click();
    await app.go("A1");
    await keys.press("Control+Shift+v");
    await keys.type("escrito");
    await keys.press("Enter");
    await page.evaluate(() => window.free());
    await told("nothing said of what is typed");
    assert.equal(await app.read("A1"), "escrito");
    // Going on to the next cell is not a reason.
    await app.go("B1");
    await keys.press("Control+Shift+v");
    await keys.press("ArrowDown");
    await page.evaluate(() => window.free());
    await until(async () => (await app.read("B1")) === "pegado", "not pasted where it was asked for");
    assert.equal(await app.read("B2"), "4");
  },

  async "what is typed is what stays"({ start }) {
    const app = await start();
    await app.type("A1", "1234.5");
    await app.type("A2", "=A1&\"\"");
    assert.equal(await app.read("A1"), "'1234.5");
    await app.type("B1", "08001");
    assert.match(await app.said(), /08001/);
    assert.equal(await app.read("B1"), "8001");
    // The format of texts, from an example.
    await app.type("C1", "x");
    await app.go("C1:C3");
    await app.keys.press("Control+1");
    await app.dialog.waitFor();
    await app.dialog.getByText("Texto", { exact: true }).first().click();
    await app.dialog.getByRole("button", { name: "Aceptar" }).click();
    await app.dialog.waitFor({ state: "detached" });
    await app.type("C2", "08001");
    await app.type("C3", "12%");
    assert.equal(await app.read("C2"), "08001");
    assert.equal(await app.read("C3"), "12%");
  },

  async "S6 a file changed by another program is asked about"({ start, file }) {
    await writeFile(file("lista.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("lista.csv"));
    await app.opened("lista.csv");
    await app.type("B2", "mío");
    const other = "a;b\r\n1;2\r\n5;6\r\n";
    await writeFile(file("lista.csv"), other);
    await app.keys.press("Control+s");
    await app.dialog.waitFor();
    await app.keys.press("Escape");
    await app.dialog.waitFor({ state: "detached" });
    assert.equal(await text(file("lista.csv")), other);
    assert.equal(await app.dirty(), true);
    await app.keys.press("Control+s");
    await app.dialog.getByRole("button", { name: "Sobrescribir" }).click();
    await until(async () => (await text(file("lista.csv"))) === "a;b\r\n1;mío\r\n", "not overwritten");
  },

  async "H5 a CSV with a formula asks before losing them"({ start, file }) {
    await writeFile(file("lista.csv"), "a;b\r\n1;2\r\n");
    const app = await start(file("lista.csv"));
    await app.opened("lista.csv");
    await app.type("C2", "=A2+B2");
    await app.keys.press("Control+s");
    await app.dialog.waitFor();
    assert.equal(await text(file("lista.csv")), "a;b\r\n1;2\r\n");
    await app.dialog.getByRole("button", { name: "Guardar solo los valores" }).click();
    await until(async () => (await text(file("lista.csv"))) === "a;b;\r\n1;2;3\r\n", "values not saved");
    // The formula is only here.
    assert.equal(await app.dirty(), true);
    assert.equal(await app.read("C2"), "=A2+B2");
  },

  async "a small CSV that opens in a window that is there does not stay loading"({ start, file }) {
    const app = await start();
    for (const name of ["uno.csv", "dos.csv", "tres.csv", "cuatro.csv"]) {
      await writeFile(file(name), "a;b\r\n1;2\r\n");
      await app.ask(`run ${file(name)}`);
      await app.opened(name);
      await until(async () => !(await app.page.locator(".loading").count()), `${name} stays loading`);
    }
  },

  async "the window says which build it is"({ start }) {
    const [, name, version] = /^(Sheetlight(?: \D+)?) (\S+)$/.exec(process.env.SHEETLIGHT_EDITION ?? "Sheetlight 1.0.0");
    const app = await start();
    await until(async () => (await app.page.title()).endsWith(name), "another name in the title");
    assert.deepEqual(await app.page.locator(".edition").allTextContents(), name === "Sheetlight" ? [] : [name.replace("Sheetlight ", "")]);
    await app.page.locator("button.mark").click();
    await app.page.getByRole("menuitem", { name: "Acerca de" }).click();
    assert((await app.page.locator(".about").textContent()).includes(`${name} ${version}`));
    assert.deepEqual(app.errors, []);
  },
};

// `SHEETLIGHT_PART=2/3` runs the second third of them, so that several go at once.
// The hidden desktops of all of them have the same clipboard (not that of the user), so those that use it go in the first one.
const [part, parts] = (process.env.SHEETLIGHT_PART ?? "1/1").split("/").map(Number);
const every = Object.entries({ ...tests, ...typing, ...rules, ...marks, ...formats, ...day, ...lists, ...print, ...refused });
const copies = every.filter(([, test]) => /Control\+(Shift\+|Alt\+)?[cxv]"|Pegar|clipboard/i.test(String(test)));
const others = every.filter((one) => !copies.includes(one));
// As many in each one, those of the clipboard among them.
const size = Math.ceil(every.length / parts);
const first = [...copies, ...others.slice(0, Math.max(0, size - copies.length))];
const rest = others.filter((one) => !first.includes(one));
const all = part === 1 ? first : rest.filter((_, i) => i % (parts - 1) === part - 2);
if (parts > 1) console.log(`${all.length} of ${every.length} tests, ${copies.length} with the clipboard`);
process.exit((await run(exe, Object.fromEntries(all), process.argv[2])) ? 1 : 0);
