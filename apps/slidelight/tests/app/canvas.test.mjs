/** The slide as a canvas: shapes taken, placed, made and written by mouse and by keyboard. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, listDeck, parts, place, readDeck, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const EMU = 9525;

function canvas(t) {
  const { page } = t;
  const live = (read, arg) => page.evaluate(([code, value]) => new Function("root", "arg", `return (${code})(root, arg)`)(document.querySelector(".live .slide").shadowRoot, value), [read.toString(), arg]);
  /** Pixels of the window of the live slide. */
  const slide = () => page.evaluate(() => { const { x, y, width } = document.querySelector(".live .slide").getBoundingClientRect(); return { x, y, width }; });
  let told = false;
  const c = {
    ...t,
    width: 1280,
    /** A point of the slide in the window, from its pixels. */
    async point(x, y) {
      const box = await slide();
      const scale = box.width / c.width;
      return [box.x + x * scale, box.y + y * scale];
    },
    async click(x, y, options) { await t.settle(); await page.mouse.click(...await c.point(x, y), options); },
    async drag(from, to, keys = [], held = null) {
      await t.settle();
      const [a, b] = [await c.point(...from), await c.point(...to)];
      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 });
      await page.mouse.move(...b, { steps: 3 });
      await held?.();
      await page.mouse.up();
      for (const key of keys) await page.keyboard.up(key);
    },
    /** Drags a handle by pixels of the slide. */
    async pull(handle, dx, dy, keys, held) {
      const from = await page.evaluate((name) => { const { x, y, width, height } = document.querySelector(`.over [data-handle="${name}"]`).getBoundingClientRect(); return [x + width / 2, y + height / 2]; }, handle);
      const box = await slide();
      const scale = box.width / c.width;
      const own = [(from[0] - box.x) / scale, (from[1] - box.y) / scale];
      await c.drag(own, [own[0] + dx, own[1] + dy], keys, held);
    },
    chosen: () => page.getAttribute(".live", "aria-label").then((label) => label.replace(/^Diapositiva(\. )?/, "")),
    chosenIs: (expected) => until(async () => (await c.chosen()) === expected, `chosen is not ${expected}`).catch(async (error) => { throw new Error(`${error.message} but ${await c.chosen()}`); }),
    /** Place on the screen of a shape by its id, in pixels of the slide: x, y, w, h. */
    async box(id) {
      const { x, y, width } = await slide();
      const own = await live((root, key) => { const node = root.querySelector(`.s[data-id="${key}"]`); if (!node) return null; const box = node.getBoundingClientRect(); return [box.x, box.y, box.width, box.height]; }, id);
      const scale = width / c.width;
      return own && [(own[0] - x) / scale, (own[1] - y) / scale, own[2] / scale, own[3] / scale];
    },
    boxIs: (id, expected, reach = 1.5) => until(async () => { const box = await c.box(id); return box && box.every((value, index) => Math.abs(value - expected[index]) <= reach); }, `box of ${id}`).catch(async (error) => { throw new Error(`${error.message}: ${await c.box(id)} is not ${expected}`); }),
    gone: (id) => until(async () => (await c.box(id)) === null, `${id} is still there`),
    async open(name) {
      const file = p.file(`own-${name}`);
      await copyFile(path.join(decks, name), file);
      const old = await page.evaluateHandle(() => document.querySelector(".live .slide"));
      await t.press("Control+o");
      await t.answer(file);
      await until(async () => (await t.tabs()).includes(`*own-${name.replace(".pptx", "")}`), "not open");
      // The tab comes before its slide.
      await until(() => page.evaluate((before) => { const now = document.querySelector(".live .slide"); return now !== before && now?.shadowRoot.querySelector(".s") != null; }, old), "not drawn");
      // Said once, when it is opened and not when its tab comes back.
      if (name === "03-drawing.pptx" && !told) {
        told = true;
        await until(() => page.evaluate(() => /más simples que PowerPoint, sin .*la trama exacta/.test(document.querySelector(".notices")?.innerText)), "what is drawn simpler is not said");
        // It goes by itself after some seconds, and the slide grows.
        await page.click('.notices [aria-label="Cerrar aviso"]');
        await page.waitForTimeout(150);
      }
      return file;
    },
    async go(nth) {
      await page.click(`.thumbs li:nth-child(${nth}) button`);
      await until(() => page.evaluate((index) => { const [thumb, own] = [document.querySelector(`.thumbs li:nth-child(${index}) .slide`), document.querySelector(".live .slide")].map((node) => node?.shadowRoot.textContent); return thumb === own && thumb !== undefined; }, nth), "not that slide");
      await page.waitForTimeout(80);
    },
    /** A command by its menu, with the mouse. */
    async item(id) {
      const menu = id.startsWith("insert") ? "Formas" : /front|back|forward|backward|group/.test(id) ? "Ordenar" : "Alinear";
      await page.click(`.bar [aria-label="${menu}"]`);
      await page.click(`.ui-pop:popover-open [data-command="${id}"]`);
    },
    insert: (id) => c.item(id),
    async save() {
      // A change shows in the tab when the engine answers.
      await page.waitForTimeout(80);
      await t.press("Control+s");
      await t.clean().catch(async (error) => { throw new Error(`${error.message}: ${await page.evaluate(() => [...document.querySelectorAll(".notice, .ui-dialog")].map((item) => item.innerText).join("|"))}`); });
    },
    async shoot(name) {
      if (!shots) return;
      for (const dark of [false, true]) for (const [width, height] of [[1440, 900], [820, 900]]) {
        await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
        await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
      }
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(100);
    },
  };
  return c;
}
/** Place in the file of a shape: x, y, w, h in pixels of the slide, and its turn. */
const saved = (file, slide, id) => {
  const line = listDeck(file).split(/^(?=\d+\t)/m)[slide - 1].split("\n").find((row) => new RegExp(`^\\s+${id}\\t`).test(row));
  if (!line) return null;
  const [, x, y, w, h, r] = /(-?\d+),(-?\d+) (\d+)x(\d+) r([\d.]+)/.exec(line);
  return [...[x, y, w, h].map((value) => Math.round(Number(value) / EMU)), Number(r)];
};
const near = (got, want, reach = 1) => assert.ok(got && got.every((value, index) => Math.abs(value - want[index]) <= reach), `${got} is not ${want}`);
const changed = async (before, after) => {
  const [a, b] = [new Map(before), new Map(after)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name)).sort();
};

const t = canvas(hands(await p.start()));
await t.page.setViewportSize({ width: 1440, height: 900 });
await t.page.waitForSelector(".script-page .text");
let file;
let before;

export const failed = await run("canvas", {
  async "a shape is taken, moved, stopped at the others, and undone"() {
    file = await t.open("03-drawing.pptx");
    before = await parts(file);
    await t.click(100, 80);
    await t.chosenIs("Rectángulo 1");
    await t.boxIs(2, [40, 40, 213.3, 120], 6);
    await t.drag([100, 80], [160, 113], ["Alt"]);
    await t.boxIs(2, [100, 73, 213.3, 120], 6);
    await t.drag([160, 113], [100, 82]);
    // Two pixels from the row of the others: it stops there.
    await t.save();
    near(saved(file, 1, 2), [40, 40, 213, 120, 0]);
    await t.press("Control+z", "Control+z");
    await t.page.waitForTimeout(150);
    await t.save();
    assert.deepEqual(await changed(before, await parts(file)), []);
  },
  async "size, from a side, a corner, the centre, and in proportion"() {
    await t.click(100, 80);
    await t.pull("1,0", 40, 0, ["Alt"]);
    await t.pull("1,1", 20, 30, ["Alt"]);
    await t.save();
    near(saved(file, 1, 2), [40, 40, 273, 150, 0]);
    await t.pull("1,0", 10, 0, ["Alt", "Control"]);
    await t.save();
    near(saved(file, 1, 2), [30, 40, 293, 150, 0]);
    await t.pull("1,1", 293, 0, ["Alt", "Shift"], () => t.press("Escape"));
    await t.boxIs(2, [30, 40, 293, 150], 6);
    await t.pull("1,1", 147, 0, ["Alt", "Shift"]);
    await t.save();
    near(saved(file, 1, 2), [30, 40, 440, 225, 0], 1.6);
    await t.press("Control+z", "Control+z", "Control+z", "Control+z");
    await t.boxIs(2, [40, 40, 213.3, 120], 6);
    assert.deepEqual(await changed(before, await saveNow()), []);
  },
  async "a turned one is pulled along its own sides, and turned"() {
    await t.click(860, 260);
    await t.chosenIs("Flecha: a la derecha 9");
    await t.pull("turn", 160, 0, ["Shift"]);
    await t.save();
    const [, , w, h, r] = saved(file, 1, 10);
    assert.ok(r % 15 === 0 && r !== 200, `turned to ${r}`);
    near([w, h], [173, 93]);
    await t.press("Control+z", "Alt+ArrowRight");
    await t.save();
    assert.equal(saved(file, 1, 10)[4], 215);
    await t.press("Control+z");
  },
  async "several at once: with Shift, with a band, lined up and spread"() {
    await t.press("Escape");
    await t.click(100, 80);
    await t.page.keyboard.down("Shift");
    await t.click(400, 90);
    await t.page.keyboard.up("Shift");
    await t.chosenIs("Rectángulo 1, Elipse 2");
    await t.press("Escape");
    // From the empty corner over the first row.
    await t.drag([20, 20], [785, 190]);
    await t.chosenIs("Rectángulo 1, Elipse 2, Rectángulo: esquinas redondeadas 3");
    await t.shoot("varias");
    await t.drag([100, 80], [120, 130], ["Alt"]);
    await t.save();
    near(saved(file, 1, 2), [60, 90, 213, 120, 0]);
    near(saved(file, 1, 4), [567, 90, 213, 120, 0]);
    await t.press("Control+z");
    await t.item("shape.right");
    await t.save();
    near(saved(file, 1, 2), [547, 40, 213, 120, 0]);
    await t.press("Control+z");
    await t.press("Control+g");
    await until(async () => /^Grupo/.test(await t.chosen()), "no group");
    await t.pull("1,1", 180, 30, ["Alt"]);
    await t.save();
    near(saved(file, 1, 2), [40, 40, 267, 150, 0]);
    await t.press("Control+Shift+g");
    await until(async () => (await t.chosen()).split(", ").length === 3, "not apart");
    await t.press("Control+z", "Control+z", "Control+z");
    assert.deepEqual(await changed(before, await saveNow()), []);
  },
  async "the inner shapes of a group, by a second click"() {
    await t.go(2);
    await t.press("F6");
    const [x, y, w, h] = await t.box(2);
    await t.click(x + w / 2, y + h / 2);
    await t.chosenIs("Grupo 5");
    await t.click(x + w / 2, y + h / 2);
    await t.chosenIs("Rectángulo 1");
    await t.drag([x + w / 2, y + h / 2], [x + w / 2 + 40, y + h / 2 - 20], ["Alt"]);
    await t.boxIs(2, [x + 40, y - 20, w, h]);
    await t.save();
    near(saved(file, 2, 5).slice(0, 2), [3421914 / EMU, 2030440 / EMU]);
    await t.press("Escape");
    await t.chosenIs("Grupo 5");
    await t.press("Control+z");
    await t.go(1);
  },
  async "by keyboard alone: go through, move, resize, copy, order and delete"() {
    await t.page.focus(".live");
    await t.press("Escape", "Tab", "Tab");
    await t.chosenIs("Elipse 2");
    await t.press("ArrowRight", "ArrowRight", "Shift+ArrowDown", "Control+ArrowRight", "Control+Shift+ArrowDown");
    await t.save();
    near(saved(file, 1, 3), [295, 50, 214, 130, 0]);
    await t.press("Control+d");
    await until(async () => (await t.chosen()) === "Elipse 2" && (await t.page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s").length)) > 12, "no copy");
    await t.press("Control+Shift+PageDown");
    await t.save();
    const rows = listDeck(file).split("\n").slice(1);
    assert.match(rows[0], /Elipse 2/);
    await t.press("Delete");
    await t.chosenIs("");
    await t.press("Control+z", "Control+z", "Control+z", "Control+z", "Control+z", "Control+z", "Control+z");
    await until(async () => t.page.isDisabled('[data-command="edit.undo"]'), "still something to undo", 5).catch(() => {});
    for (let times = 0; times < 6 && !(await t.page.isDisabled('[data-command="edit.undo"]')); times++) await t.press("Control+z");
    assert.deepEqual(await changed(before, await saveNow()), []);
  },
  async "a line keeps joined to what it joins"() {
    await t.click(300, 433);
    await t.press("Escape");
    // Shape 11 is where the connector starts.
    await t.click(120, 420);
    await t.chosenIs("Rectángulo 10");
    const [x, y, w, h] = await t.box(13);
    await t.drag([120, 420], [150, 450], ["Alt"]);
    await until(async () => { const now = await t.box(13); return Math.abs(now[0] - x - 30) < 2 && Math.abs(now[0] + now[2] - x - w) < 2; }, "the line stayed");
    await t.save();
    await t.press("Control+z");
    await t.boxIs(13, [x, y, w, h]);
  },
  async "drawn: a rectangle, a line that joins, and a text"() {
    await t.press("Escape");
    await t.insert("insert.rect");
    await t.drag([700, 420], [900, 540], ["Alt"]);
    await until(async () => /^Rectángulo/.test(await t.chosen()), "nothing made");
    await t.save();
    const made = listDeck(file).split("\n2\t")[0].split("\n").filter((row) => /^\t\d/.test(row)).at(-1);
    const id = Number(made.trim().split("\t")[0]);
    near(saved(file, 1, id), [700, 420, 200, 120, 0]);
    await t.insert("insert.arrow");
    // From the side of the ellipse to the side of the new one.
    await t.drag([533, 567], [702, 482], [], () => t.shoot("conector"));
    await until(async () => (await t.page.locator('.over [data-handle="end1"]').count()) === 1, "no line");
    await t.save();
    const xml = new Map(await parts(file)).get("ppt/slides/slide1.xml");
    assert.match(xml, new RegExp(`<a:endCxn id="${id}" idx="1"/>`));
    await t.press("Escape");
    await t.insert("insert.text");
    await t.drag([700, 580], [1000, 610], ["Alt"]);
    await until(async () => (await t.page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await t.type("Una caja que crece con lo que se escribe en ella hasta tener tres líneas enteras");
    await t.shoot("texto");
    await t.press("Escape");
    await t.save();
    const text = listDeck(file).split("\n").find((row) => row.includes("Una caja que crece"));
    const [, high] = /x(\d+) r/.exec(text);
    assert.ok(Number(high) / EMU > 60, `it did not grow: ${text}`);
    // Left empty, it goes.
    await t.insert("insert.text");
    await t.click(300, 640);
    await until(async () => (await t.page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await t.press("Escape");
    await t.chosenIs("");
    await t.page.waitForTimeout(100);
    assert.equal(await t.page.evaluate(() => document.querySelector(".tab[aria-selected=true] .tab-dot") !== null), false);
    if (shots) await copyFile(file, path.join(shots, "dibujado.pptx"));
  },
  async "an empty place of an imported slide is written by a click"() {
    file = await t.open("08-structure.pptx");
    before = await parts(file);
    await t.click(400, 100);
    await t.press("Enter", "Control+a", "Delete", "Escape");
    await t.page.waitForSelector(".hole");
    assert.equal(await t.page.textContent(".hole"), "Haz clic para escribir un título");
    await t.press("Escape");
    await t.shoot("hueco");
    await t.click(400, 100);
    await until(async () => (await t.page.locator(".frame[data-writing]").count()) === 1, "not writing");
    assert.equal(await t.page.locator(".hole").count(), 0);
    await t.type("Otro título");
    await t.press("Escape");
    await t.save();
    assert.match(listDeck(file), /title#0\t.*"Otro título"/);
    assert.deepEqual(await changed(before, await parts(file)), ["ppt/slides/slide1.xml"]);
    if (shots) await copyFile(file, path.join(shots, "hueco.pptx"));
  },
  async "inserted, lined up and undone from the palette, without the mouse"() {
    const find = async (text) => { await t.press("Control+k"); await t.type(text); await t.press("Enter"); };
    await find("insertar elipse");
    await until(async () => /^Elipse/.test(await t.chosen()), "no ellipse");
    await find("alinear abajo");
    await t.save();
    const [id] = /\t(\d+)\tsp\tElipse/.exec(listDeck(file)).slice(1);
    near(saved(file, 1, id), [560, 560, 160, 160, 0]);
    await find("insertar cuadro");
    await until(async () => (await t.page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await t.type("Desde el teclado");
    await t.press("Escape");
    await t.save();
    assert.match(listDeck(file), /Desde el teclado/);
  },
  async "in a deck with a script both say the same"() {
    await t.press("Control+n");
    await t.page.waitForSelector(".script-page .text");
    // Playwright writes accents without a key, and the app could not hold them while the deck opens.
    await until(() => t.page.evaluate(() => document.activeElement?.classList.contains("ProseMirror")), "no focus");
    await t.page.waitForTimeout(100);
    await t.type("Portada");
    await t.press("Enter");
    await t.type("Un subtítulo");
    await t.press("Enter", "Enter");
    await t.type("Dos");
    await t.press("Enter");
    await t.type("Una línea");
    await t.slideIs("Dos|Una línea");
    assert.equal(await t.page.locator(".hole").count(), 0);
    await t.insert("insert.ellipse");
    await t.drag([900, 400], [1100, 600], ["Alt"]);
    await until(async () => /^Elipse/.test(await t.chosen()), "no ellipse");
    await t.scriptIs(await t.script());
    // The text of the slide goes on from the script.
    await t.page.click(".blk:nth-child(2) .li");
    await t.chosenIs("");
    await t.press("End");
    await t.type(" más");
    await t.slideIs("Dos|Una línea más");
    await t.page.waitForTimeout(150);
    // The box of the lines goes, and so do its lines.
    const body = await t.page.evaluate(() => { const { x, y, width, height } = [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s[data-id]")][1].getBoundingClientRect(); return [x + width / 2, y + 12]; });
    await t.page.mouse.click(...body);
    await t.shoot("guion");
    await t.press("Delete");
    await t.slideIs("Dos");
    await until(async () => !(await t.script()).includes("Una línea"), "the script kept it");
    await t.press("Control+z");
    await t.slideIs("Dos|Una línea más");
    assert.match(await t.script(), /Una línea más/);
    await t.press("Control+s");
    file = p.file("guion.pptx");
    await t.answer(file);
    await t.clean();
    assert.match(readDeck(file), /Una línea más/);
    if (shots) await copyFile(file, path.join(shots, "guion.pptx"));
  },
  async "a picture of a composition is copied and grouped"() {
    await t.press("Control+n");
    await until(() => t.page.evaluate(() => document.activeElement?.classList.contains("ProseMirror")), "no focus");
    await t.page.waitForTimeout(100);
    await t.type("La plaza");
    await t.press("Enter");
    await t.type("Ni una sombra");
    const photo = await t.page.evaluate(async () => {
      const canvas = new OffscreenCanvas(800, 500);
      const c = canvas.getContext("2d");
      [["#9fc4dc", 0], ["#d6b28c", 200], ["#465058", 400]].forEach(([color, top]) => { c.fillStyle = color; c.fillRect(top / 2, top, 800, 200); });
      return btoa(String.fromCharCode(...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer())));
    });
    const [chooser] = await Promise.all([t.page.waitForEvent("filechooser"), t.page.click('[data-command="picture.insert"]')]);
    await chooser.setFiles({ name: "Plaza.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo, "base64") });
    const pictures = () => t.page.evaluate(() => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s image")].map((image) => { const { x, y, width, height } = image.closest(".s").getBoundingClientRect(); return [x, y, width, height]; }));
    await until(async () => (await pictures()).length === 1, "no picture");
    const [[x, y, w, h]] = await pictures();
    await t.page.mouse.click(x + w / 2, y + h / 2);
    await t.chosenIs("Plaza");
    await t.press("Control+d");
    await until(async () => (await pictures()).length === 2, "no copy");
    assert.equal(((await t.script()).match(/Plaza/g) ?? []).length, 2);
    await t.press("Shift+ArrowUp");
    await t.page.keyboard.down("Shift");
    await t.page.mouse.click(x + 3, y + h / 4);
    await t.page.keyboard.up("Shift");
    await t.chosenIs("Plaza, Plaza");
    await t.press("Control+g");
    await until(async () => /^Grupo/.test(await t.chosen()), "no group");
    near((await pictures()).find(([left]) => Math.abs(left - x) < 2), [x, y, w, h], 2);
    await t.shoot("imagenes");
    await t.press("Control+s");
    file = p.file("imagenes.pptx");
    await t.answer(file);
    await t.clean();
    assert.equal((await parts(file)).filter(([name]) => name.startsWith("ppt/media/")).length, 1);
    if (shots) await copyFile(file, path.join(shots, "imagenes.pptx"));
  },
  async "shapes go to another slide and to another deck, and back with undo"() {
    file = await t.open("03-drawing.pptx");
    before = await parts(file);
    const texts = () => t.page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s").length);
    await t.click(100, 80);
    await t.chosenIs("Rectángulo 1");
    await t.press("Shift+Tab");
    await t.click(100, 80);
    const data = await t.clip("copy");
    assert.match(data["text/html"], /data-slidelight-shapes/);
    await t.clip("paste", data);
    await until(async () => (await t.box(2)) && (await t.chosen()) === "Rectángulo 1", "not pasted here");
    await t.press("Control+z");
    await t.go(2);
    const there = await texts();
    await t.clip("paste", data);
    await t.chosenIs("Rectángulo 1");
    assert.equal(await texts(), there + 1);
    // Pasting leaves the keys on the canvas, and what it cuts comes back somewhere else.
    const cut = await t.clip("cut");
    await until(async () => (await texts()) === there, "it was not cut");
    await t.open("02-shapes.pptx");
    const other = await texts();
    await t.clip("paste", cut);
    await t.chosenIs("Rectángulo 1");
    assert.equal(await texts(), other + 1);
    await t.shoot("pegada");
    file = p.file("own-02-shapes.pptx");
    await t.save();
    assert.match(listDeck(file).split("\n2\t")[0], /Rectángulo 1/);
    if (shots) await copyFile(file, path.join(shots, "pegada.pptx"));
    // Words from elsewhere are a text of the slide.
    await t.press("Escape");
    await t.page.focus(".live");
    await t.clip("paste", { "text/plain": "Dos líneas\r\nde fuera\r\n" });
    await until(async () => (await t.slide()).endsWith("Dos líneas|de fuera"), "no text");
    await t.press("Escape");
    await t.press("Control+z");
    await until(async () => !(await t.slide()).includes("de fuera"), "still there");
  },
  async "pictures of a script go to the script of another deck"() {
    await t.press("Control+n");
    await until(() => t.page.evaluate(() => document.activeElement?.classList.contains("ProseMirror")), "no focus");
    await t.page.waitForTimeout(100);
    const names = () => t.page.evaluate(() => [...document.querySelectorAll(".script .pic")].map((pic) => pic.textContent).join("|"));
    await t.page.click('.tab:has-text("imagenes")');
    // Apart from their group, they are lines again.
    await t.page.waitForTimeout(200);
    await t.press("Control+z");
    await until(async () => (await names()) === "Plaza|Plaza", "").catch(async () => assert.equal(await names(), "Plaza|Plaza", await t.tabs()));
    await t.page.click(".script .pic");
    await t.press("Control+a");
    const data = await t.clip("copy");
    await t.page.click(".tab:has-text('Presentación')");
    await until(async () => (await names()) === "", "not the new one");
    await t.page.click(".script .ti");
    await t.clip("paste", data);
    await t.type("!");
    await until(async () => (await names()) === "Plaza|Plaza", "no pictures");
    await until(() => t.page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s image").length === 2), "not on the slide");
    await t.press("Control+s");
    file = p.file("copiadas.pptx");
    await t.answer(file);
    await t.clean();
    assert.equal((await parts(file)).filter(([name]) => name.startsWith("ppt/media/")).length, 1);
    if (shots) await copyFile(file, path.join(shots, "copiadas.pptx"));
    // With what was copied after it, its pictures are gone, and the words still come.
    await t.press("Control+z", "Control+z");
    await until(async () => (await names()) === "", "not undone");
    await t.clip("paste", { ...data, "text/html": data["text/html"].replace(/data-clip="[^"]*"/, 'data-clip="x"').replace(/data-slides="[\w-]+/, 'data-slides="x') });
    await t.page.waitForSelector(".notice");
    assert.match(await t.script(), /La plaza/);
    assert.equal(await names(), "");
  },
}, t);
async function saveNow() {
  await t.page.waitForTimeout(150);
  await t.save();
  return parts(file);
}
await p.clean();
process.exit(failed);
