/**
 * What opens over or under the page while one writes: the cards of changes and comments, and the notices.
 * They never cover the block that is being edited, and a click on them does not take the keys from the text:
 *
 *   node src-tauri/tests/app/cards.mjs   from apps/doclight, with the builds of shell.mjs
 */
import assert from "node:assert/strict";
import { check, open } from "./document.mjs";

const t = await open();
const { page } = t;
const CARD = ".fx-note[data-active]";
const cell = (text) => t.text.locator("td, th").filter({ hasText: new RegExp(`^${text}$`) }).first();
const focused = () => page.evaluate(() => Boolean(document.activeElement?.closest(".dl-stage > .ProseMirror")));
/** Words of the block of the cursor, or of its whole table, that are behind something that is not the page. */
const covered = () => page.evaluate(() => {
  const at = getSelection().focusNode;
  const element = at.nodeType === 1 ? at : at.parentElement;
  const block = element.closest("table") ?? element.closest("p, h1, h2, h3");
  const frame = document.querySelector(".scroll:not(.is-hidden)").getBoundingClientRect();
  const found = [];
  const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    for (const { left, right, top, bottom } of range.getClientRects()) {
      for (let x = left + 1; x < right; x += 12) {
        const y = (top + bottom) / 2;
        if (y < frame.top || y > frame.bottom || x < frame.left || x > frame.right) continue;
        const over = document.elementFromPoint(x, y);
        if (!over?.closest(".dl-stage") || over.closest(".fx-note")) found.push(`${texts.currentNode.data} under ${over?.className}`);
      }
    }
  }
  return [...new Set(found)];
});
async function size(width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(300);
}
/** The card that is open, with the time that it waits for a double click. */
async function card() {
  await page.locator(CARD).waitFor();
  await page.waitForTimeout(450);
}
const SIZES = [[820, 600], [820, 420], [1000, 700], [1180, 860], [1440, 900]];

await check("cards", {
  async "writes a table with a change of format"() {
    await t.type("Presupuesto de la obra");
    await t.press("Enter");
    await t.command("Insertar tabla");
    for (const text of ["Fase", "Días", "Importe", "Muros", "30", "2.500,00", "Suma", "45"]) {
      await t.type(text);
      await t.press("Tab");
    }
    await t.type("7.000,00");
    await t.press("Control+Shift+e");
    await t.click("Muros", 2);
    await t.press("Control+b");
    await t.press("ArrowRight");
  },
  async "the card covers no cell at any size"() {
    for (const [width, height] of SIZES) {
      await size(width, height);
      await t.click("Días");
      await t.click("Muros");
      await card();
      assert.deepEqual(await covered(), [], `${width} x ${height}`);
    }
  },
  async "what is typed after a click where the card used to be goes to that cell"() {
    for (const [width, height] of SIZES) {
      await size(width, height);
      await t.click("Días");
      await t.click("Muros");
      await card();
      const box = await cell("7.000,00").boundingBox();
      await page.mouse.click(box.x + 20, box.y + box.height / 2);
      await t.press("End", "Tab");
      await t.type("TRAS TAB");
      const words = await t.text.locator("td, th").allTextContents();
      assert.deepEqual(words.slice(0, 10), ["Fase", "Días", "Importe", "Muros", "30", "2.500,00", "Suma", "45", "7.000,00", "TRAS TAB"], `${width} x ${height}`);
      for (let i = 0; i < 6 && (await t.text.locator("td, th").count()) > 9; i++) await t.press("Control+z");
    }
  },
  async "a click on the card leaves the keys in the text"() {
    for (const [width, height] of SIZES) {
      await size(width, height);
      await t.click("Días");
      await t.click("Muros");
      await card();
      const box = await page.locator(`${CARD} p`).first().boundingBox();
      await page.mouse.click(box.x + 6, box.y + 6);
      assert(await focused(), `${width} x ${height}`);
      await t.type("x");
      assert((await t.text.textContent()).includes("x"));
      await t.press("Control+z");
    }
  },
  async "the card of a comment covers nothing of a long paragraph, also at the end of the window"() {
    await t.click("Presupuesto");
    await t.press("Control+Shift+e", "Control+End");
    for (let i = 0; i < 12; i++) await t.press("Enter");
    await t.type(`Comienza ${"la obra dura lo que diga el proyecto y ni un día más, ".repeat(9)}acaba`);
    await t.click("acaba", 2);
    await t.press("Control+Alt+m");
    await page.locator(".fx-note textarea").waitFor();
    await t.type("Esto es largo. ".repeat(12));
    await t.press("Control+Enter");
    for (const [width, height] of SIZES) {
      await size(width, height);
      await t.click("Días");
      await t.click("acaba");
      await card();
      assert.deepEqual(await covered(), [], `${width} x ${height}`);
      const line = await page.evaluate(() => {
        const range = getSelection().getRangeAt(0).getBoundingClientRect();
        const frame = document.querySelector(".scroll:not(.is-hidden)").getBoundingClientRect();
        return range.top >= frame.top && range.bottom <= frame.bottom;
      });
      assert(line, `the line of the cursor is out of sight, ${width} x ${height}`);
    }
  },
  async "a double click selects the word, though the card opens"() {
    await size(820, 600);
    await t.click("Días");
    await t.click("acaba", 2);
    await card();
    assert.equal((await page.evaluate(() => getSelection().toString())).trim(), "acaba");
  },
  async "nothing failed in the page"() {
    assert.deepEqual(t.errors, []);
  },
}, t);
