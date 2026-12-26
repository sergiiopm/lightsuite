/** The order of slides and lines, by hand and by keyboard, and the sections. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, parts, place, readDeck, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
await page.waitForTimeout(300);

async function shoot(name, widths = [1440, 820]) {
  if (!shots) return;
  const size = page.viewportSize();
  for (const dark of [false, true]) for (const width of widths) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    if (widths.length > 1) await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  if (widths.length > 1) await page.setViewportSize(size);
}
const middle = (selector, text) => page.evaluate(([css, words]) => {
  const found = [...document.querySelectorAll(css)].find((node) => !words || node.textContent.trim() === words);
  found.scrollIntoView({ block: "nearest" });
  const { left, top, bottom, width } = found.getBoundingClientRect();
  return { left, top, bottom, x: left + width / 2, y: (top + bottom) / 2 };
}, [selector, text]);
/** Takes the margin of a text of the script to a height of the window. */
async function carry(text, to, held) {
  const margin = await page.evaluate(() => document.querySelector(".text").getBoundingClientRect().left + 44);
  const { y } = await middle(".ti, .li", text);
  await page.mouse.move(margin, y);
  await page.mouse.move(margin, y + 1);
  await page.waitForSelector(".grip");
  await page.mouse.down();
  await page.mouse.move(margin + 3, y + 8);
  await page.mouse.move(margin + 3, to, { steps: 4 });
  await held?.();
  await page.mouse.up();
}
const top = async (text) => (await middle(".ti, .li", text)).top;
/** Names of sections and first words of slides, in the order they are read. */
const outline = (css) => page.evaluate((all) => [...document.querySelectorAll(all)].map((node) => (node.matches(".sec") ? `[${node.querySelector("input")?.value ?? node.querySelector(".sec-name").textContent}]` : node.dataset.name ?? node.textContent)).join(" "), css);
const is = (read, want) => until(async () => (await read()) === want, "").catch(async () => assert.equal(await read(), want));
const slides = () => outline(".sec, .ti");
const DECK = "Uno\nalfa\nbeta\n\nDos\n- gamma\n- delta\n\nTres\n\nCuatro\ntexto";
let file;

export const failed = await run("order", {
  async "lines are taken by their margin, inside a slide and to another"() {
    await t.clip("paste", { "text/plain": DECK });
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n- gamma\n- delta\n\nTres\n\n*Cuatro\ntexto");
    await carry("beta", await top("alfa"));
    await t.scriptIs("Uno\nbeta\nalfa\n\nDos\n- gamma\n- delta\n\nTres\n\n*Cuatro\ntexto");
    await carry("alfa", (await middle(".li", "delta")).bottom, () => shoot("linea", [1440]));
    await t.scriptIs("Uno\nbeta\n\nDos\n- gamma\n- delta\nalfa\n\nTres\n\n*Cuatro\ntexto");
    // An empty slide takes them too.
    await carry("gamma", (await middle(".ti", "Tres")).bottom + 2);
    await t.scriptIs("Uno\nbeta\n\nDos\n- delta\nalfa\n\nTres\n- gamma\n\n*Cuatro\ntexto");
    await t.press("Control+z", "Control+z", "Control+z");
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n- gamma\n- delta\n\nTres\n\n*Cuatro\ntexto");
  },
  async "a press without moving selects the line, Escape lets go, and what hangs goes along"() {
    await carry("alfa", await top("alfa") + 11);
    await page.mouse.move(700, 850);
    const margin = (await middle(".text")).left + 44;
    const { y } = await middle(".li", "alfa");
    await page.mouse.move(margin, y);
    await page.mouse.click(margin, y);
    assert.equal(await page.evaluate(() => getSelection().toString()), "alfa");
    await carry("beta", await top("Uno"), () => t.press("x", "Escape"));
    await t.scriptIs("*Uno\nalfa\nbeta\n\nDos\n- gamma\n- delta\n\nTres\n\nCuatro\ntexto");
    await page.click(".li:text-is('delta')");
    await t.press("End", "Tab");
    await carry("gamma", (await middle(".ti", "Tres")).bottom + 2);
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n\n*Tres\n- gamma\n- delta\n\nCuatro\ntexto");
    // The caret went with its text.
    await t.type("!");
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n\n*Tres\n- gamma\n- delta!\n\nCuatro\ntexto");
  },
  async "by keyboard, over the edge of a slide"() {
    await t.press("Alt+Shift+ArrowUp");
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n\n*Tres\n- delta!\n- gamma\n\nCuatro\ntexto");
    await t.press("Alt+Shift+ArrowUp");
    await t.scriptIs("Uno\nalfa\nbeta\n\n*Dos\n- delta!\n\nTres\n- gamma\n\nCuatro\ntexto");
    await t.press("Alt+Shift+ArrowDown", "Alt+Shift+ArrowDown", "Alt+Shift+ArrowDown", "Alt+Shift+ArrowDown", "Alt+Shift+ArrowDown", "Alt+Shift+ArrowDown");
    await t.scriptIs("Uno\nalfa\nbeta\n\nDos\n\nTres\n- gamma\n\n*Cuatro\ntexto\n- delta!");
  },
  async "slides are taken by their number, several when they are selected"() {
    await carry("Cuatro", await top("Uno") - 4, () => shoot("diapositiva", [1440]));
    await is(slides, "Cuatro Uno Dos Tres");
    await page.click(".li:text-is('alfa')");
    await t.press("Home");
    await page.click(".ti:text-is('Dos')", { modifiers: ["Shift"] });
    await carry("Uno", (await middle(".li", "gamma")).bottom + 10);
    await is(slides, "Cuatro Tres Uno Dos");
    await t.press("Alt+ArrowUp");
    await is(slides, "Cuatro Tres Dos Uno");
    await t.press("Control+z", "Control+z", "Control+z");
    await is(slides, "Uno Dos Tres Cuatro");
  },
  async "a section starts at a slide, gets a name, and everything stays in one"() {
    const command = async (text) => { await t.press("Control+k"); await t.type(text); await t.press("Enter"); };
    await page.click(".ti:text-is('Tres')");
    await command("sección nueva");
    await page.waitForSelector("input.sec-name");
    await t.type("El final");
    await shoot("seccion");
    await t.press("Enter");
    await is(slides, "[Sección predeterminada] Uno Dos [El final] Tres Cuatro");
    // The caret is where it was.
    await t.type("xy");
    await t.press("Backspace", "ArrowLeft", "Delete");
    await is(slides, "[Sección predeterminada] Uno Dos [El final] Tres Cuatro");
    // At the edge of a section it goes into the other without passing any slide.
    await t.press("Alt+ArrowUp");
    await is(slides, "[Sección predeterminada] Uno Dos Tres [El final] Cuatro");
    await t.press("Alt+ArrowUp");
    await is(slides, "[Sección predeterminada] Uno Tres Dos [El final] Cuatro");
    await carry("Uno", (await middle(".sec-name", "El final")).bottom + 4);
    await is(slides, "[Sección predeterminada] Tres Dos [El final] Uno Cuatro");
    // A whole one, by its name.
    const from = await middle(".sec-name", "El final");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 20);
    await page.mouse.move(from.x, await top("Tres") - 20, { steps: 3 });
    await page.mouse.up();
    await is(slides, "[El final] Uno Cuatro [Sección predeterminada] Tres Dos");
    await page.hover(".sec >> nth=1");
    await page.click(".sec-x >> nth=1");
    await is(slides, "[El final] Uno Cuatro Tres Dos");
    await t.press("Control+z");
    await is(slides, "[El final] Uno Cuatro [Sección predeterminada] Tres Dos");
    await t.press("Control+s");
    file = p.file("orden.pptx");
    await t.answer(file);
    await t.clean();
    const xml = new Map(await parts(file)).get("ppt/presentation.xml");
    assert.match(xml, /name="El final"[^>]*><p14:sldIdLst><p14:sldId id="\d+"\/><p14:sldId id="\d+"\/><\/p14:sldIdLst>/);
    if (shots) await copyFile(file, path.join(shots, "orden.pptx"));
  },
  async "in a deck of others the slides are taken as they are"() {
    file = p.file("ajena.pptx");
    await copyFile(path.join(decks, "08-structure.pptx"), file);
    await t.press("Control+o");
    await t.answer(file);
    await page.waitForSelector(".thumbs .thumb");
    const names = () => page.evaluate(() => [...document.querySelectorAll(".thumbs .sec-name, .thumbs button[aria-label^='Diapo']")].map((node) => (node.matches(".sec-name") ? `[${node.textContent}]` : /Slide (\d)/.exec(node.ariaLabel)[1])).join(" "));
    await until(async () => (await names()).includes("6"), "not open");
    const before = await names();
    console.log(before);
    const box = async (nth) => page.evaluate((index) => { const { x, y, width, height } = document.querySelectorAll(".thumb button")[index].getBoundingClientRect(); return { x: x + width / 2, top: y, y: y + height / 2, bottom: y + height }; }, nth);
    const [a, c] = [await box(0), await box(2)];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x, a.y + 12);
    await page.mouse.move(c.x, c.bottom - 8, { steps: 4 });
    await shoot("lista", [1440]);
    await page.mouse.up();
    await until(async () => (await names()) !== before, "not moved");
    console.log(await names());
    // A press alone still goes to the slide.
    const last = await box(4);
    await page.mouse.click(last.x, last.y);
    await until(async () => (await page.getAttribute(".thumb:last-of-type button, .thumbs [aria-current]", "aria-label")) !== null, "");
    await t.press("Control+z");
    await is(names, before);
    assert.ok(readDeck(file));
  },
}, t);
await p.clean();
process.exit(failed);
