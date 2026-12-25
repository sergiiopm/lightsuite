/** Data bars and icons while somebody works: they follow the values of the other cells at once. */
import { cp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { until } from "./harness.mjs";

const book = path.join(path.dirname(fileURLToPath(import.meta.url)), "files/rules.xlsx");
/** The solid bars of column B of the sheet: -4, -2, 0, 2 and 5. In a cell of 64 px they have 59. */
const GREEN = [99, 195, 132];
const RED = [255, 0, 0];

/** Pixels of a bar in each cell of a column, on a line of the cell that no digit reaches. */
const bars = (app, col, rows, colors = [GREEN, RED]) => app.page.evaluate(([c, count, inks]) => {
  const canvas = document.querySelector("canvas.sl-grid-base");
  const head = 33 + c * 64;
  return Array.from({ length: count }, (_, r) => {
    const { data } = canvas.getContext("2d").getImageData(head, 20 + r * 20 + 4, 63, 1);
    let [pixels, first] = [0, -1];
    for (let x = 0; x < 63; x++) {
      if (!inks.some((ink) => ink.every((v, i) => Math.abs(data[x * 4 + i] - v) < 3))) continue;
      pixels++;
      if (first < 0) first = x;
    }
    return pixels && [first, pixels];
  });
}, [col, rows, colors]);

const same = (app, col, rows, want, message) => {
  const near = (a, b) => (a && b ? Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1 : a === b);
  return until(async () => {
    const got = await bars(app, col, rows);
    if (got.length === want.length && got.every((one, i) => near(one, want[i]))) return true;
    throw new Error(JSON.stringify(got));
  }, message);
};

/** Where the bars go for these values, with the limits of Excel by itself. The axis takes the first pixel of those at its right. */
const placed = (values) => {
  const numbers = values.filter((v) => v !== null);
  const [low, high] = [Math.min(0, ...numbers), Math.max(0, ...numbers)];
  const at = (v) => 2 + Math.round((59 * (v - low)) / (high - low));
  return values.map((v) => (v ? [at(Math.min(v, 0)), at(Math.max(v, 0)) - at(Math.min(v, 0))] : 0));
};

async function open({ start, file }) {
  await cp(book, file("rules.xlsx"));
  const app = await start(file("rules.xlsx"));
  await app.opened("rules.xlsx");
  await app.page.locator(".sheet", { hasText: "Dibujos" }).click();
  await app.go("H20");
  return { ...app, show: (values, message, col = 1) => same(app, col, values.length, placed(values), message) };
}

export const marks = {
  async "bars follow what is typed, undone, sorted and inserted"(given) {
    const app = await open(given);
    const { keys, show } = app;
    await show([-4, -2, 0, 2, 5], "as it is opened");
    await app.type("B5", "20");
    await show([-4, -2, 0, 2, 20], "a new highest one");
    await keys.press("Control+z");
    await show([-4, -2, 0, 2, 5], "undone");
    await app.go("B5");
    await keys.press("Delete");
    await show([-4, -2, 0, 2, null], "without the highest one");
    await keys.press("Control+z");
    await show([-4, -2, 0, 2, 5], "undone again");
    const command = async (range, name) => {
      await app.go(range);
      await keys.press("Control+k");
      await keys.type(name);
      await keys.press("Enter");
    };
    await command("A1:E5", "Ordenar de Z a A");
    await show([5, 2, 0, -2, -4], "sorted");
    await keys.press("Control+z");
    await show([-4, -2, 0, 2, 5], "not sorted");
    // A row in the middle, and a value in it.
    await command("B3", "Insertar filas de hoja");
    await show([-4, -2, null, 0, 2, 5], "with a row more");
    await app.type("B3", "-10");
    await show([-4, -2, -10, 0, 2, 5], "the new one has a bar");
    if (!process.env.SHEETLIGHT_KEEP_MARKS) return;
    await app.save();
    await cp(given.file("rules.xlsx"), process.env.SHEETLIGHT_KEEP_MARKS);
  },

  // As in Excel, the copy has a rule of its own, with the limits of its own values.
  async "bars go with the cells that are copied, and stay when the file is opened again"(given) {
    const app = await open(given);
    const { keys, show } = app;
    await app.go("B1:B5");
    await keys.press("Control+c");
    await app.go("H1");
    await keys.press("Control+v");
    await show([-4, -2, 0, 2, 5], "copied", 7);
    await app.type("H5", "30");
    await show([-4, -2, 0, 2, 30], "with a limit of its own", 7);
    await show([-4, -2, 0, 2, 5], "the first ones stay");
    await app.save();
    await app.stop();
    const again = await given.start(given.file("rules.xlsx"));
    await again.opened("rules.xlsx");
    await again.go("J20");
    await same(again, 7, 5, placed([-4, -2, 0, 2, 30]), "opened again");
  },
};
