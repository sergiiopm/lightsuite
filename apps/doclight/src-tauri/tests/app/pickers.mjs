/**
 * The boxes that open to write in them, with keys, in the real app:
 *
 *   node src-tauri/tests/app/pickers.mjs   from apps/doclight, with the builds of shell.mjs. It needs Garamond, which Office installs.
 */
import assert from "node:assert/strict";
import { check, open } from "./document.mjs";

const t = await open();
const { page } = t;
const font = page.locator(".pick-font").first();
const active = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.className || "");
const isClosed = async () => {
  // What opens again does it with the same key, at once.
  await page.waitForTimeout(200);
  assert.equal(await page.locator(":is(.font-menu, .go-to-page, .fx-link):popover-open").count(), 0, "it is still open");
};
const fontOf = async (words, file, isNew) => {
  const run = (await t.save(file, isNew)).paragraphs.flatMap(({ runs }) => runs).find((xml) => xml.includes(words));
  return /<w:rFonts [^>]*w:ascii="([^"]+)"/.exec(run)?.[1] ?? null;
};
const file = t.at.file("fonts.docx");

await check("pickers", {
  async "font: in the bar of the window as it opens, in both languages"() {
    assert.equal(await page.evaluate(() => innerWidth), 1180);
    for (const [language, more] of [["en", "More tools"], ["es", "Más herramientas"]]) {
      await page.evaluate((value) => { localStorage.setItem("doclight.language", value); location.reload(); }, language);
      await page.waitForFunction((value) => document.documentElement.lang === value && document.querySelector(".scroll:not(.is-hidden) .dl-sheet"), language);
      assert(await page.locator(".tools .pick-font").isVisible(), language);
      assert.equal(await page.getByRole("button", { name: more }).count(), 0, language);
    }
    await t.text.click();
  },
  async "font: the first time, faster than its list, with the button pressed by a key"() {
    await t.type("uno");
    await t.press("Control+a");
    await font.focus();
    await t.press("Enter");
    assert.equal(await active(), "Buscar fuente");
    await page.keyboard.type("gar");
    await t.press("Enter");
    await isClosed();
    assert.equal(await fontOf("uno", file, true), "Garamond");
  },
  async "font: opened with the mouse, and the text goes on with the keys"() {
    await t.press("Control+End", "Enter");
    await font.click();
    assert.equal(await active(), "Buscar fuente");
    await t.type("geor");
    assert.match(await page.locator(".font-menu [role^=menuitem]").first().textContent(), /^Georgia/);
    await t.press("Enter");
    await isClosed();
    await t.type("dos");
    assert.equal(await fontOf("dos", file), "Georgia");
    assert.equal(await fontOf("uno", file), "Garamond");
  },
  async "font: the arrows go down to the list, and Enter alone changes nothing"() {
    await font.click();
    await t.press("Enter");
    await isClosed();
    await t.type("tres");
    assert.equal(await fontOf("dostres", file), "Georgia");
    await font.click();
    await t.type("garam");
    await t.press("ArrowDown", "Enter");
    await isClosed();
    await t.type("cuatro");
    assert.equal(await fontOf("cuatro", file), "Garamond");
  },
  async "font: inside the tools that do not fit"() {
    await page.setViewportSize({ width: 860, height: 800 });
    await page.getByRole("button", { name: "Más herramientas" }).click();
    await font.click();
    assert.equal(await active(), "Buscar fuente");
    await page.keyboard.type("geor");
    await t.press("Enter");
    await isClosed();
    await t.type("cinco");
    assert.equal(await fontOf("cinco", file), "Georgia");
    await t.press("Escape");
  },
  async "page: what is typed takes the place of the number"() {
    await t.press("Control+End", "Control+Enter", "Control+Enter", "Control+Home");
    const button = page.locator("button", { hasText: /^Página \d+ de 3$/ });
    await button.waitFor();
    await button.click();
    await page.keyboard.type("3");
    await t.press("Enter");
    await isClosed();
    await page.locator("button", { hasText: "Página 3 de 3" }).waitFor();
  },
  async "link: the address"() {
    await t.press("Control+End");
    await t.press("Control+Shift+k");
    await page.locator(".fx-link").waitFor();
    await page.keyboard.type("example.com");
    await t.press("Enter");
    await isClosed();
    const saved = await t.save(file);
    assert.match(saved.xml("word/_rels/document.xml.rels"), /example\.com/);
    assert.deepEqual(t.errors, []);
  },
}, t);
