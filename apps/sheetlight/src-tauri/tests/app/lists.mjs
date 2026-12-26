/** What is done to more cells than one: sorting, filtering, replacing and filling, and what has to stay as it was. */
import assert from "node:assert/strict";
import { cp, readFile } from "node:fs/promises";
import path from "node:path";
import { snapshot } from "./day.mjs";
import { tauri, until } from "./harness.mjs";

const common = path.join(tauri, "tests/common");

/** The middle of a cell on the screen, or the button of its filter, with the sizes that its sheet has. */
async function pointOf(page, name, cell, button = false) {
  const [, letter, row] = /^([A-Z])(\d+)$/.exec(cell);
  const at = await page.evaluate(async ([file, col, rows]) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    let info;
    for (let doc = 1; doc < 20 && !info?.path?.endsWith(file); doc += 1) info = await invoke("engine_get_document_info", { doc }).catch(() => info);
    const sheet = await invoke("engine_get_sheet_info", { doc: info.doc, sheet: info.activeSheet });
    const size = (list, usual, index) => { const own = list.find((one) => one.index === index); return own?.hidden ? 0 : own?.size ?? usual; };
    const middle = (list, usual, index) => Array.from({ length: index }, (_, i) => size(list, usual, i)).reduce((a, b) => a + b, 0) + size(list, usual, index) / 2;
    return { x: middle(sheet.colOverrides, sheet.defaultColWidth, col), half: size(sheet.colOverrides, sheet.defaultColWidth, col) / 2, y: middle(sheet.rowOverrides, sheet.defaultRowHeight, rows) };
  }, [name, letter.charCodeAt(0) - 65, Number(row) - 1]);
  const box = await page.locator("[data-grid-host]").boundingBox();
  return [box.x + 38 + at.x + (button ? at.half - 10 : 0), box.y + 20 + at.y];
}

async function choose(page, item) {
  await page.getByRole("button", { name: "Ordenar y filtrar" }).click();
  await page.locator("[role^=menuitem]", { hasText: item }).first().click();
}

const around = async ({ start, file }) => {
  await cp(path.join(common, "around.xlsx"), file("around.xlsx"));
  const app = await start(file("around.xlsx"));
  await app.opened("around.xlsx");
  const inputs = async () => Object.fromEntries(Object.entries((await snapshot(app.page, "around.xlsx")).cells.Lista).map(([cell, [input]]) => [cell, input]));
  return { app, inputs };
};

/** Column E of the list, as numbers and formulas. */
const totals = (cells) => [6, 7, 8, 9].map((row) => cells[`E${row}`]);

export const lists = {
  async "S1 a list is sorted and filtered with the mouse, and nothing around it moves"(given) {
    const excel = JSON.parse(await readFile(path.join(common, "around.json"), "utf8"));
    const { app, inputs } = await around(given);
    const { page } = app;
    const before = await inputs();
    await page.mouse.click(...(await pointOf(page, "around.xlsx", "C8")));
    await choose(page, "Ordenar de A a Z");
    await until(app.dirty, "nothing was sorted");
    assert.deepEqual(await inputs(), excel.sorted);
    await page.mouse.click(...(await pointOf(page, "around.xlsx", "D8")));
    await choose(page, "Filtro");
    await until(async () => (await snapshot(page, "around.xlsx")).filters.Lista, "no filter");
    assert.deepEqual((await snapshot(page, "around.xlsx")).filters.Lista, { r0: 4, c0: 2, r1: 8, c1: 4 });
    await app.save();
    // Another sheet in between.
    await page.locator(".sheet", { hasText: "Otra" }).click();
    await page.locator(".sheet", { hasText: "Lista" }).click();
    await app.keys.press("Control+z");
    await app.keys.press("Control+z");
    await until(async () => JSON.stringify(await inputs()) === JSON.stringify(before), "undo did not give everything back");
  },

  async "S2 a column of a list asks before it leaves its rows"(given) {
    const { app, inputs } = await around(given);
    const { page } = app;
    const before = await inputs();
    const drag = async () => {
      await page.mouse.move(...(await pointOf(page, "around.xlsx", "E6")));
      await page.mouse.down();
      await page.mouse.move(...(await pointOf(page, "around.xlsx", "E9")), { steps: 4 });
      await page.mouse.up();
      await choose(page, "Ordenar de A a Z");
      await app.dialog.waitFor();
    };
    await drag();
    assert.match(await app.dialog.textContent(), /E6:E9.*C5:E9/);
    await app.keys.press("Escape");
    assert.deepEqual(await inputs(), before);
    await drag();
    await app.keys.press("Enter");
    await until(app.dirty, "nothing was sorted");
    const sorted = await inputs();
    assert.deepEqual(totals(sorted), ["19", "25", "=10+20", "41"]);
    assert.deepEqual([6, 7, 8, 9].map((row) => sorted[`C${row}`]), ["Pera", "Coco", "Kiwi", "Uva"]);
    await app.keys.press("Control+z");
    await until(async () => JSON.stringify(await inputs()) === JSON.stringify(before), "not undone");
    await drag();
    await app.dialog.getByRole("button", { name: "Ordenar solo lo seleccionado" }).click();
    await until(app.dirty, "nothing was sorted");
    const only = await inputs();
    assert.deepEqual([totals(only), only.C6], [["19", "25", "=10+20", "41"], "Uva"]);
  },

  async "H1 all is replaced, in the sheet, in a selection and in formulas, and comes back"(given) {
    const { app, inputs } = await around(given);
    const { page, keys } = app;
    const before = await inputs();
    const replace = async (what, by) => {
      await keys.press("Control+h");
      await page.getByLabel("Buscar", { exact: false }).locator("visible=true").first().waitFor();
      const fields = page.locator(".find input:not([type=checkbox])");
      await fields.nth(0).fill(what);
      await fields.nth(1).fill(by);
      await page.locator(".find").getByRole("button", { name: "Reemplazar todo" }).click();
    };
    await replace("Sur", "South");
    await until(async () => /3 reemplazos/.test(await app.said()), "nothing was said");
    let now = await inputs();
    assert.deepEqual([now.A5, now.D6, now.D9, now.A6], ["South", "South", "South", "Norte"]);
    await keys.press("Escape");
    await keys.press("Control+z");
    await until(async () => JSON.stringify(await inputs()) === JSON.stringify(before), "not undone");
    await app.go("D5:D9");
    await replace("Sur", "South");
    await until(async () => (await inputs()).D9 === "South", "the selection was not replaced");
    now = await inputs();
    assert.deepEqual([now.A5, now.D6], ["Sur", "South"]);
    await keys.press("Escape");
    await app.go("A1");
    await replace("SUMA(", "MAX(");
    await until(async () => (await inputs()).E11 === "=MAX(E6:E9)", "the formulas were not replaced");
    assert.deepEqual(app.errors, []);
  },

  async "keys Ctrl+D, Ctrl+R and Alt+= as in Excel, and not in the rows that a filter hides"(given) {
    const { app, inputs } = await around(given);
    const { page, keys } = app;
    const has = (wanted, message) => until(async () => { const now = await inputs(); return Object.entries(wanted).every(([cell, input]) => now[cell] === input); }, message);
    await app.go("E10");
    await keys.press("Alt+=");
    await until(async () => (await page.locator("textarea").first().inputValue()) === "=SUMA(E6:E9)", "no proposal");
    await keys.press("Enter");
    await has({ E10: "=SUM(E6:E9)" }, "one total");
    await keys.press("Control+z");
    await app.go("A20:B22");
    for (const number of "2345") {
      await keys.type(number);
      await keys.press("Tab");
    }
    await has({ B21: "5" }, "the numbers");
    await keys.press("Alt+=");
    await has({ A22: "=SUM(A20:A21)", B22: "=SUM(B20:B21)" }, "several totals");
    await keys.press("Control+z");
    await until(async () => (await inputs()).A22 === undefined, "the totals are not undone");
    await app.type("A22", "=A20*2");
    await app.go("A22:C22");
    await keys.press("Control+r");
    await has({ B22: "=B20*2", C22: "=C20*2" }, "to the right");
    await app.go("A22:A23");
    await keys.press("Control+d");
    await has({ A23: "=A21*2" }, "down");
    await app.go("A1");
    await page.mouse.click(...(await pointOf(page, "around.xlsx", "D6")));
    await choose(page, "Filtro");
    // The button is at the end of its header.
    await page.mouse.click(...(await pointOf(page, "around.xlsx", "D5", true)));
    await page.locator(".filter-value", { hasText: "Norte" }).locator("input, [role=checkbox]").first().click();
    await page.locator(".filter-menu input.ui-input").press("Enter");
    await until(async () => (await snapshot(page, "around.xlsx")).hidden.Lista.length > 0, "nothing is hidden");
    const before = await inputs();
    await app.go("E6:E9");
    await keys.press("Control+d");
    await until(async () => (await inputs()).E9 === before.E6, "not filled");
    const after = await inputs();
    const north = [6, 7, 8, 9].filter((row) => before[`D${row}`] === "Norte");
    assert(north.length > 0);
    assert.deepEqual(north.map((row) => after[`E${row}`]), north.map((row) => before[`E${row}`]));
    await app.go("E10");
    await keys.press("Alt+=");
    await until(async () => (await page.locator("textarea").first().inputValue()) === "=SUBTOTALES(9;E6:E9)", "no proposal under a filter");
    await keys.press("Enter");
    await has({ E10: "=SUBTOTAL(9,E6:E9)" }, "the total of what is seen");
    assert.deepEqual(app.errors, []);
  },

  async "keys Ctrl+Alt+V opens paste special and writes nothing, and AltGr writes its characters"({ start }) {
    const app = await start();
    await app.type("B2", "7");
    await app.go("B2");
    await app.keys.press("Control+c");
    await app.keys.press("Control+Alt+v");
    await app.dialog.waitFor();
    await app.keys.press("Escape");
    await app.dialog.waitFor({ state: "detached" });
    assert.equal(await app.read("B2"), "7");
    // As Windows sends them, with Ctrl and Alt down.
    const session = await app.page.context().newCDPSession(app.page);
    for (const [cell, key, code, number] of [["C2", "€", "KeyE", 69], ["C3", "@", "Digit2", 50], ["C4", "#", "Digit3", 51]]) {
      await app.go(cell);
      const event = { key, code, windowsVirtualKeyCode: number, modifiers: 3 };
      await session.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, text: key });
      await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
      await app.keys.press("Enter");
      assert.equal(await app.read(cell), key);
    }
    assert.deepEqual(app.errors, []);
  },
};
