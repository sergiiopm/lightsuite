/** Keypad, region, formulas in Spanish and where the keys go: what a person types, with real keys. */
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SPAIN, UNITED_STATES, pause, until, workbooks } from "./harness.mjs";

const shows = (app, cell, text) => app.go(cell).then(() => until(async () => (await app.shown()) === text, `${cell} is not ${text}`));

/** Settings that somebody left before the app starts, as they choose them. */
async function choose(app, label, option) {
  await app.keys.press("Control+k");
  await app.keys.type("Opciones");
  await app.keys.press("Enter");
  await app.dialog.waitFor();
  await app.dialog.getByLabel(label, { exact: true }).selectOption({ label: option });
  await app.keys.press("Escape");
  await app.dialog.waitFor({ state: "detached" });
}

export const typing = {
  async "B1 the decimal key of the keypad writes the mark of the region"({ start }) {
    for (const [region, mark] of [[SPAIN, ","], [UNITED_STATES, "."]]) {
      const app = await start({ region });
      // Whatever the layout of the keyboard says with that key.
      for (const [row, [text, said]] of [["12.5", "."], ["1.250", "."], ["9.99", ","], ["1234.5", ","]].entries()) {
        await app.go(`A${row + 1}`);
        await app.keypad(text, said);
        await app.keys.press("Enter");
        assert.equal(await app.read(`A${row + 1}`), text.replace(".", mark).replace(/0$/, ""));
      }
      // Now the formula bar, and a formula.
      await app.go("B1");
      await app.page.locator(".formula textarea").click();
      await app.keypad("7.5", mark === "," ? "." : ",");
      await app.keys.press("Enter");
      assert.equal(await app.read("B1"), `7${mark}5`);
      await app.go("B2");
      await app.keys.type("=A1*");
      await app.keypad("1.5");
      await app.keys.press("Enter");
      assert.equal(await app.read("B2"), `=A1*1${mark}5`);
      await shows(app, "B2", `18${mark}75`);
      // F2, and the key in the middle.
      await app.go("B1");
      await app.keys.press("F2");
      await until(async () => (await app.page.locator(".formula textarea").inputValue()) === `7${mark}5`, "F2 did not open the cell");
      await app.keys.press("Home");
      await app.keypad(".");
      assert.equal(await app.page.locator(".formula textarea").inputValue(), `${mark}7${mark}5`);
      await app.keys.press("Escape");
      // A field of a dialog.
      await app.go("C1");
      await app.keys.press("Control+k");
      await app.keys.type("Ancho de columna");
      await app.keys.press("Enter");
      await app.dialog.waitFor();
      const field = app.dialog.locator("input");
      await field.press("Control+a");
      await app.keypad("20.5", mark === "," ? "." : ",");
      assert.equal(await field.inputValue(), `20${mark}5`);
      await app.keys.press("Enter");
      await app.dialog.waitFor({ state: "detached" });
      // Without NumLock the same key is Delete.
      await app.go("A1");
      await app.keypad("Delete");
      await pause(150);
      assert.equal(await app.read("A1"), "");
      await app.stop();
    }
  },

  async "the region of Windows says how numbers and dates are written"({ start, file }) {
    const app = await start({ region: UNITED_STATES, dialogs: true });
    await app.type("A1", "1,234.5");
    await shows(app, "A1", "1,234.50");
    await app.type("A2", "3/4/2026");
    await shows(app, "A2", "3/4/2026");
    assert.equal(await app.read("A2"), "3/4/2026");
    await app.type("A3", "=SUMA(1,2)");
    await shows(app, "A3", "3");
    assert.equal(await app.read("A3"), "=SUMA(1,2)");
    await app.type("A4", "=A2");
    await app.type("A5", "=HOY()-HOY()+1.5");
    await shows(app, "A4", "3/4/2026");
    // It changes at once in what is open.
    await choose(app, "Formato de números y fechas", "Español");
    await shows(app, "A1", "1.234,50");
    await shows(app, "A2", "04/03/2026");
    assert.equal(await app.read("A2"), "04/03/2026");
    assert.equal(await app.read("A3"), "=SUMA(1;2)");
    await app.type("B1", "2,5");
    assert.equal(await app.read("B1"), "2,5");
    await choose(app, "Funciones", "Inglés");
    assert.equal(await app.read("A3"), "=SUM(1;2)");
    await app.type("B2", "=1=1");
    await shows(app, "B2", "TRUE");
    await choose(app, "Formato de números y fechas", "Como Windows");
    await choose(app, "Funciones", "Español");
    await shows(app, "B2", "VERDADERO");
    assert.equal(await app.read("A3"), "=SUMA(1,2)");
    // A CSV has the marks of the region too.
    await app.keys.press("F12");
    await app.answer(file("salida.csv"));
    await app.dialog.getByRole("button", { name: "Guardar solo los valores" }).click();
    const csv = await until(() => readFile(file("salida.csv"), "utf8"), "not saved");
    assert.deepEqual(csv.replace("\ufeff", "").split(/\r?\n/).slice(0, 3), ['"1,234.50",2.5', "3/4/2026,VERDADERO", "3,"], csv);
    // Amounts with the currency of the region, and the negative ones in parentheses with their place kept.
    await app.type("D1", "-$5.5");
    await shows(app, "D1", "($5.50)");
    await app.type("D2", "$1,234");
    await shows(app, "D2", "$1,234 ");
  },

  async "numbers that do not fit give decimals away or widen the column, as in Excel"({ start }) {
    const app = await start();
    const width = async (cell) => {
      await app.go(cell);
      await app.keys.press("Control+k");
      await app.keys.type("Ancho de columna");
      await app.keys.press("Enter");
      await app.dialog.waitFor();
      const size = Number((await app.dialog.locator("input").inputValue()).replace(",", "."));
      await app.keys.press("Escape");
      await app.dialog.waitFor({ state: "detached" });
      return size;
    };
    const usual = await width("Z1");
    const typed = { A: "25/12/2026 10:30", B: "1.234.567,50 €", C: "12345678901", D: "3,14159265358979", E: "=1/3", F: "un texto muy largo en esta celda", G: "=HOY()+0,5", H: "=1234567,891" };
    for (const [col, text] of Object.entries(typed)) await app.type(`${col}2`, text);
    const wider = {};
    for (const col of Object.keys(typed)) wider[col] = (await width(`${col}2`)) > usual;
    assert.deepEqual(wider, { A: true, B: true, C: true, D: false, E: false, F: false, G: true, H: false });
    // It is undone with what was typed, in one step.
    await app.type("J2", "25/12/2026 10:30");
    await until(async () => (await width("J2")) > usual, "it was not widened");
    await app.keys.press("Control+z");
    await until(async () => (await width("J2")) === usual, "it stays wide");
    assert.equal(await app.read("J2"), "");
    assert.equal(await app.read("H2"), "=1234567,891");
  },

  async "B9 formulas in Spanish are what Excel in Spanish understands"({ start, file }) {
    await writeFile(file("datos.csv"), "clave;valor\r\na;1,5\r\nb;2,5\r\n");
    const app = await start(file("datos.csv"));
    await app.opened("datos.csv");
    for (const [cell, typed, shown] of [
      ["D1", "=SUMA(1;2)", "3"],
      ["D2", '=SI(B2>1,2;"sí";"no")', "sí"],
      ["D3", '=BUSCARV("b";A2:B3;2;FALSO)', "2,5"],
      ["D4", "=SUMA({1\\2;3\\4})", "10"],
      ["D5", "=VERDADERO", "VERDADERO"],
      ["D6", '=BUSCARV("z";A2:B3;2;FALSO)', "#N/D"],
      ["D7", "=PROMEDIO(B2:B3)", "2"],
      ["D8", "=B2*1,21", "1,815"],
    ]) {
      await app.type(cell, typed);
      await shows(app, cell, shown);
      assert.equal(await app.read(cell), typed);
    }
    // In English it is understood when it can only be that.
    await app.type("E1", "=SUM(B2,B3)");
    assert.equal(await app.read("E1"), "=SUMA(B2;B3)");
    await app.type("E2", "=sumar.si(A2:A3;\"a\";B2:B3)");
    assert.equal(await app.read("E2"), "=SUMAR.SI(A2:A3;\"a\";B2:B3)");
    // Cells picked with the mouse, and the list of functions with its help.
    await app.go("E3");
    await app.keys.type("=sum");
    const options = app.page.locator("[role=listbox] [role=option]");
    await until(async () => (await options.allTextContents()).some((one) => one.startsWith("SUMA")), "SUMA is not offered");
    await app.keys.press("Tab");
    assert.equal(await app.page.locator(".formula textarea").inputValue(), "=SUMA(");
    await app.clickCell("B2");
    await app.keys.type(";");
    await app.clickCell("B3");
    await app.keys.press("Enter");
    assert.equal(await app.read("E3"), "=SUMA(B2;B3)");
    // What is not understood says which part, and what was probably meant.
    await app.go("E4");
    await app.keys.type("=PROMEDO(B2:B3)");
    await app.keys.press("Enter");
    await app.dialog.waitFor();
    assert.match(await app.dialog.textContent(), /PROMEDO/);
    await app.dialog.getByRole("button", { name: "Usar PROMEDIO" }).click();
    await app.keys.press("Enter");
    await shows(app, "E4", "2");
    // Region of the US with the names in Spanish.
    await app.stop();
    const other = await start({ region: UNITED_STATES });
    await other.type("A1", "=SI(1.5>1,SUMA({1,2;3,4}),0)");
    await shows(other, "A1", "10");
    assert.equal(await other.read("A1"), "=SI(1.5>1,SUMA({1,2;3,4}),0)");
  },

  async "after any box, menu or dialog, what is typed goes to the cells"({ start, file }) {
    await cp(path.join(workbooks, "06-tables.xlsx"), file("tablas.xlsx"));
    const app = await start(file("tablas.xlsx"));
    const { page, keys } = app;
    await app.opened("tablas.xlsx");
    await keys.press("Shift+F11");
    const sheet = () => page.locator(".sheet[aria-selected=true]").textContent();
    const own = await sheet();
    const first = await page.locator(".sheet").first().textContent();
    const box = page.locator(".name-box input");
    const palette = async (text) => {
      await keys.press("Control+k");
      await keys.type(text);
      await keys.press("Enter");
    };
    const name = async (cell) => {
      await box.click();
      await keys.type(cell);
      await keys.press("Enter");
    };
    const ways = {
      "the name box": () => name("C3"),
      "the name box, to another sheet": async () => {
        await name(`'${first}'!K40`);
        await until(async () => (await sheet()) === first, "the sheet did not change");
      },
      "the name box, back": async () => {
        await name(`'${own}'!C4`);
        await until(async () => (await sheet()) === own, "the sheet did not change");
      },
      "Escape in the name box": async () => {
        await box.click();
        await keys.type("Z9");
        await keys.press("Escape");
      },
      "the search, Escape": async () => {
        await keys.press("Control+k");
        await keys.press("Escape");
      },
      "the search, to a cell": () => palette("C6"),
      "Go to": async () => {
        await keys.press("Control+g");
        await app.dialog.waitFor();
        await keys.type("C7");
        await keys.press("Enter");
      },
      "a dialog, Escape": async () => {
        await keys.press("Control+1");
        await app.dialog.waitFor();
        await keys.press("Escape");
      },
      "a dialog, its button": async () => {
        await keys.press("Control+1");
        await app.dialog.waitFor();
        await app.dialog.getByRole("button", { name: "Aceptar" }).click();
      },
      "find, closed": async () => {
        await keys.press("Control+f");
        await app.dialog.waitFor();
        await keys.type("nada");
        await keys.press("Escape");
      },
      "find, its cross": async () => {
        await keys.press("Control+f");
        await app.dialog.waitFor();
        await app.dialog.getByRole("button", { name: "Cerrar" }).click();
      },
      "a menu of the tools": async () => {
        await page.locator(".pick-number").click();
        await page.getByRole("menuitemradio", { name: "Porcentaje" }).first().click();
      },
      "a menu of the tools, Escape": async () => {
        await page.locator(".pick-number").click();
        await keys.press("Escape");
      },
      "the search of a font": async () => {
        await page.locator(".pick-font").click();
        await keys.type("Arial");
        await keys.press("Enter");
      },
      "the size of the letter": async () => {
        await page.locator(".size input").click();
        await keys.type("12");
        await keys.press("Enter");
      },
      "a tool": () => page.locator(".bar button[aria-label^=Negrita]").click(),
      "the menu of the cells, Escape": async () => {
        await app.clickCell("C12", { button: "right" });
        await page.getByRole("menu").waitFor();
        await keys.press("Escape");
      },
      "the menu of the cells": async () => {
        await app.clickCell("C13", { button: "right" });
        await page.getByRole("menuitem", { name: "Copiar" }).first().click();
      },
      "another sheet, with a click": async () => {
        await page.locator(".sheet").first().click();
        await page.locator(".sheet", { hasText: own }).click();
        await until(async () => (await sheet()) === own, "the sheet did not change");
      },
      "a sheet with another name": async () => {
        await page.locator(".sheet[aria-selected=true]").dblclick();
        await page.locator(".sheet-rename input").waitFor();
        await keys.type("Mía");
        await keys.press("Enter");
      },
      "another workbook, and back": async () => {
        await keys.press("Control+n");
        await until(async () => (await app.tab()) !== "tablas.xlsx", "no new workbook");
        await keys.press("Control+Shift+Tab");
        await app.opened("tablas.xlsx");
      },
      "a click on another workbook": async () => {
        await page.locator(".tab").last().click();
        await page.locator(".tab").first().click();
        await app.opened("tablas.xlsx");
      },
      "the zoom": () => page.locator(".status button", { hasText: "+" }).last().click(),
      "the menu of the app, Escape": async () => {
        await page.locator("button.mark").click();
        await keys.press("Escape");
      },
      "a notice, closed": async () => {
        await keys.press("Control+f");
        await app.dialog.waitFor();
        await keys.press("Control+a");
        await keys.type("no está");
        await keys.press("Enter");
        await page.locator(".notice").first().waitFor();
        await keys.press("Escape");
        await page.locator(".notice button").first().click();
      },
      "the areas of the window, Escape": async () => {
        await keys.press("F6");
        await keys.press("Escape");
      },
      "a tool that has the focus": async () => {
        await keys.press("F6");
      },
    };
    const lost = [];
    for (const [way, act] of Object.entries(ways)) {
      await act();
      await pause(250);
      await keys.type("7x");
      await pause(60);
      const text = await page.locator(".formula textarea").inputValue();
      const inCell = await page.evaluate(() => Boolean(document.activeElement?.closest(".cell-editor")));
      if (text !== "7x" || !inCell) lost.push(`${way}: ${JSON.stringify(text)}, ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`);
      for (let i = 0; i < 3; i += 1) await keys.press("Escape");
      await pause(60);
    }
    assert.deepEqual(lost, []);
  },

  async "B5 formulas that cannot go to another workbook arrive as values, and it is said"({ start }) {
    const app = await start();
    const { keys, page } = app;
    await keys.press("Shift+F11");
    await until(async () => (await page.locator(".sheet").count()) === 2, "no new sheet");
    const own = await page.locator(".sheet[aria-selected=true]").textContent();
    const other = await page.locator(".sheet").evaluateAll((all) => all.find((one) => one.getAttribute("aria-selected") !== "true").textContent);
    assert.notEqual(own, other);
    await app.type("A1", `='${other}'!C3+7`);
    await app.type("A2", `='${other}'!C4+8`);
    await app.go("A1:A2");
    await keys.press("Control+c");
    await keys.press("Control+n");
    await until(async () => (await app.tabs()) === 2, "no new workbook");
    await app.go("B2");
    await keys.press("Control+v");
    await until(async () => /2 fórmulas/.test(await app.said()), "nothing was said");
    assert.equal(await app.read("B3"), "8");
  },

  async "notices go when they are no longer true, and do not pile up"({ start, file }) {
    const app = await start({ dialogs: true });
    await app.type("A1", "1");
    await app.keys.press("Control+s");
    await app.answer(file("libro.xlsx"));
    await until(async () => !(await app.dirty()), "not saved");
    const { chmod } = await import("node:fs/promises");
    await chmod(file("libro.xlsx"), 0o444);
    await app.type("A2", "2");
    await app.keys.press("Control+s");
    await until(async () => /No se pudo guardar/.test(await app.said()), "no message");
    await chmod(file("libro.xlsx"), 0o666);
    await app.keys.press("Control+s");
    await until(async () => !(await app.dirty()), "not saved");
    // The engine says that it is saved a moment before the answer that takes the message away.
    await until(async () => (await app.said()) === "", "the message stays");
    for (const code of ["001", "002", "003"]) await app.type("B1", code);
    await until(async () => /^[^\n]*003[^\n]*$/.test(await app.said()), "not only the last notice");
  },
};
