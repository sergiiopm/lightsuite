/** Where the mouse puts the caret of the script, and the line that waits below a title. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { hands, place, readDeck, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
await page.waitForTimeout(300);

const shoot = async (name) => {
  if (!shots) return;
  for (const theme of ["dark", "light"]) {
    await page.evaluate((now) => { document.documentElement.dataset.theme = now; }, theme);
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `${name}${theme === "dark" ? "-oscuro" : ""}.png`) });
  }
};
/** The slide and the kind of text where the caret is, or both ends of a selection. */
const caret = () => page.evaluate(() => {
  const spot = (node) => {
    const row = (node.nodeType === 3 ? node.parentElement : node).closest(".ti, .li, .no");
    return row ? `${[...document.querySelectorAll(".script .blk")].indexOf(row.closest(".blk")) + 1} ${row.matches(".ti") ? "title" : row.matches(".li") ? "text" : "notes"}` : "nowhere";
  };
  const now = getSelection();
  return now.isCollapsed ? spot(now.anchorNode) : `${spot(now.anchorNode)} to ${spot(now.focusNode)}`;
});
const caretIs = (expected) => until(async () => (await caret()) === expected, "").catch(async () => assert.equal(await caret(), expected));
const box = (selector) => page.evaluate((css) => { const { left, top, right, bottom } = document.querySelector(css).getBoundingClientRect(); return { left, top, right, bottom, x: left + 24, y: (top + bottom) / 2 }; }, selector);
/** The rows that say where to write open and close a moment after the hand goes. */
const still = () => page.waitForTimeout(650);
const slide = (number, part) => `.script .blk:nth-child(${number}) ${part}`;
const press = async (x, y, { shake = 0, count = 1 } = {}) => {
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: count });
  if (shake) await page.mouse.move(x + shake, y);
  await page.waitForTimeout(30);
  await page.mouse.up({ clickCount: count });
};
const file = p.file("puestos.pptx");

export const failed = await run("clicks", {
  async "below the title of a new deck one writes on the slide"() {
    await t.type("Mercado");
    await still();
    await shoot("nueva");
    const { x, bottom } = await box(slide(1, ".ti"));
    for (const below of [2, 14, 26, 70, 120, 300]) {
      await page.click(slide(1, ".ti"));
      await caretIs("1 title");
      await press(x, bottom + below);
      await caretIs("1 text");
    }
    await t.type("Los puestos");
    await t.slideIs("Mercado|Los puestos");
    await t.scriptIs("*Mercado\nLos puestos");
  },
  async "and in the notes only on their row, or when they have something"() {
    const notes = await box(slide(1, ".no"));
    await press(notes.right - 30, notes.y);
    await caretIs("1 notes");
    await press(notes.x, notes.bottom + 60);
    await caretIs("1 text");
    await page.click(slide(1, ".no"));
    await t.type("Contadlos");
    await page.click(slide(1, ".ti"));
    await press(notes.x, notes.bottom + 60);
    await caretIs("1 notes");
    await t.scriptIs("*Mercado\nLos puestos\n> Contadlos");
  },
  async "Enter and the arrows go through the line that waits, and leave no empty one"() {
    await t.press("Control+Enter");
    await t.type("Horario");
    await t.press("ArrowDown");
    await caretIs("2 text");
    await t.press("ArrowDown");
    await caretIs("2 notes");
    await t.press("ArrowUp", "Backspace");
    await caretIs("2 title");
    await t.press("Enter");
    await caretIs("2 text");
    await t.type("De ocho a dos");
    assert.equal(await page.locator(slide(2, ".li")).count(), 1);
    await t.press("Enter", "Enter");
    await t.type("Precios");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\n*Precios");
  },
  async "after undoing what was written there, one goes on there"() {
    await t.press("Enter");
    // It is undone apart from the title, and all of it, also on a busy PC.
    await page.waitForTimeout(1000);
    await page.keyboard.insertText("Mal");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\n*Precios\nMal");
    await t.press("Control+z");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\n*Precios");
    await caretIs("3 text");
    await t.type("Dos euros");
    await t.slideIs("Precios|Dos euros");
    await t.press("Control+Enter");
    await t.type("Gracias");
    await t.press("Control+Enter");
    await t.type("Fin");
    await t.press("Control+s");
    await t.answer(file);
    await t.clean();
  },
  async "going by the slides changes nothing"() {
    const before = [readDeck(file), (await readFile(file)).toString("base64"), await t.script()];
    await page.evaluate(() => {
      globalThis.dots = 0;
      new MutationObserver(() => { if (document.querySelector(".tab-dot")) globalThis.dots += 1; }).observe(document.querySelector(".title"), { subtree: true, childList: true, attributes: true });
    });
    const undo = await page.getAttribute('[data-command="edit.undo"]', "disabled");
    for (const number of [4, 1, 5, 4, 2, 5]) { await page.click(slide(number, ".ti")); await still(); await caretIs(`${number} title`); }
    for (let times = 0; times < 14; times += 1) await t.press("ArrowUp");
    for (let times = 0; times < 14; times += 1) await t.press("ArrowDown");
    await page.click(slide(4, ".ti"));
    await t.press("Enter");
    await caretIs("4 text");
    await still();
    assert.equal(await page.evaluate(() => globalThis.dots), 0, "it was marked as changed");
    assert.equal(await page.getAttribute('[data-command="edit.undo"]', "disabled"), undo);
    await t.press("Control+s");
    await t.settle();
    assert.deepEqual([readDeck(file), (await readFile(file)).toString("base64"), (await t.script()).replace("*Gracias", "Gracias").replace("Fin", "*Fin")], before);
  },
  async "a slide that was not open is gone on with from the blank below it"() {
    await page.click(slide(1, ".ti"));
    await still();
    const { x, bottom } = await box(slide(5, ".ti"));
    await press(x, bottom + 90);
    await caretIs("5 text");
    assert.ok(await page.isVisible(slide(5, ".li")), "the caret is in a line that is not seen");
    await t.type("Hasta mañana");
    await t.slideIs("Fin|Hasta mañana");
    await t.press("Control+z");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\nPrecios\nDos euros\n\nGracias\n\n*Fin");
  },
  async "an empty slide starts with its title"() {
    await t.press("Control+Enter");
    await still();
    await shoot("vacia");
    const { x, bottom } = await box(slide(6, ".no"));
    await t.press("ArrowDown");
    await caretIs("6 text");
    await press(x, bottom + 60);
    await caretIs("6 title");
    await t.press("Backspace");
    await caretIs("5 title");
    assert.equal(await page.locator(".script .blk").count(), 5);
  },
  async "nothing moves under the hand, so what is pressed is what was seen"() {
    for (const [from, to] of [[1, 2], [4, 5], [2, 4]]) {
      for (const shake of [1, 2, 3]) {
        await page.click(slide(from, ".ti"));
        await still();
        const { x, y } = await box(slide(to, ".ti"));
        await press(x, y, { shake });
        await still();
        assert.ok([`${to} title`, `${to} title to ${to} title`].includes(await caret()), `from ${from} to ${to}: ${await caret()}`);
      }
    }
    // The second click finds the same word as the first one.
    for (const pause of [40, 250, 400]) {
      await page.click(slide(1, ".ti"));
      await still();
      const { x, y } = await box(slide(3, ".li"));
      await press(x + 14, y);
      await page.waitForTimeout(pause);
      await press(x + 14, y, { count: 2 });
      assert.equal(await page.evaluate(() => getSelection().toString()), "euros");
    }
    await still();
    assert.equal(await page.evaluate(() => getSelection().toString()), "euros");
  },
  async "with Ctrl a click does not take a line whole"() {
    await page.click(slide(3, ".li"), { modifiers: ["Control"] });
    await caretIs("3 text");
    await t.press("End");
    await t.type("!");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\n*Precios\nDos euros!\n\nGracias\n\nFin");
    await t.press("Control+z");
  },
  async "what waits to be written is not copied, nor moved, nor carried"() {
    await page.click(slide(4, ".ti"));
    await still();
    const whole = "Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\nPrecios\nDos euros\n\n*Gracias\n\nFin";
    await t.press("Enter", "Alt+Shift+ArrowDown", "Alt+Shift+ArrowUp");
    await t.scriptIs(whole);
    const line = await box(slide(4, ".li"));
    await page.mouse.move(line.left - 20, line.y);
    await page.mouse.move(line.left - 19, line.y);
    assert.equal(await page.locator(".grip").count(), 0);
    await t.press("Control+a");
    const all = await t.clip("copy");
    assert.equal(all["text/plain"], "Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\nPrecios\nDos euros\n\nGracias\n\nFin");
    await page.click(slide(5, ".ti"));
    await t.press("End");
    await t.clip("paste", all);
    await until(async () => (await page.locator(".script .blk").count()) === 10, "not pasted");
    assert.equal((await t.script()).replace("*", "").split("\n\n").slice(5).join("\n\n"), all["text/plain"]);
    await t.press("Control+z");
    await t.scriptIs(whole.replace("*", "").replace("Fin", "*Fin"));
  },
  async "a line that comes takes the place of the one that waits"() {
    await page.click(slide(4, ".ti"));
    await still();
    const margin = (await box(".text")).left + 44;
    const { y } = await box(slide(3, ".li"));
    const { bottom } = await box(slide(4, ".ti"));
    await page.mouse.move(margin, y);
    await page.mouse.move(margin, y + 1);
    await page.waitForSelector(".grip");
    await page.mouse.down();
    await page.mouse.move(margin + 3, y + 8);
    await page.mouse.move(margin + 3, bottom + 2, { steps: 4 });
    await page.mouse.up();
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\nPrecios\n\n*Gracias\nDos euros\n\nFin");
    assert.equal(await page.locator(slide(4, ".li")).count(), 1);
    await t.press("Control+z");
  },
  async "what is written on the slide comes to the script"() {
    await page.click(slide(5, ".ti"));
    await still();
    await t.slideIs("Fin");
    const title = await page.evaluateHandle(() => document.querySelector(".live .slide").shadowRoot.querySelector(".p"));
    const { x, y, width, height } = await title.boundingBox();
    await page.mouse.dblclick(x + width / 2, y + height / 2);
    await page.waitForTimeout(100);
    await t.press("End");
    await t.type(" de verdad");
    await t.press("Escape");
    await t.slideIs("Fin de verdad");
    await t.scriptIs("Mercado\nLos puestos\n> Contadlos\n\nHorario\nDe ocho a dos\n\nPrecios\nDos euros\n\nGracias\n\n*Fin de verdad");
  },
}, t);
await p.clean();
process.exit(failed);
