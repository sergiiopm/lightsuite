/**
 * A day of work with the keyboard and the mouse, and the same done by Excel (`files/day.py`, whose results are in
 * `files/day.json`): values, formulas in English and in Spanish, and what the cells show.
 */
import assert from "node:assert/strict";
import { cp, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UNITED_STATES, pause, until } from "./harness.mjs";

const files = path.join(path.dirname(fileURLToPath(import.meta.url)), "files");

/** What every cell of the workbook has: its formula and what it shows. The hidden rows of a sheet are in `hidden`, and where its filter is in `filters`. */
export const snapshot = (page, name) => page.evaluate(async (file) => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  let info;
  for (let doc = 1; doc < 20 && !info?.path?.endsWith(file); doc += 1) info = await invoke("engine_get_document_info", { doc }).catch(() => info);
  const cells = {};
  const hidden = {};
  const filters = {};
  for (const { id, name: sheet } of info.sheets) {
    cells[sheet] = {};
    const asked = [];
    for (let row = 0; row < 24; row += 1) for (let col = 0; col < 9; col += 1) asked.push(invoke("engine_get_cell", { doc: info.doc, sheet: id, cell: { row, col } }));
    for (const { row, col, input, display } of await Promise.all(asked)) if (input) cells[sheet][`${"ABCDEFGHI"[col]}${row + 1}`] = [input, display];
    const { rowOverrides, autoFilter } = await invoke("engine_get_sheet_info", { doc: info.doc, sheet: id });
    filters[sheet] = autoFilter?.range ?? null;
    hidden[sheet] = rowOverrides.filter((row) => row.hidden).map((row) => row.index + 1);
  }
  return { cells, hidden, filters };
}, name);

export const day = {
  async "a day of work is the same as in Excel"({ start, file }) {
    const { typed, filled, excel } = JSON.parse(await readFile(path.join(files, "day.json"), "utf8"));
    const book = file("day.xlsx");
    await cp(path.join(files, "day.xlsx"), book);
    await cp(path.join(files, "prices.xlsx"), file("prices.xlsx"));
    const app = await start(book, file("prices.xlsx"), { region: UNITED_STATES });
    const { page, keys } = app;
    const tab = (name) => page.locator(".tab", { hasText: name }).click().then(() => app.opened(name));
    const sheet = async (name) => {
      await page.locator(".sheet", { hasText: name }).click();
      await until(async () => (await page.locator(".sheet[aria-selected=true]").textContent()) === name, `${name} is not open`);
    };
    await until(async () => (await app.tabs()) === 2, "both files are not open");
    await tab("day.xlsx");
    const before = await snapshot(page, "day.xlsx");

    // Two rows under the table, one after another, with the numbers in the keypad.
    await sheet("Pedidos");
    await app.go("A8");
    for (const [cell, text] of typed.Pedidos) {
      if (/^[\d.]+$/.test(text)) await app.keypad(text, ",");
      else await keys.type(text);
      await keys.press(cell.startsWith("D") ? "Enter" : "Tab");
      if (cell === "D8") await until(async () => (await page.locator(".name-box input").inputValue()) === "A9", "Enter did not go back to the first column");
    }
    for (const name of ["Resumen", "Stock"]) {
      await sheet(name);
      for (const [cell, text] of typed[name]) {
        await app.go(cell);
        await keys.type(text);
        await keys.press("Enter");
      }
    }
    // Dragging the corner of the selection. Its columns are 89 px wide.
    await sheet("Resumen");
    const corner = async (cell) => {
      const { x, y } = await page.locator("[data-grid-host]").boundingBox();
      return [x + 33 + (cell.charCodeAt(0) - 64) * 89 - 1, y + 20 + Number(cell.slice(1)) * 20 - 1];
    };
    for (const [source, last] of filled) {
      await app.go(source);
      await page.mouse.move(...(await corner(source.split(":").pop())));
      await page.mouse.down();
      const [x, y] = await corner(last);
      await page.mouse.move(x - 40, y - 10, { steps: 5 });
      await page.mouse.up();
    }
    // From the other workbook, and from the same sheet.
    await tab("prices.xlsx");
    await app.go("A1:C4");
    await keys.press("Control+c");
    await tab("day.xlsx");
    await app.go("A20");
    await keys.press("Control+v");
    await until(async () => (await app.read("C23")) !== "", `not pasted: ${await app.said()}`);
    await app.go("D1:E6");
    await keys.press("Control+c");
    await app.go("H1");
    await keys.press("Control+v");
    await until(async () => (await app.read("I6")) !== "", "not pasted");
    // The list, sorted by one column and filtered by another, with its buttons.
    await sheet("Stock");
    await app.go("C1");
    await keys.press("Alt+ArrowDown");
    await page.locator(".filter-value").first().waitFor();
    await page.getByRole("menuitem", { name: "Ordenar de Z a A" }).click();
    await until(async () => (await app.read("A2")) === "Arroz", "not sorted");
    await app.go("B1");
    await keys.press("Alt+ArrowDown");
    await page.locator(".filter-value").first().waitFor();
    await page.locator(".filter-menu .ui-input").fill("Fresco");
    await keys.press("Enter");
    await until(async () => (await snapshot(page, "day.xlsx")).hidden.Stock.length > 0, "not filtered");

    const after = await snapshot(page, "day.xlsx");
    const wrong = [];
    for (const [name, found] of Object.entries(excel.cells)) {
      for (const cell of new Set([...Object.keys(found), ...Object.keys(after.cells[name])])) {
        const [formula, , shown] = found[cell] ?? ["", "", ""];
        const [input, display] = after.cells[name][cell] ?? ["", ""];
        // The engine has the cells of a table where Excel has its name. What the file says is for `day.py check`.
        const same = input === formula || /\[|\(Pedidos\)/.test(formula);
        if (!same || display !== shown) wrong.push(`${name}!${cell}: ${input} (${display}) instead of ${formula} (${shown})`);
      }
    }
    assert.deepEqual(after.hidden.Stock, excel.hidden);
    // What the formula bar says of the formulas is what Excel in Spanish says.
    await sheet("Resumen");
    for (const [cell, text] of typed.Resumen.filter(([, text]) => text.startsWith("="))) {
      if (!text.includes("Pedidos")) assert.equal(await app.read(cell), text);
      assert.equal(text, excel.cells.Resumen[cell][1]);
    }

    // All of it undone, and done again.
    const undo = page.locator("button[aria-label^=Deshacer]").first();
    const redo = page.locator("button[aria-label^=Rehacer]").first();
    const all = async (button, key) => {
      for (let i = 0; i < 120 && !(await button.isDisabled()); i += 1) {
        await keys.press(key);
        await pause(40);
      }
      await pause(200);
      assert.ok(await button.isDisabled(), "there is more");
    };
    await all(undo, "Control+z");
    assert.deepEqual(await snapshot(page, "day.xlsx"), before);
    await all(redo, "Control+y");
    assert.deepEqual(await snapshot(page, "day.xlsx"), after);
    await app.save();
    if (process.env.SHEETLIGHT_KEEP) await cp(book, process.env.SHEETLIGHT_KEEP);
    const again = await start(book, { region: UNITED_STATES });
    await again.opened("day.xlsx");
    assert.deepEqual(await snapshot(again.page, "day.xlsx"), after);
    assert.deepEqual(wrong, []);
  },
};
