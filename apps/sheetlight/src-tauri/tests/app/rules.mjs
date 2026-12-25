/** What a sheet shows besides its values: data validations, data bars, icons and text over fills. */
import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pause, until } from "./harness.mjs";

const book = path.join(path.dirname(fileURLToPath(import.meta.url)), "files/rules.xlsx");
const isShown = (app, text, message) => until(async () => (await app.shown()) === text, message ?? `it is not ${text}`);

/** For what a rule does not take. */
const refusals = (app) => ({
  write: async (cell, text) => {
    await app.go(cell);
    await app.keys.type(text);
    await app.keys.press("Enter");
    await app.dialog.waitFor();
  },
  button: (name) => app.dialog.getByRole("button", { name, exact: true }),
});

export const rules = {
  async "B7 the list of a cell, its message and the three kinds of error"({ start, file }) {
    await cp(book, file("rules.xlsx"));
    const app = await start(file("rules.xlsx"));
    const { page, keys } = app;
    await app.opened("rules.xlsx");
    const arrow = page.locator(".rule-arrow");
    const note = page.locator(".rule-note");
    const list = page.locator(".rule-list");
    const inGrid = () => page.evaluate(() => Boolean(document.activeElement?.closest("[data-grid-host]")));

    // The arrow is beside the cell, with its message, and they go with it.
    await app.go("A2");
    await arrow.waitFor();
    assert.match(await note.textContent(), /Estado\s*Elige uno de los tres\./);
    await app.go("G2");
    await until(async () => (await arrow.count()) + (await note.count()) === 0, "the arrow stays");
    // With the keyboard: the list, its entries, Enter; and the cell keeps the focus.
    await app.go("A2");
    await arrow.waitFor();
    await keys.press("Alt+ArrowDown");
    await list.waitFor();
    assert.deepEqual(await list.getByRole("menuitemradio").allTextContents(), ["Abierto", "Cerrado", "En pausa"]);
    await keys.press("ArrowDown");
    await keys.press("Enter");
    await isShown(app, "Cerrado");
    assert.ok(await inGrid());
    await keys.press("Alt+ArrowDown");
    await list.waitFor();
    assert.equal(await list.locator("[aria-checked=true]").textContent(), "Cerrado");
    await keys.press("e");
    await keys.press("Enter");
    await isShown(app, "En pausa");
    await keys.press("Alt+ArrowDown");
    await list.waitFor();
    await keys.press("Escape");
    await pause(200);
    assert.ok(await inGrid());
    // At once, before anything is known of the cell.
    await keys.press("ArrowRight");
    await keys.press("ArrowLeft");
    await keys.press("Alt+ArrowDown");
    await list.waitFor();
    await keys.press("Escape");
    // With the mouse.
    await arrow.click();
    await list.getByRole("menuitemradio", { name: "Abierto" }).click();
    await isShown(app, "Abierto");
    await keys.press("Control+z");
    await isShown(app, "En pausa");
    // One without an arrow opens with the keyboard.
    await app.go("E2");
    await pause(400);
    assert.equal(await arrow.count(), 0);
    await keys.press("Alt+ArrowDown");
    await list.waitFor();
    await keys.press("Escape");

    // Stop: it does not go in. To correct it, or to leave the cell as it was.
    const { write, button } = refusals(app);
    await write("A3", "Perdido");
    assert.equal(await button("Dejarlo así").count(), 0);
    await keys.press("Enter");
    await app.dialog.waitFor({ state: "detached" });
    await keys.type("Abierto");
    await keys.press("Enter");
    assert.equal(await app.read("A3"), "Abierto");
    await write("A3", "Perdido");
    await button("Cancelar").click();
    assert.equal(await app.read("A3"), "Abierto");
    // Warning: it may stay.
    await write("F2", "Media");
    assert.match(await app.dialog.textContent(), /Prioridad.*Mejor Alta o Baja\./s);
    await button("Dejarlo así").click();
    await until(async () => (await page.locator(".name-box input").inputValue()) === "F3", "it did not move on");
    assert.equal(await app.read("F2"), "Media");
    // Information: Enter keeps it.
    await write("H2", "Paloma");
    await keys.press("Enter");
    await app.dialog.waitFor({ state: "detached" });
    assert.equal(await app.read("H2"), "Paloma");
    // Typing fast, before anything is known of the cell.
    await app.go("A4");
    await keys.type("Abierto");
    await keys.press("Enter");
    await keys.type("Nada");
    await keys.press("Enter");
    await app.dialog.waitFor();
    await button("Cancelar").click();
    assert.equal(await app.read("A4"), "Abierto");
    assert.equal(await app.read("A5"), "");
    await app.save();
  },

  async "B7 lists of another sheet, numbers and lengths"({ start, file }) {
    await cp(book, file("rules.xlsx"));
    const app = await start(file("rules.xlsx"));
    const { page, keys } = app;
    await app.opened("rules.xlsx");
    const list = page.locator(".rule-list");
    await app.go("D2");
    await page.locator(".rule-arrow").click();
    await until(async () => (await list.getByRole("menuitemradio").count()) === 7, "its list does not have the seven of the other sheet");
    await keys.press("Escape");
    const { write, button } = refusals(app);
    await write("B2", "500");
    assert.match(await app.dialog.textContent(), /Unidades.*De 1 a 100\./s);
    await keys.press("Enter");
    await app.dialog.waitFor({ state: "detached" });
    await keys.type("50");
    await keys.press("Enter");
    assert.equal(await app.read("B2"), "50");
    await write("B2", "0,5");
    await button("Cancelar").click();
    assert.equal(await app.read("B2"), "50");
    await write("C2", "demasiado");
    await button("Dejarlo así").click();
    assert.equal(await app.read("C2"), "demasiado");
    await write("D2", "festivo");
    await keys.press("Enter");
    await app.dialog.waitFor({ state: "detached" });
    assert.equal(await app.read("D2"), "festivo");
  },

  async "B10 text is read over fills, colour scales, tables and bars, in both themes"({ start, file }) {
    await cp(book, file("rules.xlsx"));
    const app = await start(file("rules.xlsx"));
    const { page, keys } = app;
    await app.opened("rules.xlsx");
    await page.locator(".sheet", { hasText: "Dibujos" }).click();
    /** The best contrast of a pixel of the cell with the one of its corner. */
    const contrastOf = (cell) => page.evaluate(([col, row]) => {
      const canvas = document.querySelector("canvas.sl-grid-base");
      const dpr = devicePixelRatio;
      // The third column has icons, which are not what is behind its text.
      const icon = col === 2 ? 18 * dpr : 0;
      const [x, y] = [(38 + col * 64) * dpr + 3 + icon, (20 + row * 20) * dpr + 3];
      const [w, h] = [64 * dpr - 7 - icon, 20 * dpr - 7];
      const { data } = canvas.getContext("2d").getImageData(x, y, w, h);
      const light = (at) => [0.2126, 0.7152, 0.0722].reduce((sum, part, i) => {
        const v = data[at + i] / 255;
        return sum + part * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      }, 0);
      const back = light(0);
      let best = 1;
      for (let at = 0; at < data.length; at += 4) {
        const one = light(at);
        best = Math.max(best, (Math.max(one, back) + 0.05) / (Math.min(one, back) + 0.05));
      }
      return best;
    }, cell);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
      await app.go("H20");
      await pause(500);
      if (process.env.SHEETLIGHT_SHOTS) await page.screenshot({ path: `${process.env.SHEETLIGHT_SHOTS}/rules-${theme}.png` });
      const cells = [[3, 0], [3, 2], [3, 4], [4, 3], [0, 6], [1, 6], [0, 9], [0, 10], [0, 11], [2, 1], [0, 0]];
      for (const cell of cells) assert.ok((await contrastOf(cell)) > 4.4, `${theme} ${cell}: ${await contrastOf(cell)}`);
    }
    await keys.press("Escape");
  },
};
