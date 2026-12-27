/** Conditional formats made, changed, ordered and deleted in their panel, seen in the sheet and read in the file. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, writeFile } from "node:fs/promises";
import path from "node:path";
import { until, workbooks } from "./harness.mjs";

const RED = "#ffc7ce";
const GREEN = "#c6efce";
const NONE = "#ffffff";
/** A folder for a picture of what fails and for a file that is made. */
const KEEP = process.env.SHEETLIGHT_KEEP_FORMATS;

/** The color of the corner of each cell of a column, in a sheet that has not scrolled. The lines of the headers say where each one is. */
const fills = (app, col, rows) => app.page.evaluate(([c, count]) => {
  const canvas = document.querySelector("canvas.sl-grid-base");
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const hex = (data, at) => `#${[...data.slice(at * 4, at * 4 + 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  // Where each header begins, the one of the corner first.
  const begins = (data, length) => {
    const out = [];
    for (let at = 0; at < length; at++) if (hex(data, at) !== "#d9dbde" && (at === 0 || hex(data, at - 1) === "#d9dbde")) out.push(at);
    return out;
  };
  const x = begins(ctx.getImageData(0, 2, width, 1).data, width)[c + 1];
  const ys = begins(ctx.getImageData(2, 0, 1, height).data, height);
  return Array.from({ length: count }, (_, r) => hex(ctx.getImageData(x + 3, ys[r + 1] + 3, 1, 1).data, 0));
}, [col, rows]);
const looks = (app, col, wanted, message) => until(async () => {
  const got = await fills(app, col, wanted.length);
  if (got.join() === wanted.join()) return true;
  throw new Error(got.join());
}, message).catch(async (error) => {
  if (KEEP) await app.page.screenshot({ path: path.join(KEEP, `${message.replace(/\W+/g, "-")}.png`) });
  throw error;
});

/** A part of a file, read by Windows and not by the app. */
const part = (file, name) => execFileSync("C:/Windows/System32/tar.exe", ["-xOf", file, name], { encoding: "utf8" });

async function open({ start, file }, rows = "1;1\r\n2;2\r\n3;3\r\n4;4\r\n5;5\r\n") {
  await writeFile(file("n.csv"), rows);
  const app = await start(file("n.csv"));
  await app.opened("n.csv");
  const side = app.page.locator(".ui-side");
  return Object.assign(app, {
    side,
    press: (name) => side.getByRole("button", { name, exact: true }).click(),
    panel: async () => {
      await app.keys.press("Control+k");
      await app.keys.type("formato condicional");
      await app.keys.press("Enter");
      await side.waitFor();
    },
    list: () => side.locator(".format-list .ui-item-text").allInnerTexts().then((all) => all.map((text) => text.split("\n")[0])),
  });
}
const listed = (app, wanted) => until(async () => (await app.list()).join("|") === wanted.join("|"), `the list is not ${wanted}`);

export const formats = {
  async "a conditional format is seen while it is made, and each thing is undone alone"(given) {
    const app = await open(given);
    const { side, keys, press } = app;
    await app.go("A1:A5");
    await app.panel();
    await press("Nueva regla");
    await side.getByLabel("Valor", { exact: true }).fill("3");
    await looks(app, 0, [NONE, NONE, NONE, RED, RED], "the preview is not seen");
    await looks(app, 1, [NONE, NONE, NONE, NONE, NONE], "the other column has it too");
    // Wrong: nothing is shown, and it is said in its place.
    await side.getByLabel("Valor", { exact: true }).fill("=SUMA(");
    await side.locator(".ui-note[data-error]").waitFor();
    await looks(app, 0, [NONE, NONE, NONE, NONE, NONE], "something that is wrong is shown");
    await side.getByLabel("Valor", { exact: true }).fill("=NOEXISTE(1)");
    await side.locator(".ui-note[data-error]").waitFor();
    await side.getByLabel("Valor", { exact: true }).fill("=SUMA($A$1;1)");
    await looks(app, 0, [NONE, NONE, RED, RED, RED], "the preview with a formula");
    await press("Cancelar");
    await looks(app, 0, [NONE, NONE, NONE, NONE, NONE], "the preview stays");
    assert.equal(await app.dirty(), false, "a preview is not a change");

    await press("Nueva regla");
    await side.getByLabel("Valor", { exact: true }).fill("3");
    await keys.press("Enter");
    await listed(app, ["Mayor que 3"]);
    await press("Nueva regla");
    await side.getByLabel("Tipo de regla").selectOption("formula");
    await side.getByLabel("Dar formato donde").fill("=RESIDUO(A1;2)=0");
    await side.getByRole("radio", { name: "Fondo verde" }).click();
    await press("Aceptar");
    await listed(app, ["=RESIDUO(A1;2)=0", "Mayor que 3"]);
    await looks(app, 0, [NONE, GREEN, NONE, GREEN, RED], "both rules");
    await press("Bajar");
    await listed(app, ["Mayor que 3", "=RESIDUO(A1;2)=0"]);
    await looks(app, 0, [NONE, GREEN, NONE, RED, RED], "in the other order");
    // The value of a cell changes while the panel is open.
    await app.type("A1", "10");
    await looks(app, 0, [RED, GREEN, NONE, RED, RED], "after typing");
    await app.go("A1:A5");
    await listed(app, ["Mayor que 3", "=RESIDUO(A1;2)=0"]);
    await press("Eliminar");
    await app.go("A1");
    for (const [wanted, list] of [
      [[RED, GREEN, NONE, RED, RED], 2], [[NONE, GREEN, NONE, RED, RED], 2], [[NONE, GREEN, NONE, GREEN, RED], 2], [[NONE, NONE, NONE, RED, RED], 1], [[NONE, NONE, NONE, NONE, NONE], 0],
    ]) {
      await app.page.locator("[data-grid-host] [tabindex]").first().focus();
      await keys.press("Control+z");
      await looks(app, 0, wanted, `undone to ${list}`);
    }
    assert.deepEqual(app.errors, []);
  },

  async "conditional formats follow what is inserted and copied, and are in the file"(given) {
    await cp(path.join(workbooks, "36-rules.xlsx"), given.file("reglas.xlsx"));
    const app = await given.start(given.file("reglas.xlsx"));
    await app.opened("reglas.xlsx");
    const side = app.page.locator(".ui-side");
    await app.page.locator(".sheet", { hasText: "Juntas" }).click();
    const before = part(given.file("reglas.xlsx"), "xl/worksheets/sheet1.xml");
    for (const [i, value] of [1, 2, 3, 4].entries()) await app.type(`J${i + 1}`, String(value));
    await app.go("J1:J4");
    await app.page.locator(".bar").getByRole("button", { name: "Formato condicional" }).click();
    await side.getByRole("button", { name: "Nueva regla" }).click();
    await side.getByLabel("Condición").selectOption("between");
    await side.getByLabel("Mínimo").fill("2");
    await side.getByLabel("Máximo").fill("3");
    await app.keys.press("Enter");
    await looks(app, 9, [NONE, RED, RED, NONE], "made");
    await app.go("J1:J4");
    await app.keys.press("Control+c");
    await app.go("L1");
    await app.keys.press("Control+v");
    await looks(app, 11, [NONE, RED, RED, NONE], "copied");
    await app.go("J2");
    await app.keys.press("Control+k");
    await app.keys.type("insertar filas de hoja");
    await app.keys.press("Enter");
    await looks(app, 9, [NONE, NONE, RED, RED, NONE], "with a row more");
    await app.save();
    const after = part(given.file("reglas.xlsx"), "xl/worksheets/sheet1.xml");
    const rules = (text) => text.match(/<conditionalFormatting[\s\S]*?<\/conditionalFormatting>/g);
    assert.equal(rules(after).length, rules(before).length + 2, "the new rule, and the one of the copy");
    assert.match(after, /<cfRule type="cellIs"[^>]*operator="between"[^>]*><formula>2<\/formula><formula>3<\/formula>/);
    if (KEEP) await cp(given.file("reglas.xlsx"), path.join(KEEP, "reglas.xlsx"));
    await app.stop();
    const again = await given.start(given.file("reglas.xlsx"));
    await again.opened("reglas.xlsx");
    await looks(again, 9, [NONE, NONE, RED, RED, NONE], "opened again");
    assert.deepEqual([...app.errors, ...again.errors], []);
  },

  async "a rule that Excel would not open is not accepted, and its values are read as those of the cells"(given) {
    const app = await open(given, "900;1\r\n1100;2\r\n1,5;3\r\n");
    const { side, press } = app;
    await app.go("A1:A3");
    await app.panel();
    await press("Nueva regla");
    const value = side.getByLabel("Valor", { exact: true });
    const wrong = side.locator(".ui-note[data-error]");
    for (const text of ["=SUMA((A1;B1))", "=SUMA(A1:B2 B1:B3)", "a".repeat(256)]) {
      await value.fill(text);
      await press("Aceptar");
      await wrong.waitFor();
      await value.waitFor();
      await value.fill("5");
      await wrong.waitFor({ state: "detached" });
    }
    await value.fill("1.000");
    await looks(app, 0, [NONE, RED, NONE], "a thousand");
    await press("Aceptar");
    await listed(app, ["Mayor que 1000"]);
    await press("Nueva regla");
    await side.getByLabel("Tipo de regla").selectOption("top");
    await side.getByLabel("Cuántos").fill("2,7");
    await press("Aceptar");
    await wrong.waitFor();
    await side.getByLabel("Cuántos").fill("1");
    await press("Aceptar");
    await listed(app, ["Los 1 más altos", "Mayor que 1000"]);
    assert.deepEqual(app.errors, []);
  },

  async "a CSV says that it does not keep conditional formats"(given) {
    const app = await open(given);
    await app.go("A1:A5");
    await app.panel();
    await app.press("Nueva regla");
    await app.side.getByLabel("Tipo de regla").selectOption("bar");
    await app.press("Aceptar");
    await listed(app, ["Barras de datos"]);
    await app.page.locator("[data-grid-host] [tabindex]").first().focus();
    await app.keys.press("Control+s");
    await app.dialog.waitFor();
    assert.match(await app.dialog.textContent(), /formatos? condicional/i);
    assert.deepEqual(app.errors, []);
  },
};
