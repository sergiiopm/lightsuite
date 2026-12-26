/** Finding and replacing, in a deck with a script and in one without. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start());
const { page } = t;
page.setDefaultTimeout(8000);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
await page.waitForTimeout(300);

async function shoot(name) {
  if (!shots) return;
  for (const dark of [false, true]) for (const width of [1440, 820]) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.setViewportSize({ width: 1440, height: 900 });
}
const is = async (read, want) => {
  let last;
  await until(async () => (last = await read()) === want, "", 5).catch(() => assert.equal(last, want));
};
const says = () => page.evaluate(() => document.querySelector(".fx-find-box span")?.textContent ?? null);
/** What is painted, on the script and on the slide: how many, and the one of now. */
const painted = () => page.evaluate(() => {
  const read = (name) => [...(CSS.highlights.get(name) ?? [])];
  const inSlide = (range) => range.startContainer.getRootNode() instanceof ShadowRoot;
  const [found, now] = [read("found"), [...read("found-now"), ...read("found-light")]];
  return `${found.filter((range) => !inSlide(range)).length}+${found.filter(inSlide).length} ${now.filter((range) => !inSlide(range)).map(String)}/${now.filter(inSlide).map(String)}`;
});
const current = () => page.evaluate(() => [...document.querySelectorAll(".blk")].findIndex((node) => node.matches(".cur")) + 1);
const TEXT = "La casa\nUna casa y otra casa\n- Casas\n> La casa se dice\n\nDos\nPrecio 12 de 34\n\nTres casa\nnada";

export const failed = await run("find", {
  async "finds in titles, lines and notes, and goes from one to the next"() {
    await t.clip("paste", { "text/plain": TEXT });
    await t.press("Control+Home", "Control+f");
    await t.type("casa");
    await is(says, "1 de 6");
    await is(painted, "5+3 casa/casa");
    await shoot("buscar");
    await t.press("Enter", "Enter");
    await is(says, "3 de 6");
    await t.press("F3", "F3", "Enter");
    await is(says, "6 de 6");
    await is(current, 3);
    await is(painted, "5+0 casa/casa");
    await t.press("F3");
    await is(says, "1 de 6");
    await t.press("Shift+Enter");
    await is(says, "6 de 6");
    await page.click(".fx-find [aria-label='Distinguir mayúsculas']");
    await is(says, "5 de 5");
    await page.click(".fx-find [aria-label='Palabra completa']");
    await is(says, "5 de 5");
    await page.click(".fx-find [aria-label='Distinguir mayúsculas']");
    await is(says, "5 de 5");
  },
  async "Escape goes back to the text with it selected, and F3 goes on from there"() {
    await t.press("Escape");
    assert.equal(await page.evaluate(() => CSS.highlights.size), 0);
    await t.type("piso");
    await is(async () => (await t.script()).includes("Tres piso"), true);
    await t.press("Control+z", "Control+Home", "F3");
    await is(async () => page.evaluate(() => `${getSelection()}, ${getSelection().anchorNode.parentElement.closest(".ti, .li")?.textContent}`), "casa, La casa");
    await t.press("F3");
    await is(async () => page.evaluate(() => `${getSelection()}, ${getSelection().anchorNode.parentElement.closest(".ti, .li")?.textContent}`), "casa, Una casa y otra casa");
  },
  async "one by one, and all at once with one undo"() {
    await t.press("Control+Home", "Control+h");
    await is(says, "1 de 5");
    await page.fill(".fx-find .fx-find-row + .fx-find-row input", "la casa casa");
    await t.press("Enter");
    // What was put has the word twice, and it goes on after them.
    await is(says, "3 de 6");
    await is(async () => (await t.script()).startsWith("*La la casa casa\nUna casa"), true);
    await page.keyboard.down("Control");
    await t.press("z");
    await page.keyboard.up("Control");
    await page.click(".fx-find [aria-label='Palabra completa']");
    await page.fill(".fx-find .fx-find-row + .fx-find-row input", "hogar");
    await shoot("reemplazar");
    await t.press("Control+Enter");
    await is(says, "7 reemplazos");
    await is(t.script, "*La la hogar hogar\nUna hogar y otra hogar\n- hogars\n> La hogar se dice\n\nDos\nPrecio 12 de 34\n\nTres hogar\nnada");
    await t.press("Escape", "Control+z");
    await is(t.script, "*La la casa casa\nUna casa y otra casa\n- Casas\n> La casa se dice\n\nDos\nPrecio 12 de 34\n\nTres casa\nnada");
  },
  async "an expression puts back what it took, and one that is wrong says so"() {
    await t.press("Control+h");
    await page.click(".fx-find [aria-label='Expresión regular']");
    await page.fill(".fx-find input >> nth=0", "(\\d+");
    await is(says, "Expresión no válida");
    await page.fill(".fx-find input >> nth=0", "(\\d+) de (\\d+)");
    await is(says, "1 de 1");
    await page.fill(".fx-find .fx-find-row + .fx-find-row input", "$2 menos $1");
    await page.click(".fx-find button:text-is('Todo')");
    await is(async () => (await t.script()).includes("Precio 34 menos 12"), true);
    await page.click(".fx-find [aria-label='Expresión regular']");
    await t.press("Escape");
  },
  async "typing with it open changes what there is"() {
    await t.press("Control+f");
    await page.fill(".fx-find input >> nth=0", "nada");
    await is(says, "1 de 1");
    await page.click(".li:text-is('nada')");
    await t.press("End");
    await t.type(" de nada");
    await is(says, "1 de 2");
    await t.press("F3");
    await is(async () => page.evaluate(() => getSelection().anchorOffset), 0);
    await page.click(".fx-find [aria-label='Cerrar']");
  },
  async "in a deck without a script, on its shapes and its notes"() {
    const file = p.file("tablas.pptx");
    await copyFile(path.join(decks, "04-tables.pptx"), file);
    await t.press("Control+o");
    await t.answer(file);
    await page.waitForSelector(".thumbs");
    await t.press("Control+h");
    await page.fill(".fx-find input >> nth=0", "a");
    await is(async () => /^1 de \d+$/.test(await says()), true);
    await is(async () => (await painted()).endsWith("/a") || (await painted()).endsWith("/A"), true);
    await shoot("buscar-ajena");
    const total = Number((await says()).split(" ").at(-1));
    await page.fill(".fx-find .fx-find-row + .fx-find-row input", "ä");
    await t.press("Control+Enter");
    await is(says, `${total} reemplazos`);
    await is(painted, "0+0 /");
    await page.fill(".fx-find input >> nth=0", "ä");
    await is(says, `1 de ${total}`);
    await t.press("Escape", "Control+z");
    await until(async () => page.evaluate(() => document.querySelector(".fx-find") === null), "still open");
    await t.press("Control+f");
    await is(says, "Sin resultados");
  },
}, t);
await p.clean();
process.exit(failed);
