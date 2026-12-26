/** The comments of others: counted, marked on the slide and read. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, DISK, hands, parts, place, run, until } from "./harness.mjs";

const flag = process.argv.indexOf("--shots");
const shots = flag > 0 ? path.resolve(process.argv[flag + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
await copyFile(path.join(decks, "08-structure.pptx"), p.file("antiguos.pptx"));
await copyFile(path.join(decks, "11-modern-comments.pptx"), p.file("modernos.pptx"));
await copyFile(path.join(decks, "01-text.pptx"), p.file("sin.pptx"));
const t = hands(await p.start([p.file("antiguos.pptx")]));
await t.page.setViewportSize({ width: 1440, height: 900 });
await t.page.waitForSelector(".live .slide");
t.page.setDefaultTimeout(8000);
const read = () => t.page.evaluate(() => [...document.querySelectorAll(".remark")].map((one) => [...one.querySelectorAll(".remark-said")].map((said) => `${said.querySelector("b").textContent}: ${said.querySelector("p").textContent}`).join(" / ")));
const open = async (name, tabs) => { await t.press("Control+o"); await t.answer(p.file(`${name}.pptx`)); await until(async () => (await t.tabs()).split(" | ").length === tabs, `not open: ${await t.tabs()} ${await t.page.evaluate(() => document.querySelector("dialog[open]")?.innerText)}`); };
const count = (want) => until(async () => (await t.page.evaluate(() => document.querySelector(".status-comments")?.textContent ?? "")) === want, `not ${want}`);

const failed = await run("comments", {
  async "they are counted, and nothing else changes until they are asked for"() {
    await count("2 comentarios");
    assert.equal(await t.page.locator(".remarks").count(), 0);
  },
  async "a mark on the slide opens them there"() {
    assert.equal(await t.page.locator(".remark-mark").count(), 0);
    await t.page.click(".thumbs button:has(i) >> nth=1");
    await t.page.waitForSelector(".remark-mark");
    assert.equal(await t.page.textContent(".remark-mark"), "2");
    // Where the file says, 16 pixels in, or as near as the edge lets it.
    const at = await t.page.evaluate(() => { const [mark, slide] = [".remark-mark", ".live"].map((one) => document.querySelector(one).getBoundingClientRect()); return [mark.x - slide.x, mark.y - slide.y].map(Math.round); });
    assert.ok(at.every((one) => one >= 0 && one < 24), at.join());
    await t.page.click(".remark-mark");
    await t.page.waitForSelector(".remark[data-active]");
    assert.deepEqual((await read())[0], "Reviewer: Check slide 2 / Author: Done");
    assert.equal((await read()).length, 2);
  },
  async "one of another slide goes to it"() {
    await t.page.click(".remark >> nth=1");
    await until(async () => (await t.status()) === "Diapositiva 5 de 6", "not there");
    assert.equal(await t.page.textContent(".remarks [aria-current] h2"), "Diapositiva 5");
    await t.page.waitForSelector(".remark-mark[data-active]");
  },
  async "with the keys too, and F6 goes there"() {
    await t.page.focus(".remark >> nth=0");
    await t.press("Enter");
    await until(async () => (await t.status()).startsWith("Diapositiva 2 "), "Enter does not go");
    await t.press("Escape");
    for (let i = 0; i < 6 && !(await t.page.evaluate(() => !!document.activeElement.closest(".remarks"))); i++) await t.press("F6");
    assert.ok(await t.page.evaluate(() => !!document.activeElement.closest(".remarks")));
  },
  async "how it looks"() {
    if (!shots) return;
    for (const dark of [false, true]) {
      if (dark) await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
      for (const width of [1440, 820]) {
        await t.page.setViewportSize({ width, height: 900 });
        await t.page.waitForTimeout(300);
        await t.page.screenshot({ path: path.join(shots, `comentarios-${width}-${dark ? "oscuro" : "claro"}.png`) });
      }
    }
    await t.page.setViewportSize({ width: 1440, height: 900 });
  },
  async "those of today, with their answers"() {
    await open("modernos", 2);
    await count("Un comentario");
    await until(async () => (await read()).length === 1, "not read");
    // A deck of one slide fills the window too.
    assert.ok(await t.page.evaluate(() => { const [work, side] = [".work", ".side"].map((one) => document.querySelector(one).clientHeight); return work === side; }), "the side is short");
    assert.match((await read())[0], /: Check this \/ .*: Done$/);
    if (shots) await t.page.screenshot({ path: path.join(shots, "comentarios-modernos.png") });
  },
  async "a deck without any says nothing"() {
    await open("sin", 3);
    await t.page.waitForTimeout(500);
    await count("");
    assert.equal(await t.page.locator(".remarks, .remark-mark").count(), 0);
  },
  async "saved after a change, they are as they were"() {
    await t.page.click(".tab >> nth=0");
    await count("2 comentarios");
    await t.page.fill(".notes textarea", "Una nota");
    await t.press("Control+s");
    await t.clean();
    const own = (list) => list.filter(([name]) => /comment/i.test(name));
    await until(async () => own(await parts(p.file("antiguos.pptx"))).length > 0, "not written", DISK);
    assert.deepEqual(own(await parts(p.file("antiguos.pptx"))), own(await parts(path.join(decks, "08-structure.pptx"))));
    // And the panel can go away.
    await t.page.click(".status-comments");
    assert.equal(await t.page.locator(".remarks").count(), 0);
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
