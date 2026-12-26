/** The gallery of shapes, and hands that are faster than the window. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, parts, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const file = p.file("ajena.pptx");
await copyFile(path.join(decks, "02-shapes.pptx"), file);
const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");

const point = (x, y) => page.evaluate(([x, y]) => { const box = document.querySelector(".live .slide").getBoundingClientRect(); return [box.x + (x * box.width) / 1280, box.y + (y * box.width) / 1280]; }, [x, y]);
const click = async (x, y) => page.mouse.click(...(await point(x, y)));
const chosen = () => page.getAttribute(".live", "aria-label");
const save = async () => { await page.waitForTimeout(80); await t.press("Control+s"); await t.clean(); };
const xml = async (of = file, part = "ppt/slides/slide1.xml") => { await save(); return Buffer.from((await parts(of)).find(([name]) => name === part)[1], "latin1").toString("utf8"); };
const undoAll = async () => { for (let times = 0; times < 60 && !(await page.isDisabled('[data-command="edit.undo"]')); times++) { await t.press("Control+z"); await page.waitForTimeout(60); } };
const open = () => page.click('.bar [aria-label="Formas"]');
const here = '.ui-pop:popover-open ';
/** Dressed in a color, to see it from the file. */
const paint = async (color) => { await page.click('.bar [aria-label^="Relleno"]'); await page.click(`${here}[data-color="${color}"]`); };
/** Letters as a keyboard gives them, also those that Playwright would write as a paste because they are not on an English one. None waits for the one before. */
const strike = async (text) => {
  const session = await page.context().newCDPSession(page);
  await Promise.all([...text].flatMap((letter) => [["keyDown", { text: letter }], ["keyUp", {}]].map(([type, more]) => session.send("Input.dispatchKeyEvent", { type, key: letter, ...more }))));
  await session.detach();
};
const shape = async (id) => new RegExp(`<p:cNvPr id="${id}".*?</p:sp>`, "s").exec(await xml())?.[0] ?? "";
const pictures = async (name) => {
  if (!shots) return;
  for (const [width, dark] of [[1440, false], [1440, true], [820, false]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
};

export const failed = await run("shapes", {
  async "every shape is drawn in the gallery with its outline and its name"() {
    await t.press("Control+o");
    await t.answer(file);
    await until(async () => (await t.tabs()).includes("*ajena"), "not open");
    await page.waitForSelector(".live .slide");
    await open();
    await until(() => page.evaluate(() => document.querySelectorAll(".gallery .shape-icon path").length > 48), "no outlines");
    const all = await page.evaluate(() => [...document.querySelectorAll(".gallery-row button")].map((node) => ({ id: node.dataset.command, name: node.getAttribute("aria-label"), box: (({ width, height }) => ({ width, height }))(node.querySelector("svg").getBBox()), out: node.scrollWidth > node.clientWidth })));
    assert.equal(all.length, 48);
    assert.equal(new Set(all.map(({ name }) => name)).size, 48);
    for (const { id, name, box, out } of all) assert.ok(name && !name.includes(".") && !out && Math.max(box.width, box.height) > 13 && Math.max(box.width, box.height) < 24, `${id} ${name} ${JSON.stringify(box)}`);
    await pictures("galeria");
    await t.press("Escape");
  },
  async "found by its name, with the keys alone, and drawn as a shape of PowerPoint"() {
    await click(1200, 700);
    await open();
    await page.waitForSelector(`${here}.menu-search:focus`);
    await t.type("nube");
    await until(() => page.evaluate((from) => document.querySelector(`${from}.menu-scroll .ui-item`)?.textContent === "Nube", here), "not found");
    await pictures("galeria-buscar");
    await t.press("Enter");
    // Asked with the keys, it goes to the middle.
    await until(async () => /Nube/.test(await chosen()), "no cloud");
    assert.match(await xml(), /name="Nube \d+"\/>.*prst="cloud"/s);
    // Without a word, the arrows walk through the rows and back to the search.
    await open();
    await page.waitForSelector(`${here}.menu-search:focus`);
    await t.press("ArrowDown", "ArrowDown", "ArrowRight", "ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.command), "insert.roundRect");
    await t.press("ArrowUp", "ArrowUp", "ArrowUp");
    assert.equal(await page.evaluate(() => document.activeElement.className.includes("menu-search")), true);
    await t.press("Escape");
    await undoAll();
  },
  async "a star and a bent line, drawn with the pointer"() {
    await open();
    await page.click(`${here}[data-command="insert.star5"]`);
    const [a, b, c] = [await point(700, 400), await point(860, 552), await point(1000, 640)];
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 4 });
    await page.mouse.up();
    await until(async () => /Estrella/.test(await chosen()), "no star");
    await t.press("Escape");
    await open();
    await page.click(`${here}[data-command="insert.elbowArrow"]`);
    await page.mouse.move(...b);
    await page.mouse.down();
    await page.mouse.move(...c, { steps: 4 });
    assert.equal(await page.locator(".stroke path").count(), 2);
    await pictures("conector-angulo");
    await page.mouse.up();
    await until(async () => (await page.locator('.over [data-handle="end1"]').count()) === 1, "no line");
    const now = await xml();
    assert.match(now, /prst="star5"/);
    assert.match(now, /prst="bentConnector3".*<a:tailEnd type="triangle"\/>/s);
    await undoAll();
  },
  async "typing with a shape taken writes in it, from the first letter"() {
    await click(300, 200);
    await until(async () => (await chosen()) !== "Diapositiva", "nothing taken");
    const id = await page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelector(".s[data-id]") && [...document.querySelectorAll(".over .frame")].length);
    assert.equal(id, 1);
    await strike("Rápido y entero");
    await until(async () => (await page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await t.press("Escape");
    const now = await xml();
    assert.match(now.replace(/<[^>]+>/g, ""), /Rápido y entero/);
    await undoAll();
  },
  async "letters typed right after drawing a box, or a click in it, are all there"() {
    for (const text of ["primera caja", "año y niño", "tercera caja"]) {
      await open();
      await page.click(`${here}[data-command="insert.text"]`);
      await click(700, 600);
      await strike(text);
      await until(async () => (await page.evaluate(() => document.querySelector(".live .slide").shadowRoot.activeElement?.textContent ?? "")).includes(text), `${text} is not whole`);
      await t.press("Escape", "Escape");
      await undoAll();
    }
  },
  async "the look copied is that of the shape taken when the key was pressed"() {
    const spots = [[300, 200], [900, 200]];
    const ids = [];
    for (const [index, drawing] of ["rect", "ellipse"].entries()) {
      await open();
      await page.click(`${here}[data-command="insert.${drawing}"]`);
      const [a, b] = [await point(700 + 220 * index, 420), await point(860 + 220 * index, 540)];
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b, { steps: 3 });
      await page.mouse.up();
      await until(async () => (index ? /Elipse/ : /Rect/).test(await chosen()), "not drawn");
      ids.push(Number(/ (\d+)$/.exec(await chosen())[1]));
      spots[index] = [780 + 220 * index, 480];
      await t.press("Escape");
    }
    for (const color of ["accent3", "accent4", "accent5"]) {
      await click(...spots[0]);
      await paint(color);
      // None of these waits for the one before.
      await page.keyboard.press("Control+Shift+c");
      await click(...spots[1]);
      await page.keyboard.press("Control+Shift+v");
      await until(async () => (await shape(ids[1])).includes(`val="${color}"`), `not copied ${color}`);
      assert.ok((await shape(ids[0])).includes(`val="${color}"`));
      await page.keyboard.press("Escape");
    }
    // Bold for the first, although the second is taken at once.
    await click(...spots[0]);
    await page.keyboard.type("uno");
    await until(async () => (await page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await t.press("Escape");
    await page.keyboard.press("Control+b");
    await click(...spots[1]);
    await until(async () => /b="1"/.test(await shape(ids[0])), "not bold");
    assert.doesNotMatch(await shape(ids[1]), /b="1"/);
    await page.keyboard.press("Escape");
    await undoAll();
  },
}, t);
await p.clean();
process.exit(failed);
