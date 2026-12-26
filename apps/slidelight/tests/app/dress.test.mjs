/** The format of letters and paragraphs, on the slide of a deck of others and in the script. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, doctor, hands, letters, parts, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const PART = "ppt/slides/slide1.xml";
const file = p.file("ajena.pptx");
const LINK = '<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=nextslide"/>';
const box = (id, y, h, paras, fill = "", body = '<a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr>') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Caja ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="952500" y="${y * 9525}"/><a:ext cx="7620000" cy="${Math.round(h * 9525)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}</p:spPr><p:txBody>${body}<a:lstStyle/>${paras}</p:txBody></p:sp>`;
await doctor(path.join(decks, "02-shapes.pptx"), {
  [PART]: (xml) => xml.replace(/(<\/p:grpSpPr>).*(<\/p:spTree>)/s, `$1${[
    // As tall as its text, so that writing and taking it back leaves it as it was.
    box(2, 60, 640021 / 9525, `<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="es-ES" dirty="0"/><a:t>Uno </a:t></a:r><a:r><a:rPr lang="en-GB" b="1" dirty="0"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:rPr><a:t>dos tres</a:t></a:r><a:r><a:rPr lang="es-ES" dirty="0">${LINK}</a:rPr><a:t> enlace</a:t></a:r><a:r><a:rPr lang="es-ES" dirty="0"/><a:t> fin </a:t></a:r><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="es-ES"/><a:t>‹Nº›</a:t></a:fld><a:endParaRPr lang="es-ES" dirty="0"/></a:p><a:p><a:r><a:rPr lang="es-ES" dirty="0"/><a:t>Segunda línea</a:t></a:r></a:p>`),
    box(3, 220, 40, `<a:p><a:r><a:rPr lang="es-ES" sz="2400"/><a:t>Otra caja</a:t></a:r></a:p>`),
    box(4, 340, 60, `<a:p><a:endParaRPr lang="es-ES"/></a:p>`, '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', "<a:bodyPr anchor=\"ctr\"/>"),
  ].join("")}$2`),
}, file);

const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
let before;
const point = (x, y) => page.evaluate(([x, y]) => { const box = document.querySelector(".live .slide").getBoundingClientRect(); return [box.x + (x * box.width) / 1280, box.y + (y * box.width) / 1280]; }, [x, y]);
const click = async (x, y, options) => page.mouse.click(...(await point(x, y)), options);
const save = async () => {
  await page.waitForTimeout(80);
  await t.press("Control+s");
  await t.clean().catch(async (error) => { throw new Error(`${error.message}: ${await page.evaluate(() => [...document.querySelectorAll(".notice, .ui-dialog")].map((item) => item.innerText).join("|"))}`); });
};
const xml = async () => Buffer.from((await parts(file)).find(([name]) => name === PART)[1], "latin1").toString("utf8");
const same = async () => {
  await save();
  const now = await parts(file);
  const other = now.filter(([name, data], index) => before[index][0] !== name || before[index][1] !== data);
  for (const [name, data] of other) assert.equal(data.replaceAll("><", ">\n<"), before.find((part) => part[0] === name)?.[1].replaceAll("><", ">\n<"));
  assert.equal(now.length, before.length);
};
const undoAll = async () => { for (let times = 0; times < 60 && !(await page.isDisabled('[data-command="edit.undo"]')); times++) { await t.press("Control+z"); await page.waitForTimeout(60); } };
/** Goes into a text of the slide and selects some letters, by their paragraph. */
async function select(id, para, from, to) {
  await page.evaluate(([key, index, from, to]) => {
    const line = document.querySelector(".live .slide").shadowRoot.querySelectorAll(`.s[data-id="${key}"] .p`)[index];
    const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, (node) => (node.parentElement.closest(".b") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    const place = (at) => {
      walk.currentNode = line;
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const long = node.data.replaceAll("\u200b", "").length;
        if (at <= long) return [node, at];
        at -= long;
      }
      throw new Error("no such letter");
    };
    getSelection().setBaseAndExtent(...place(from), ...place(to));
  }, [id, para, from, to]);
  await page.waitForTimeout(60);
}
const bar = () => page.evaluate(() => ({
  font: document.querySelector(".pick-font")?.innerText ?? null, size: document.querySelector(".size input")?.value ?? null,
  on: [...document.querySelectorAll('.bar [aria-pressed="true"][data-command]')].map((node) => node.dataset.command).join(" "),
}));
const barIs = (expected) => until(async () => JSON.stringify(await bar()) === JSON.stringify(expected), "bar").catch(async () => assert.deepEqual(await bar(), expected));
const writing = () => page.evaluate(() => document.querySelector(".live .slide").shadowRoot.activeElement?.isContentEditable ?? false);
const RED = '><a:solidFill><a:schemeClr val="accent2"/></a:solidFill>';
const JUMP = ` enlace{${LINK}} fin `;
const lettersAre = async (expected) => { await save(); assert.equal(await letters(file, PART), expected); };
/** Nothing while the file is being changed for the new one. */
const shape = async (id) => { await save(); return new RegExp(`<p:cNvPr id="${id}".*?</p:sp>`, "s").exec(await xml().catch(() => ""))?.[0] ?? ""; };
const REST = "\nSegunda línea\nOtra caja{sz=\"2400\"}";
const selected = () => page.evaluate(() => getSelection().toString());
const paragraphs = async () => [...(await xml()).matchAll(/<a:p>(<a:pPr.*?(?:\/>(?=<a:[re])|<\/a:pPr>))?/g)].map(([, props]) => props ?? "");
/** Picks something in a menu of the bar. */
const menu = async (label, item) => {
  await page.click(`.bar [aria-label^="${label}"]`);
  await page.click(`.ui-pop:popover-open ${item}`);
};
/** `label`: with that menu of the bar open. */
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
const into = async (id, para, from, to) => {
  if (!(await writing())) {
    const y = { 2: 80, 3: 240, 4: 370 }[id];
    await click(400, y);
    await page.waitForTimeout(80);
    await click(400, y);
    await until(writing, "not writing");
  }
  await select(id, para, from, to);
};
const out = async () => { await t.press("Escape", "Escape", "Escape"); await page.waitForTimeout(100); };

export const failed = await run("dress", {
  async "the bar says how the letters are, and nothing when they are mixed"() {
    await t.press("Control+o");
    await t.answer(file);
    await until(async () => (await t.tabs()).includes("*ajena"), "not open");
    await until(() => page.evaluate(() => document.querySelector(".live .slide")?.shadowRoot.querySelector('.s[data-id="2"]')), "not drawn");
    before = await parts(file);
    await shoot("barra-diapositiva");
    await click(300, 80);
    await barIs({ font: "Calibri", size: "18", on: "view.script" });
    await shoot("barra-forma");
    await into(2, 0, 5, 9);
    await barIs({ font: "Calibri", size: "18", on: "view.script text.bold" });
    await shoot("barra-escribiendo");
    await select(2, 0, 1, 9);
    await barIs({ font: "Calibri", size: "18", on: "view.script" });
  },
  async "some letters change, the rest of the file does not, and the writer goes on"() {
    await into(2, 0, 2, 6);
    await t.press("Control+u");
    await until(async () => (await bar()).on.includes("underline"), "no line");
    assert.equal(await selected(), "o do");
    await t.press("Control+Shift+>", "Control+i");
    const MORE = 'u="sng" sz="2000" i="1"';
    await lettersAre(`Uno {${MORE}}do{b="1" ${MORE}${RED}}s tres{b="1"${RED}}${JUMP}${REST}`);
    assert.match(await xml(), /<a:rPr lang="en-GB" b="1" dirty="0" u="sng" sz="2000" i="1">/);
    // Undoing goes on where it was, one step at a time.
    await t.press("Control+z");
    await until(async () => (await bar()).size === "20" && !(await bar()).on.includes("italic") && (await selected()) === "o do", "not undone");
    assert.equal(await selected(), "o do");
    await undoAll();
    await same();
  },
  async "what is typed goes on with the letters before it, and a look chosen for the next ones is for them"() {
    await into(2, 0, 12, 12);
    await t.type("!");
    await t.press("Control+b", "Control+u");
    await until(async () => (await bar()).on === "view.script text.underline", "not chosen");
    await t.type("más");
    await lettersAre(`Uno dos tres!{b="1"${RED}}más{u="sng"${RED}}${JUMP}${REST}`);
    // Keys that do not wait for anything.
    await t.press("Control+z", "Control+z");
    await undoAll();
    await same();
  },
  async "enter, backspace and a break keep every look, the link and the field"() {
    await into(2, 0, 6, 6);
    await t.press("Enter");
    await t.type("x");
    await lettersAre(`Uno do{b="1"${RED}}\nxs tres{b="1"${RED}}${JUMP}${REST}`);
    await t.press("Backspace", "Backspace");
    await t.press("Shift+Enter", "Backspace");
    await same();
    assert.match(await xml(), /type="slidenum"><a:rPr lang="es-ES"\/><a:t>‹Nº›</);
    await undoAll();
    await same();
  },
  async "color of the theme, font and size from the bar"() {
    await into(2, 1, 0, 7);
    await menu("Color de texto", '[data-color="accent1 75000"]');
    await until(async () => (await selected()) === "Segunda", "lost what was selected");
    await page.click(".pick-font");
    await page.keyboard.type("georg");
    await t.press("Enter");
    await until(async () => (await bar()).font === "Georgia", "no font");
    await page.click(".size input");
    await t.type("31,5");
    await t.press("Enter");
    await until(async () => (await selected()) === "Segunda" && await writing(), "the text does not have the keys");
    await t.type("Primera");
    await save();
    assert.match(await xml(), /<a:r><a:rPr lang="es-ES" dirty="0" sz="3150"><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="75000"\/><\/a:schemeClr><\/a:solidFill><a:latin typeface="Georgia"\/><a:cs typeface="Georgia"\/><\/a:rPr><a:t>Primera<\/a:t><\/a:r><a:r><a:rPr lang="es-ES" dirty="0"\/><a:t> línea</);
    // The box is as tall as its text.
    const [, tall] = /<a:ext cx="7620000" cy="(\d+)"/.exec(await xml());
    assert.ok(Number(tall) > 68 * 9525, `${tall / 9525} px`);
    await undoAll();
    await same();
  },
  async "paragraphs: alignment, lists, levels with Tab and spacing"() {
    await into(2, 1, 0, 0);
    await t.press("Control+r");
    await page.click('.bar [data-command="text.bullets"]');
    await until(async () => (await bar()).on.includes("bullets"), "no list");
    await t.press("Tab");
    await menu("Espaciado", "button:nth-of-type(3)");
    await page.waitForTimeout(200);
    await save();
    const [, second] = await paragraphs();
    assert.match(second, /algn="r"/);
    assert.match(second, /lvl="1"/);
    assert.match(second, /<a:lnSpc><a:spcPct val="150000"\/><\/a:lnSpc>.*<a:buFont typeface="Arial"\/><a:buChar char="•"\/>/);
    await t.press("Shift+Tab", "End", "Tab");
    await t.type("z");
    await save();
    assert.match(await xml(), /Segunda línea\tz/);
    await undoAll();
    await same();
  },
  async "whole shapes, one and several, also those without letters"() {
    await out();
    await click(400, 240);
    await page.keyboard.down("Shift");
    await click(400, 80);
    await click(400, 370);
    await page.keyboard.up("Shift");
    await until(async () => (await bar()).size === "", "size is not mixed");
    await shoot("barra-varias");
    await t.press("Control+b");
    await until(async () => (await bar()).on.includes("bold"), "not bold");
    // Two in a row: the second goes on from the first.
    await t.press("Control+Shift+>", "Control+Shift+>", "Control+Shift+<", "Control+e");
    await save();
    assert.equal(await letters(file, PART), `Uno {b="1" sz="2000"}dos tres{b="1" sz="2000"${RED}} enlace{b="1" sz="2000">${LINK}} fin {b="1" sz="2000"}\nSegunda línea{b="1" sz="2000"}\nOtra caja{sz="2800" b="1"}`);
    assert.match(await xml(), /<a:p><a:pPr algn="ctr"\/><a:endParaRPr lang="es-ES" b="1" sz="2000"\/><\/a:p>/);
    await undoAll();
    await same();
  },
  async "the look is copied to others, and taken away"() {
    await into(2, 0, 5, 7);
    await t.press("Control+Shift+c");
    await out();
    await into(3, 0, 0, 4);
    await t.press("Control+Shift+v");
    await until(async () => (await bar()).on.includes("bold"), "not given");
    assert.equal((await bar()).size, "18");
    await lettersAre(`Uno dos tres{b="1"${RED}}${JUMP}\nSegunda línea\nOtra{b="1"${RED}} caja{sz="2400"}`);
    await t.press("Control+Space");
    await until(async () => !(await bar()).on.includes("bold"), "not clear");
    await lettersAre(`Uno dos tres{b="1"${RED}}${JUMP}\nSegunda línea\nOtra caja{sz="2400"}`);
    await undoAll();
    await same();
  },
  async "fill and line of shapes, one, several and while writing"() {
    await out();
    await click(400, 240);
    await menu("Relleno", '[data-color="accent3"]');
    await until(async () => (await shape(3)).includes('<a:solidFill><a:schemeClr val="accent3"/></a:solidFill></p:spPr>'), "not filled");
    // Something with a thickness is seen.
    await menu("Contorno", '.strokes [aria-label="3 pt"]');
    await until(async () => (await shape(3)).includes('<a:ln w="38100"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:ln></p:spPr>'), "no line");
    await page.click('.bar [aria-label^="Contorno"]');
    const checked = () => page.evaluate(() => [...document.querySelectorAll(".ui-pop:popover-open [aria-checked=true]")].map((node) => node.getAttribute("aria-label")).join());
    await until(async () => (await checked()) === "Texto 1,3 pt,Contorno continuo", "not said").catch(async () => assert.equal(await checked(), "Texto 1,3 pt,Contorno continuo"));
    await t.press("Escape");
    await shoot("menu-contorno", "Contorno");
    await menu("Contorno", '.strokes [aria-label="Contorno de rayas"]');
    await until(async () => (await shape(3)).includes('<a:prstDash val="dash"/></a:ln>'), "no dashes");
    // Its look goes to another one, in one step.
    await t.press("Control+Shift+c");
    await click(400, 370);
    await t.press("Control+Shift+v");
    await until(async () => /accent3.*<a:prstDash val="dash"\/>/s.test(await shape(4)), "not copied");
    await t.press("Control+z");
    await until(async () => !(await shape(4)).includes("accent3"), "not one step");
    await into(3, 0, 0, 4);
    await menu("Relleno", ".ui-item");
    await until(async () => (await shape(3)).includes("</a:prstGeom><a:noFill/><a:ln"), "still filled");
    assert.equal(await selected(), "Otra");
    await until(() => page.evaluate(() => !document.querySelector(".live .slide").shadowRoot.querySelector('.s[data-id="3"] path[fill]:not([fill=none])')), "drawn with the old fill");
    await shoot("barra-texto-de-forma");
    await undoAll();
    await same();
  },
  async "the palette shows what cannot be used now, and why"() {
    await out();
    await t.press("Control+k");
    await t.type("negrita");
    assert.equal(await page.evaluate(() => document.querySelector(".palette-list [aria-disabled]")?.innerText.replace(/\n/g, " ")), "Negrita Elige antes un texto");
    await shoot("buscador");
    await t.press("Escape");
  },
}, t);
await p.clean();
process.exit(failed);
