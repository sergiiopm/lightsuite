/** Writing a deck from nothing, saving it by the dialog of Windows and opening it again. */
import assert from "node:assert/strict";
import { hands, place, readDeck, run } from "./harness.mjs";

const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  return t;
};
const file = p.file("mercado.pptx");
const DECK = "script: true\n256 Some(Cover) auto El mercado abre por la tarde\n  None 0 Propuesta de reforma";

export const failed = await run("write", {
  async "Enter twice makes a slide, and the slide follows"(t) {
    await t.type("El mercado abre por la tarde");
    await t.press("Enter");
    await t.type("Propuesta de reforma");
    await t.slideIs("El mercado abre por la tarde|Propuesta de reforma");
    await t.press("Enter", "Enter");
    await t.type("Qué cambia");
    await t.press("Enter");
    await t.type("31 grados a las tres");
    await t.lookIs("figure");
    await t.press("Enter");
    await t.type("9 puestos abren");
    await t.lookIs("columns");
    await t.scriptIs("El mercado abre por la tarde\nPropuesta de reforma\n\n*Qué cambia\n31 grados a las tres\n9 puestos abren");
    assert.equal(await t.status(), "Diapositiva 2 de 2");
  },
  async "undo and redo go back letter groups, slides and all"(t) {
    const before = await t.script();
    for (let times = 0; times < 40 && !(await t.page.isDisabled('[data-command="edit.undo"]')); times++) await t.press("Control+z");
    await t.scriptIs("*");
    for (let times = 0; times < 40 && !(await t.page.isDisabled('[data-command="edit.redo"]')); times++) await t.press("Control+y");
    await t.scriptIs(before);
    await t.slideIs("Qué cambia|31/grados a las tres|9/puestos abren");
  },
  async "a composition is chosen, undone, and left to the text again"(t) {
    await t.page.click('[data-look="text"]');
    await t.lookIs("text");
    assert.equal(await t.page.getAttribute('[data-command="slide.auto"]', "aria-pressed"), "false");
    await t.press("Control+z");
    await t.lookIs("columns");
    await t.press("Control+y");
    await t.lookIs("text");
    await t.command("slide.auto");
    await t.lookIs("columns");
    assert.equal(await t.page.evaluate(() => document.activeElement.classList.contains("ProseMirror")), true, "the keys left the script");
  },
  async "lists, levels, bold and notes"(t) {
    await t.press("Control+m");
    await t.type("Horario");
    await t.press("Enter");
    await t.type("- Mañana");
    await t.press("Enter", "Tab");
    await t.type("De ocho a dos");
    await t.press("Enter", "Shift+Tab");
    await t.type("Tarde ");
    await t.press("Control+b");
    await t.type("nueva");
    await t.press("Control+b", "ArrowDown", "End");
    await t.type("Contad lo de la señora");
    await t.press("Enter");
    await t.type("que comía de pie");
    await t.slideIs("Horario|•Mañana|•De ocho a dos|•Tarde nueva");
    await t.scriptIs("El mercado abre por la tarde\nPropuesta de reforma\n\nQué cambia\n31 grados a las tres\n9 puestos abren\n\n*Horario\n- Mañana\n- De ocho a dos\n- Tarde nueva\n> Contad lo de la señora\nque comía de pie");
  },
  async "saves by the dialog what is on the screen"(t) {
    await t.press("Control+s");
    await t.answer(file);
    await t.clean();
    await t.tabsAre("*mercado");
    assert.equal(readDeck(file), `${DECK}\n257 Some(Columns) auto Qué cambia\n  None 0 31 grados a las tres\n  None 0 9 puestos abren\n258 Some(Text) auto Horario\n  Bullet 0 Mañana\n  Bullet 1 De ocho a dos\n  Bullet 0 Tarde *nueva*\n  > Contad lo de la señora / que comía de pie`);
  },
  async "saves at once what was typed a moment before"(t) {
    await t.press("Control+Enter");
    await t.type("Gracias");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /259 .*Gracias$/);
  },
  async "opens with its script in another run"(t) {
    const before = (await t.script()).replace("*", "");
    await t.stop();
    const next = await start([file]);
    await next.scriptIs(`*${before}`);
    await next.tabsAre("*mercado");
    await next.slideIs("El mercado abre por la tarde|Propuesta de reforma");
    return next;
  },
  async "a slide arranged by hand goes on with its text"(t) {
    await t.press("Alt+ArrowDown", "Alt+ArrowUp");
    await t.page.click(".blk:nth-child(2) .li");
    await t.slideIs("Qué cambia|31/grados a las tres|9/puestos abren");
    const box = await t.page.evaluateHandle(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s[data-id]")[1]);
    const at = await box.asElement().boundingBox();
    await t.page.mouse.move(at.x + 30, at.y + 30);
    await t.page.mouse.down();
    // With Alt nothing pulls it to the others.
    await t.page.keyboard.down("Alt");
    await t.page.mouse.move(at.x + 60, at.y - 10, { steps: 4 });
    await t.page.keyboard.up("Alt");
    await t.page.mouse.up();
    await t.lookIs("byHand");
    const moved = await t.page.evaluate(() => { const { x, y } = document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s[data-id]")[1].getBoundingClientRect(); return { x, y }; });
    assert.ok(Math.abs(moved.x - at.x - 30) < 1.5 && Math.abs(moved.y - at.y + 40) < 1.5, JSON.stringify({ at, moved }));
    await t.page.click(".blk:nth-child(2) .li >> nth=1");
    await t.press("End");
    await t.type(" ya");
    await t.press("Enter");
    await t.type("Y uno más");
    await t.slideIs("Qué cambia|31/grados a las tres|9/puestos abren ya|Y uno más");
    await t.lookIs("byHand");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /257 .*Qué cambia\n  None 0 31 grados a las tres\n  None 0 9 puestos abren ya\n  None 0 Y uno más/);
    await t.stop();
    const next = await start([file]);
    await next.page.click(".blk:nth-child(2) .ti");
    await next.lookIs("byHand");
    return next;
  },
  async "double click on the slide goes to its line"(t) {
    const line = await t.page.evaluateHandle(() => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(".p")].find((p) => p.textContent.includes("Y uno")));
    const at = await line.asElement().boundingBox();
    await t.page.mouse.dblclick(at.x + 20, at.y + at.height / 2);
    await t.type("!");
    await t.slideIs("Qué cambia|31/grados a las tres|9/puestos abren ya|Y uno más!");
  },
  async "text from outside becomes slides"(t) {
    await t.page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "Uno\n- a\n- b\n\nDos\nc\n> nota");
      document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await until2(t, "Dos\nc\n> nota");
    assert.equal(await t.status(), "Diapositiva 3 de 5");
  },
}, await start());
async function until2(t, end) {
  await t.slideIs("Dos|c");
  assert.ok((await t.script()).includes(`*${end}`), await t.script());
}
await p.clean();
process.exit(failed);
