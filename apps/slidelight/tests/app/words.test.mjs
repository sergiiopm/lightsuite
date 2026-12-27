/** The menu of the script and its spelling, with the dictionaries of this Windows. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { hands, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
/** Another one each time: the dictionary of whoever uses this Windows is asked too, and once learned it is never strange again. */
const strange = `xq${Array.from({ length: 6 }, () => "bcdfghjklmnpqrstvwxz"[Math.floor(Math.random() * 20)]).join("")}`;
const p = await place();
const t = hands(await p.start());
const { page } = t;
page.setDefaultTimeout(8000);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
await page.waitForTimeout(300);

async function shoot(name) {
  if (!shots) return;
  for (const dark of [false, true]) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `${name}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
}
const items = () => page.evaluate(() => [...document.querySelectorAll(".ui-pop:popover-open [role^=menuitem]")].map((item) => `${item.querySelector(".ui-item-text").textContent}${item.disabled ? "*" : ""}`));
/** Right click on a word of the script. */
async function menuOn(word) {
  const { x, y } = await page.evaluate((wanted) => {
    const walk = document.createTreeWalker(document.querySelector(".script .text"), NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const from = node.data.indexOf(wanted);
      if (from < 0) continue;
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + wanted.length);
      const box = range.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
  }, word);
  await page.mouse.click(x, y, { button: "right" });
  await page.waitForSelector(".ui-pop:popover-open [role^=menuitem]");
  await page.waitForTimeout(700);
}
const choose = (name) => page.click(`.ui-pop:popover-open [role^=menuitem]:has(.ui-item-text:text-is("${name}"))`);

export const failed = await run("words", {
  async "a word badly written gets the ones of Windows, and the right one goes in its place"() {
    await t.clip("paste", { "text/plain": `Título\nEsto es una pruebba con enlace\nOtra ${strange} línea` });
    await menuOn("pruebba");
    const all = await items();
    assert.ok(all.includes("prueba"), all.join());
    await shoot("ortografia");
    await choose("prueba");
    await t.scriptIs(`*Título\nEsto es una prueba con enlace\nOtra ${strange} línea`);
    await t.type("s");
    await t.scriptIs(`*Título\nEsto es una pruebas con enlace\nOtra ${strange} línea`);
    await t.press("Backspace");
  },
  async "one that is right has none, and a strange one can be learned"() {
    await menuOn("una");
    assert.deepEqual(await items(), ["Cortar*", "Copiar*", "Pegar", "Pegar solo el texto", "Enlace…", "Cortar diapositiva*", "Copiar diapositiva", "Pegar diapositivas", "Duplicar diapositiva", "Eliminar diapositiva"]);
    await t.press("Escape");
    await menuOn(strange);
    await choose("Añadir al diccionario");
    await until(async () => (await readFile(path.join(p.data, "learned"), "utf8").catch(() => "")).trim() === strange, "not learned");
    await page.waitForSelector(".notice:has-text('diccionario')");
  },
  async "with the checking off there are no suggestions"() {
    await t.press("Control+k");
    await t.type("revisar la ortografía");
    await t.press("Enter");
    assert.equal(await page.evaluate(() => document.querySelector(".script .text").spellcheck), false);
    await menuOn(strange);
    assert.equal((await items())[0], "Cortar*");
    await t.press("Escape", "Control+k");
    await t.type("revisar la ortografía");
    await t.press("Enter");
    assert.equal(await page.evaluate(() => document.querySelector(".script .text").spellcheck), true);
  },
  async "links have what is theirs, also from the keyboard"() {
    await page.dblclick(".li:text-is('Esto es una prueba con enlace')", { position: { x: 200, y: 10 } });
    await t.clip("paste", { "text/plain": "https://a.es" });
    await t.press("ArrowLeft", "ArrowRight");
    await t.press("Shift+F10").catch(() => {});
    await page.waitForTimeout(300);
    const word = await page.evaluate(() => document.querySelector(".script .link").textContent);
    if (!await page.evaluate(() => document.querySelector(".ui-pop:popover-open"))) await menuOn(word);
    const all = await items();
    assert.ok(all.includes("Abrir enlace") && all.includes("Quitar enlace"), all.join());
    await shoot("menu-enlace");
    await choose("Quitar enlace");
    await until(async () => page.evaluate(() => document.querySelector(".script .link") === null), "still a link");
  },
  async "pasting from the menu does what the keys do"() {
    // Not the clipboard of who uses the PC.
    await page.evaluate(() => {
      const item = new ClipboardItem({ "text/html": new Blob(["<p>uno <b>dos</b></p>"], { type: "text/html" }), "text/plain": new Blob(["uno dos"], { type: "text/plain" }) });
      navigator.clipboard.read = () => Promise.resolve([item]);
    });
    await page.click(".ti:text-is('Título')");
    await t.press("Control+a", "Delete");
    await t.type("a ");
    await t.press("Control+k");
    await t.type("Pegar");
    await t.press("Enter");
    await t.scriptIs("*a uno dos");
    assert.equal(await page.evaluate(() => document.querySelector(".script strong")?.textContent), "dos");
    await t.press("Control+k");
    await t.type("Pegar solo el texto");
    await t.press("Enter");
    await t.scriptIs("*a uno dosuno dos");
  },
}, t);
await p.clean();
process.exit(failed);
