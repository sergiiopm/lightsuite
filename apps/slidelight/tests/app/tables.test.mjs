/** Tables of others: writing in their cells, going through them, their rows and columns, and new ones. `--shots <folder>` leaves pictures, `--keep <folder>` the decks. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, doctor, hands, parts, place, run, until } from "./harness.mjs";

const folder = async (name) => {
  const at = process.argv.indexOf(name);
  if (at < 0) return null;
  const out = path.resolve(process.argv[at + 1]);
  await mkdir(out, { recursive: true });
  return out;
};
const [shots, kept] = [await folder("--shots"), await folder("--keep")];
const p = await place();
const PART = "ppt/slides/slide1.xml";
const file = p.file("tablas.pptx");
const URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const cell = (text, marks = "", look = "") => `<a:tc${marks}><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${text ? `<a:r><a:rPr lang="es-ES" sz="1600" dirty="0"/><a:t>${text}</a:t></a:r>` : ""}<a:endParaRPr lang="es-ES" sz="1600" dirty="0"/></a:p></a:txBody><a:tcPr>${look}</a:tcPr></a:tc>`;
const frame = (id, y, rows) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tabla ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr><p:extLst><p:ext uri="{D42A27DB-BD31-4B8C-83A1-F6EECF244321}"/></p:extLst></p:nvPr></p:nvGraphicFramePr><p:xfrm><a:off x="952500" y="${y * 9525}"/><a:ext cx="8572500" cy="${rows.length * 381000}"/></p:xfrm><a:graphic><a:graphicData uri="${URI}"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${'<a:gridCol w="2857500"/>'.repeat(3)}</a:tblGrid>${rows.map((row) => `<a:tr h="381000">${row.join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
await doctor(path.join(decks, "02-shapes.pptx"), {
  [PART]: (xml) => xml.replace(/(<\/p:grpSpPr>).*(<\/p:spTree>)/s, `$1${[
    frame(2, 60, [["Zona", "Hoy", "Mañana"], ["Puerto", "12", ""], ["Centro", "7", "9"]].map((row) => row.map((text) => cell(text)))),
    frame(3, 320, [
      [cell("Dos columnas", ' gridSpan="2"'), cell("", ' hMerge="1"'), cell("C")],
      [cell("Dos filas", ' rowSpan="2"'), cell("E"), cell("F")],
      [cell("", ' vMerge="1"'), cell("H"), cell("I")],
    ]),
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Esquema 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="952500" y="5238750"/><a:ext cx="2857500" cy="952500"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:graphic></p:graphicFrame>`,
  ].join("")}$2`),
}, file);

const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
page.on("console", (m) => process.env.LOG && console.log("   ", m.text().slice(0, 500)));
let before;
const point = (x, y) => page.evaluate(([x, y]) => { const box = document.querySelector(".live .slide").getBoundingClientRect(); return [box.x + (x * box.width) / 1280, box.y + (y * box.width) / 1280]; }, [x, y]);
const click = async (x, y, options) => page.mouse.click(...(await point(x, y)), options);
const drag = async (from, to) => {
  await page.mouse.move(...(await point(...from)));
  await page.mouse.down();
  await page.mouse.move(...(await point((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)), { steps: 3 });
  await page.mouse.move(...(await point(...to)), { steps: 3 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(120);
};
/** The texts of a table as they are on the page. */
const table = (id) => page.evaluate((id) => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(`.s[data-id="${id}"] tr`)].map((row) => [...row.cells].map((cell) => cell.textContent.replaceAll("\u200b", "")).join("|")).join("\n"), id);
const tableIs = (id, expected) => until(async () => (await table(id)) === expected, "table").catch(async () => assert.equal(await table(id), expected));
/** The cell that is being written, what is before the caret and what is selected. */
const where = () => page.evaluate(() => {
  const root = document.querySelector(".live .slide").shadowRoot;
  const box = root.activeElement;
  if (!box?.isContentEditable) return null;
  const now = root.getSelection?.() ?? getSelection();
  const range = document.createRange();
  range.setStart(box, 0);
  range.setEnd(now.anchorNode, now.anchorOffset);
  return `${box.closest("td")?.dataset.cell} ${now.isCollapsed ? range.toString().replaceAll("\u200b", "").length : `"${now}"`}`;
});
const whereIs = (expected) => until(async () => (await where()) === expected, "caret").catch(async () => assert.equal(await where(), expected));
const save = async () => {
  await page.waitForTimeout(80);
  await t.press("Control+s");
  await t.clean();
};
const xml = async () => { await save(); return Buffer.from((await parts(file)).find(([name]) => name === PART)[1], "latin1").toString("utf8"); };
const keep = async (name) => { await save(); if (kept) await doctor(file, { [PART]: (xml) => xml.replace(/<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4".*?<\/p:graphicFrame>/s, "") }, path.join(kept, `${name}.pptx`)); };
const undoAll = async () => { for (let times = 0; times < 60 && !(await page.isDisabled('[data-command="edit.undo"]')); times++) { await t.press("Control+z"); await page.waitForTimeout(60); } };
const same = async () => {
  await undoAll();
  await save();
  const now = await parts(file);
  assert.equal(now.length, before.length);
  for (const [index, [name, data]] of now.entries()) assert.equal(data.replaceAll("><", ">\n<"), before[index][1].replaceAll("><", ">\n<"), name);
};
const out = async () => { await t.press("Escape", "Escape"); await page.waitForTimeout(100); };
const menu = async (label, item) => {
  await page.click(`.bar [aria-label^="${label}"]`);
  await page.click(`.ui-pop:popover-open ${item}`);
};
const shoot = async (name, label) => {
  if (!shots) return;
  for (const dark of [false, true]) for (const width of [1440, 820]) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    const opened = label && await page.click(`.bar [aria-label^="${label}"]`, { timeout: 1000 }).then(() => true, () => false);
    await page.waitForTimeout(label ? 200 : 0);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
    if (opened) await t.press("Escape");
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
};
/** From the start, whatever the test before left. */
const fresh = async () => { await out(); await undoAll(); await out(); await tableIs(2, FIRST); };
const matches = (text, expected) => { if (!expected.test(text)) throw new Error(`${expected} is not in\n${/<a:tbl>.*?<\/a:tbl>/s.exec(text)?.[0].replaceAll("<a:tr", "\n<a:tr").replace(/<a:tcPr.*?<\/a:tcPr>/g, "")}`); };
const FIRST = "Zona|Hoy|Mañana\nPuerto|12|\nCentro|7|9";

export const failed = await run("tables", {
  async "a click writes in the cell, and only its text changes"() {
    await t.press("Control+o");
    await t.answer(file);
    await until(async () => (await t.tabs()).includes("*tablas"), "not open");
    await until(async () => (await table(2)) === FIRST, "not drawn");
    before = await parts(file);
    await click(385, 120);
    await until(async () => (await where())?.startsWith("1,0"), "not writing");
    await t.press("End");
    await t.type(" nuevo");
    await tableIs(2, FIRST.replace("Puerto", "Puerto nuevo"));
    await shoot("tabla-escribiendo");
    const old = Buffer.from(before.find(([name]) => name === PART)[1], "latin1").toString("utf8");
    assert.equal(await xml(), old.replace("<a:t>Puerto</a:t>", "<a:t>Puerto nuevo</a:t>"));
    await out();
    await same();
  },
  async "Tab goes through the cells, back too, and after the last one there is a new row"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    // As fast as the keys can come.
    await t.press("Tab", "Tab");
    await t.type("15");
    await t.press("Tab");
    await t.type("Sur");
    await t.press("Shift+Tab");
    await whereIs('1,2 "15"');
    await tableIs(2, "Zona|Hoy|Mañana\nPuerto|12|15\nSur|7|9");
    await t.press("Tab", "Tab", "Tab");
    await whereIs('2,2 "9"');
    await t.press("Tab");
    await t.type("Total");
    await t.press("Tab");
    await t.type("34");
    await tableIs(2, "Zona|Hoy|Mañana\nPuerto|12|15\nSur|7|9\nTotal|34|");
    const now = await xml();
    matches(now, /<a:tr h="381000"><a:tc><a:txBody><a:bodyPr\/><a:lstStyle\/><a:p><a:r><a:rPr lang="es-ES" sz="1600" dirty="0"(\/>|><\/a:rPr>)<a:t>Total<\/a:t>/);
    await keep("tab");
    await out();
    await same();
  },
  async "arrows leave the cell at its edges"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    await t.press("Home");
    await t.press("ArrowLeft");
    await whereIs("0,2 6");
    await t.press("ArrowRight");
    await whereIs("1,0 0");
    await t.press("ArrowDown");
    await whereIs("2,0 0");
    await t.press("ArrowDown");
    await whereIs("2,0 0");
    await t.press("Shift+Enter");
    await t.press("ArrowUp");
    await whereIs("2,0 0");
    await t.press("ArrowUp");
    await t.press("ArrowUp");
    await whereIs("0,0 0");
    await t.press("ArrowUp");
    await whereIs("0,0 0");
    // Over the cells that are one.
    await click(385, 380);
    await whereIs("1,0 9");
    await t.press("Tab", "Tab", "Tab");
    await whereIs('2,1 "H"');
    await t.press("ArrowLeft", "ArrowLeft");
    await whereIs("1,2 1");
    await out();
    await same();
  },
  async "rows and columns come and go from the bar, and the caret stays"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    await page.click('[data-command="table.rowBelow"]');
    await whereIs("2,0 0");
    await t.type("Norte");
    await tableIs(2, "Zona|Hoy|Mañana\nPuerto|12|\nNorte||\nCentro|7|9");
    await page.click('[data-command="table.columnRight"]');
    await whereIs("2,1 0");
    await tableIs(2, "Zona||Hoy|Mañana\nPuerto||12|\nNorte|||\nCentro||7|9");
    await menu("Eliminar", '[data-command="table.deleteRow"]');
    await whereIs("2,1 0");
    await tableIs(2, "Zona||Hoy|Mañana\nPuerto||12|\nCentro||7|9");
    // One step for each.
    await t.press("Control+z");
    await tableIs(2, "Zona||Hoy|Mañana\nPuerto||12|\nNorte|||\nCentro||7|9");
    await t.press("Control+z", "Control+z", "Control+z");
    await tableIs(2, FIRST);
    await out();
    await click(385, 380);
    await whereIs("1,0 9");
    await page.click('[data-command="table.rowAbove"]');
    await page.click('[data-command="table.columnRight"]');
    await tableIs(3, "Dos columnas|C\n|||\nDos filas||E|F\nH|I");
    await keep("merged");
    await t.press("Escape");
    await menu("Eliminar", '[data-command="table.delete"]');
    await until(async () => !(await table(3)), "still there");
    await same();
  },
  async "the bar follows the cell every time"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    for (let times = 0; times < 12; times++) {
      await page.click('[data-command="table.columnRight"]');
      await whereIs("1,1 0");
      await t.type("a");
      await menu("Eliminar", '[data-command="table.deleteColumn"]');
      await whereIs("1,1 2");
      await t.press("Shift+Tab", "ArrowRight");
      await whereIs("1,0 6");
    }
  },
  async "the edges of a column and of a row are dragged"() {
    await fresh();
    await click(1100, 650);
    await click(385, 120);
    await whereIs("1,0 6");
    await drag([400, 85], [500, 85]);
    let now = await xml();
    let widths = [...now.matchAll(/<a:gridCol w="(\d+)"/g)].slice(0, 3).map(([, w]) => Number(w));
    assert.ok(Math.abs(widths[0] - 3810000) < 20000 && widths[0] + widths[1] === 5715000 && widths[2] === 2857500, String(widths));
    await drag([1000, 85], [1050, 85]);
    now = await xml();
    widths = [...now.matchAll(/<a:gridCol w="(\d+)"/g)].slice(0, 3).map(([, w]) => Number(w));
    assert.ok(Math.abs(widths[2] - 3333750) < 20000, String(widths));
    matches(now, new RegExp(`cx="${widths[0] + widths[1] + widths[2]}" cy="1143000"`));
    await drag([300, 140], [300, 180]);
    now = await xml();
    const [tall] = [...now.matchAll(/<a:tr h="(\d+)"/g)].slice(1, 2).map(([, h]) => Number(h));
    assert.ok(Math.abs(tall - 762000) < 20000, String(tall));
    // Not lower than its text.
    await drag([300, 180], [300, 105]);
    now = await xml();
    const seen = await page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll('.s[data-id="2"] tr')[1].offsetHeight * 9525);
    const [low] = [...now.matchAll(/<a:tr h="(\d+)"/g)].slice(1, 2).map(([, h]) => Number(h));
    assert.ok(Math.abs(low - seen) < 10000, `${low} ${seen}`);
    await keep("edges");
    await out();
    await same();
  },
  async "a text that gets taller takes its row with it"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    await t.press("Enter");
    await t.type("y su barrio");
    await page.waitForTimeout(100);
    const now = await xml();
    const rows = [...now.matchAll(/<a:tr h="(\d+)"/g)].slice(0, 3).map(([, h]) => Number(h));
    assert.ok(rows[0] === 381000 && rows[1] > 550000 && rows[2] === 381000, String(rows));
    matches(now, new RegExp(`cx="8572500" cy="${rows[0] + rows[1] + rows[2]}"`));
    for (let times = 0; times < 12; times++) await t.press("Backspace");
    matches(await xml(), /cx="8572500" cy="1143000"/);
    await out();
    await same();
  },
  async "the letters of a cell have a format, and those of the whole table"() {
    await fresh();
    await click(385, 120);
    await whereIs("1,0 6");
    await t.press("Control+a", "Control+b");
    await until(async () => /b="1"[^>]*>(<\/a:rPr>)?<a:t>Puerto/.test(await xml()), "not bold");
    assert.equal((await xml()).match(/b="1"/g).length, 2, "only this cell");
    await t.press("Control+Shift+>");
    await until(async () => /sz="1800"[^>]*>(<\/a:rPr>)?<a:t>Puerto/.test(await xml()), "not larger");
    await out();
    await click(1100, 650);
    // Taken with the frame, and not to write.
    await drag([385, 120], [385, 160]);
    assert.equal(await where(), null);
    await shoot("tabla-elegida");
    await t.press("Control+e");
    await until(async () => ((await xml()).match(/<a:pPr algn="ctr"\/>/g) ?? []).length === 9, "not all of it");
    await keep("format");
    await same();
  },
  async "a new table is made and written at once"() {
    await fresh();
    await out();
    await shoot("tabla-nueva-menu", "Tabla");
    await t.press("Control+k");
    await t.type("insertar tabla");
    await t.press("Enter");
    await whereIs("0,0 0");
    await t.type("Mes");
    await t.press("Tab");
    await t.type("Ventas");
    await whereIs("0,1 6");
    const id = await page.evaluate(() => document.querySelector(".live .slide").shadowRoot.activeElement.closest(".s").dataset.id);
    await tableIs(id, "Mes|Ventas|\n||\n||");
    await shoot("tabla-nueva");
    await keep("new");
    await out();
    await page.click('.bar [aria-label="Tabla"]');
    const grid = await page.locator(".table-size-grid").boundingBox();
    await page.mouse.click(grid.x + 18 * 4.5, grid.y + 18 * 1.5);
    await whereIs("0,0 0");
    await until(() => page.evaluate(() => document.querySelector(".live .slide").shadowRoot.activeElement.closest("table").querySelectorAll("td").length === 10), "another size");
    await out();
    await same();
  },
  async "in an empty place of the slide the table takes it"() {
    const other = p.file("hueco.pptx");
    const spot = '<p:sp><p:nvSpPr><p:cNvPr id="9" name="Contenido 9"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1905000" y="1905000"/><a:ext cx="5715000" cy="2857500"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-ES"/></a:p></p:txBody></p:sp>';
    await doctor(path.join(decks, "02-shapes.pptx"), { [PART]: (xml) => xml.replace(/(<\/p:grpSpPr>).*(<\/p:spTree>)/s, `$1${spot}$2`) }, other);
    await t.press("Control+o");
    await t.answer(other);
    await until(async () => (await t.tabs()).includes("*hueco"), "not open");
    await page.waitForTimeout(400);
    await t.press("Control+k");
    await t.type("insertar tabla");
    await t.press("Enter");
    await whereIs("0,0 0");
    await t.type("Uno");
    await save();
    const now = Buffer.from((await parts(other)).find(([name]) => name === PART)[1], "latin1").toString("utf8");
    matches(now, /<p:ph idx="1"\/>.*<a:off x="1905000" y="1905000"\/><a:ext cx="5715000".*<a:t>Uno<\/a:t>/s);
    assert.ok(!now.includes("<p:sp>"), "the empty place is still there");
    if (kept) await copyFile(other, path.join(kept, "place.pptx"));
  },
  async "a deck of the script has tables too"() {
    await t.press("Control+n");
    await page.waitForTimeout(400);
    await t.type("Ventas");
    await page.waitForTimeout(1200);
    await t.press("Control+k");
    await t.type("insertar tabla");
    await t.press("Enter");
    await whereIs("0,0 0");
    await t.type("Mes");
    await t.press("Tab");
    await t.type("Total");
    await whereIs("0,1 5");
    await t.press("Escape", "Control+s");
    const written = p.file("escrita.pptx");
    await t.answer(written);
    await t.clean();
    const now = Buffer.from((await parts(written)).find(([name]) => name === PART)[1], "latin1").toString("utf8");
    matches(now, /<a:t>Mes<\/a:t>.*<a:t>Total<\/a:t>/s);
    assert.match(now, /<a:t>Ventas<\/a:t>/);
    if (kept) await copyFile(written, path.join(kept, "script.pptx"));
  },
  async "larger and smaller, the hand still finds the cells and the edges"() {
    await page.click('[role="tab"]:has-text("tablas")');
    const scale = () => page.evaluate(() => document.querySelector(".live .slide").getBoundingClientRect().width / 1280);
    for (const [wanted, key] of [[2, "Control++"], [0.5, "Control+-"]]) {
      await page.keyboard.press("Control+0");
      await fresh();
      for (let times = 0; times < 12 && (wanted > 1 ? (await scale()) < 1.99 : (await scale()) > 0.501); times++) { await page.keyboard.press(key); await page.waitForTimeout(60); }
      assert.ok(Math.abs((await scale()) - wanted) < 0.02, `${await scale()} is not ${wanted}`);
      await page.evaluate(() => { const view = document.querySelector(".show-view"); view.scrollTo(0, 0); });
      await page.waitForTimeout(80);
      await click(385, 120);
      await whereIs("1,0 6");
      await t.press("Tab");
      await whereIs(`1,1 "12"`);
      await t.press("Shift+Tab", "End");
      await t.type(" norte");
      await tableIs(2, FIRST.replace("Puerto", "Puerto norte"));
      await drag([400, 85], [460, 85]);
      const widths = [...(await xml()).matchAll(/<a:gridCol w="(\d+)"/g)].slice(0, 2).map(([, w]) => Number(w) / 9525);
      // A pixel of the window is half of one of the slide, or two.
      assert.ok(Math.abs(widths[0] - 360) <= 1.5 / wanted + 1 && Math.abs(widths[0] + widths[1] - 600) < 0.01, `${widths} at ${wanted}`);
      if (shots) await page.screenshot({ path: path.join(shots, `tabla-${wanted * 100}.png`) });
      await out();
      await same();
    }
    await page.keyboard.press("Control+0");
  },
  async "what cannot be written says so once"() {
    await page.click('[role="tab"]:has-text("tablas")');
    await fresh();
    await click(200, 600, { clickCount: 2 });
    await until(() => page.evaluate(() => document.querySelectorAll(".notice").length === 1), "no notice");
    assert.match(await page.evaluate(() => document.querySelector(".notice").innerText), /SmartArt todavía no se puede cambiar/);
    await click(200, 600, { clickCount: 2 });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".notice").length), 1);
  },
}, t);
await p.clean();
process.exit(failed);
