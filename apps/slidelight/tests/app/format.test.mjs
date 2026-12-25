/** The look of the letters: it goes with them wherever they go. */
import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import { doctor, hands, letters, place, run } from "./harness.mjs";

const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  return t;
};
const file = p.file("obra.pptx");
const PART = "ppt/slides/slide1.xml";
const RED = 'b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
const save = async (t) => {
  await t.press("Control+s");
  await t.clean();
};
/** Puts the caret after some words of the script. */
const after = (t, words, extend = "") => t.page.evaluate(([text, from]) => {
  const place = (what, end) => {
    for (const block of document.querySelectorAll(".script :is(.ti, .li)")) {
      let at = block.textContent.indexOf(what);
      if (at < 0) continue;
      if (end) at += what.length;
      const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (at <= node.data.length) return [node, at];
        at -= node.data.length;
      }
    }
    throw new Error(`no ${what}`);
  };
  document.querySelector(".script-page .text").focus();
  const end = place(text, true);
  const begin = from ? place(from, false) : end;
  document.getSelection().setBaseAndExtent(...begin, ...end);
  document.dispatchEvent(new Event("selectionchange"));
}, [words, extend]);

/** A deck written here, that another program has given some looks. */
const first = await start([]);
await first.type("La plaza");
await first.press("Enter");
await first.type("El mercado de barrio tiene muchos puestos en 40 m2 al aire libre");
await first.press("Enter");
await first.type("Una línea más, sin nada");
await first.press("Control+s");
await first.answer(file);
await first.clean();
await first.stop();
const piece = (text, props = "") => `<a:r><a:rPr lang="es-ES"${props.startsWith("<") ? `>${props}</a:rPr>` : `${props}/>`}<a:t>${text}</a:t></a:r>`;
await doctor(file, {
  [PART]: (xml) => xml.replace(/<a:r><a:rPr[^>]*\/><a:t>El mercado de.*?<\/a:r>/s, [
    piece("El mercado "), `<a:r><a:rPr lang="es-ES" ${RED}</a:rPr><a:t>de barrio</a:t></a:r>`, piece(" tiene "), piece("muchos", ' u="sng"'), piece(" puestos en 40 m"),
    piece("2", ' baseline="30000"'), piece(" al aire libre"),
  ].join("")),
});
const other = p.file("otra.pptx");
await copyFile(file, other);
const MORE = "Una línea más, sin nada";
const LINE = `El mercado de barrio{${RED}} tiene muchos{u="sng"} puestos en 40 m2{baseline="30000"} al aire libre`;

export const failed = await run("format", {
  async "a line that is split keeps the look of every letter"(t) {
    assert.equal(await letters(file, PART), `La plaza\n${LINE}\n${MORE}`);
    await after(t, "tiene ");
    await t.press("Enter");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\nEl mercado de barrio{${RED}} tiene \nmuchos{u="sng"} puestos en 40 m2{baseline="30000"} al aire libre\n${MORE}`);
  },
  async "and joined again, and undone"(t) {
    await t.press("Backspace");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\n${LINE}\n${MORE}`);
    await t.press("Control+z", "Control+z");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\n${LINE}\n${MORE}`);
  },
  async "cut and pasted on another slide, and dragged with its line"(t) {
    await after(t, "de barrio tiene muchos", "de barrio");
    const data = await t.clip("cut");
    await t.press("Control+m");
    await t.type("Dos");
    await t.press("Enter");
    await t.clip("paste", data);
    await t.type("!");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\nEl mercado  puestos en 40 m2{baseline="30000"} al aire libre\n${MORE}`);
    assert.equal(await letters(file, "ppt/slides/slide2.xml"), `Dos\nde barrio{${RED}} tiene muchos!{u="sng"}`);
    await t.press("Control+z", "Control+z", "Control+z", "Control+z");
    while (!(await t.page.isDisabled('[data-command="edit.undo"]'))) await t.press("Control+z");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\n${LINE}\n${MORE}`);
  },
  async "and pasted in another tab"(t) {
    await after(t, "m2 al", "barrio");
    const data = await t.clip("copy");
    await t.press("Control+n");
    await t.tabsAre("obra | *Presentación 1");
    await t.type("Una");
    await t.press("Enter");
    await t.clip("paste", data);
    await t.press("Enter");
    await t.type("debajo");
    const third = p.file("tercera.pptx");
    await t.press("Control+s");
    await t.answer(third);
    await t.clean();
    assert.equal(await letters(third, PART), `Una\nbarrio{${RED}} tiene muchos{u="sng"} puestos en 40 m2{baseline="30000"} al\ndebajo`);
  },
  async "the end of a title goes down with its look, and a line under one of a single look goes on with it"(t) {
    await t.press("Control+w");
    await t.tabsAre("*obra");
    await after(t, "tiene muchos", "muchos");
    const data = await t.clip("copy");
    await after(t, "La plaza");
    await t.clip("paste", data);
    await after(t, "La plaza");
    await t.press("Enter", "End", "Enter");
    await t.type("sigue");
    await save(t);
    assert.equal(await letters(file, PART), `La plaza\nmuchos{u="sng"}\nsigue{u="sng"}\n${LINE}\n${MORE}`);
  },
}, await start([file]));
await p.clean();
process.exit(failed);
