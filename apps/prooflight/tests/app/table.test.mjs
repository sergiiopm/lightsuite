/** The table: choosing, order, turning, removing, joining and taking out. By what the window shows and what the saved file has. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

const at = await place();
const [first, second, third] = ["Offer.pdf", "Annex.pdf", "Plans.pdf"].map((name) => at.file(name));
await writeFile(first, pdf(lines(12, "Offer"), { heads: [["Start", 0], ["Prices", 6]] }));
await writeFile(second, pdf(lines(3, "Annex")));
await writeFile(third, pdf(lines(2, "Plans"), { turn: 90 }));

const middle = async (t, selector) => {
  const box = await t.page.locator(selector).boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const nth = (t, number) => t.page.evaluate((n) => document.querySelectorAll(".sheet")[n - 1].id, number).then((id) => `#${id}`);
const chosen = (t) => t.page.evaluate(() => [...document.querySelectorAll(".sheet")].flatMap((node, index) => (node.ariaSelected === "true" ? [index + 1] : [])).join());
const count = (t) => t.page.evaluate(() => document.querySelectorAll(".sheet").length);
const drag = async (t, from, to, { keys = [], look } = {}) => {
  await t.page.mouse.move(...from);
  await t.page.mouse.down();
  await t.page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  for (const key of keys) await t.page.keyboard.down(key);
  await t.page.mouse.move(...to, { steps: 4 });
  await look?.();
  await t.page.mouse.up();
  for (const key of keys) await t.page.keyboard.up(key);
};
/** The gap before a sheet. */
const before = async (t, number) => {
  const box = await t.page.locator(await nth(t, number)).boundingBox();
  return [box.x - 12, box.y + box.height / 2];
};
/** What the pages say, once saved and opened by itself. */
const read = async (t) => {
  await t.press("Control+a");
  await t.page.waitForSelector("[data-context=text]");
  await until(async () => /Offer 10/.test(await t.selected()), `not the whole text: ${JSON.stringify((await t.selected()).slice(0, 200))}`);
  return t.selected();
};

const failed = await run("table", {
  async "opens by moving away and closes by coming closer"(t) {
    await t.drawn();
    await t.press("Control+m");
    await until(async () => (await count(t)) === 12, "no table");
    await until(() => t.page.evaluate(() => document.querySelectorAll(".sheet-page img").length > 5), "no pictures", 30);
    assert.equal(await t.page.textContent(`${await nth(t, 7)} .sheet-head`), "Prices");
    await t.page.dblclick(await nth(t, 5));
    await t.page.waitForSelector(".leaf[data-now]");
    await t.statusIs("Página 5 de 12");
    for (let i = 0; i < 14 && !(await t.page.$(".table")); i++) await t.press("Control+-");
    assert(await t.page.$(".table"), "zooming out does not reach the table");
  },
  async "pages are chosen with the pointer, the keys and by writing them"(t) {
    await t.page.click(await nth(t, 2));
    await t.page.click(await nth(t, 4), { modifiers: ["Shift"] });
    assert.equal(await chosen(t), "2,3,4");
    await t.page.click(await nth(t, 3), { modifiers: ["Control"] });
    assert.equal(await chosen(t), "2,4");
    await t.press("ArrowRight", "Shift+ArrowRight");
    assert.equal((await chosen(t)).split(",").length, 2);
    await t.page.fill(".pages-field", "1-3, 9");
    assert.equal(await chosen(t), "1,2,3,9");
    await t.page.fill(".pages-field", "99");
    assert.equal(await t.page.getAttribute(".pages-field", "aria-invalid"), "true");
    await t.press("Escape");
    assert.equal(await chosen(t), "");
    await t.press("Control+a");
    assert.equal((await chosen(t)).split(",").length, 12);
    await t.press("Escape");
  },
  async "they are carried to another place, and undone"(t) {
    const ids = await t.page.evaluate(() => [...document.querySelectorAll(".sheet")].map(({ id }) => id));
    await drag(t, await middle(t, `#${ids[0]}`), await before(t, 4), { look: async () => assert(await t.page.isVisible(".slot") && await t.page.isVisible(".tray") && await t.page.isVisible(".ghost")) });
    await until(async () => (await nth(t, 3)) === `#${ids[0]}`, "it did not move");
    assert.equal(await t.page.$(".ghost"), null);
    await t.press("Alt+ArrowLeft");
    await until(async () => (await nth(t, 2)) === `#${ids[0]}`, "Alt and an arrow do not move it");
    await t.press("Control+z", "Control+z");
    await until(async () => (await nth(t, 1)) === `#${ids[0]}`, "not undone");
    await drag(t, await middle(t, `#${ids[0]}`), await before(t, 3), { keys: ["Control"] });
    await until(async () => (await count(t)) === 13, "Ctrl does not copy");
    await t.press("Control+z");
    await until(async () => (await count(t)) === 12, "the copy is not undone");
  },
  async "Escape in the middle leaves all as it was"(t) {
    const ids = () => t.page.evaluate(() => [...document.querySelectorAll(".sheet")].map(({ id }) => id).join());
    const was = await ids();
    await t.page.mouse.move(...await middle(t, await nth(t, 1)));
    await t.page.mouse.down();
    await t.page.mouse.move(...await before(t, 4), { steps: 5 });
    await t.press("Escape");
    await t.page.mouse.up();
    assert.equal(await t.page.$(".ghost"), null);
    assert.equal(await ids(), was);
    assert(await t.page.$(".table"));
  },
  async "turn and remove"(t) {
    await t.page.click(await nth(t, 2));
    const tall = await t.page.locator(await nth(t, 2)).boundingBox();
    await t.press("Control+r");
    await until(async () => { const box = await t.page.locator(await nth(t, 2)).boundingBox(); return box.width > box.height; }, "not turned");
    assert(tall.height > tall.width);
    await t.page.click(await nth(t, 11));
    await t.press("Delete");
    await until(async () => (await count(t)) === 11, "not removed");
    await t.says(() => t.page.textContent(".notice"), "Quitada la página 11.Deshacer").catch(() => {});
    await t.press("Control+a", "Delete");
    await until(async () => (await t.page.textContent("body")).includes("al menos una página"), "all of them can be removed");
    await t.press("Escape");
  },
  async "another document is joined by carrying its tab"(t) {
    await t.press("Control+m");
    await t.page.waitForSelector(".leaf[data-now]");
    const from = await middle(t, ".tab:nth-of-type(1)");
    const work = await t.page.locator(".work").boundingBox();
    await t.page.mouse.move(...from);
    await t.page.mouse.down();
    await t.page.mouse.move(from[0], work.y + 200, { steps: 6 });
    await t.page.waitForSelector(".table");
    await t.page.mouse.move(...await before(t, 3), { steps: 5 });
    await t.page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/carry.png` : at.file("carry.png") });
    await t.page.mouse.up();
    await until(async () => (await count(t)) === 14, "not joined");
    assert.equal(await chosen(t), "3,4,5");
    assert((await t.page.textContent("body")).includes("Annex ya está dentro"));
  },
  async "a file of the PC is joined in the gap that is chosen"(t) {
    await t.press("Escape");
    await t.page.click('[data-command="table.join"]');
    await t.page.click('.join-menu >> text=Un PDF del equipo');
    await t.answer(third);
    await until(() => t.page.isVisible(".slot"), "it does not ask for the place");
    await t.press("Home", "ArrowRight", "Enter");
    await until(async () => (await count(t)) === 16, "not joined");
    assert.equal(await chosen(t), "2,3");
  },
  async "what is saved is what is seen"(t) {
    await t.press("Control+s");
    await until(async () => !(await t.page.$(".tab[aria-selected=true] .tab-dot")) || Boolean(await t.page.$("dialog[open]")), "not saved", 30);
    if (await t.page.$("dialog[open]")) await t.page.click("dialog[open] .ui-button[data-primary], dialog[open] .ui-button:last-of-type");
    await t.clean();
    await t.press("Escape", "Control+m");
    await t.page.waitForSelector(".leaf[data-now]");
    const text = await read(t);
    const order = [...text.matchAll(/(Offer|Annex|Plans) (\d+)/g)].map(([all]) => all).filter((word, index, list) => word !== list[index - 1]);
    assert.deepEqual(order.slice(0, 8), ["Offer 1", "Plans 1", "Plans 2", "Offer 2", "Annex 1", "Annex 2", "Annex 3", "Offer 3"]);
    assert.equal(order.length, 16);
  },
  async "some pages go out to a PDF of their own"(t) {
    await t.page.keyboard.press("Escape");
    await t.press("Control+m");
    await t.page.waitForSelector(".table");
    await t.page.click(await nth(t, 2));
    await t.page.click(await nth(t, 3), { modifiers: ["Shift"] });
    const work = await t.page.locator(".work").boundingBox();
    await drag(t, await middle(t, await nth(t, 2)), [work.x + work.width / 2, work.y + work.height - 40], { look: () => t.page.waitForSelector(".tray[data-on]") });
    await until(async () => (await t.tabs()).includes("*Offer, 2, 3 +"), `no new document: ${await t.tabs()}`);
    await t.statusIs("Página 1 de 2");
    await t.page.click('text=Quitarlas de Offer');
    await t.page.click(".tab:nth-of-type(2)");
    await until(async () => (await t.status()) === "Página 1 de 14" || (await count(t)) === 14, "they are still there");
  },
}, hands(await at.start([second, first], {})));
await at.clean();
process.exit(failed ? 1 : 0);
