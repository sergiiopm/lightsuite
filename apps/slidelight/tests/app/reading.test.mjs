/** The script beside a deck of others: reading it, finding in it and moving its slides. `--shots <folder>` leaves pictures, `--deck <file>` of another deck. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, parts, place, run, until } from "./harness.mjs";

const given = (name) => { const at = process.argv.indexOf(name); return at > 0 ? path.resolve(process.argv[at + 1]) : null; };
const shots = given("--shots");
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start([], { reading: true }));
const { page } = t;
page.setDefaultTimeout(8000);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");

async function shoot(name) {
  if (!shots) return;
  for (const dark of [false, true]) for (const width of [1440, 820]) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.setViewportSize({ width: 1440, height: 900 });
}
const open = async (name, from = path.join(decks, `${name}.pptx`)) => {
  const file = p.file(`propia-${name}.pptx`);
  await copyFile(from, file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tabs()).includes(`*propia-${name}`), "not open");
  await page.waitForSelector(".live .slide");
  return file;
};
const is = async (read, want) => {
  let last;
  await until(async () => (last = await read()) === want, "", 5).catch(() => assert.equal(last, want));
};
const titles = () => page.evaluate(() => [...document.querySelectorAll(".read .blk")].map((node) => node.querySelector(".ti")?.textContent ?? "?").join("|"));
const current = () => page.evaluate(() => [...document.querySelectorAll(".read .blk")].findIndex((node) => node.matches(".cur")) + 1);
let file;

export const failed = await run("reading", {
  async "a deck that reads well opens with its script, and one that does not with its slides"() {
    await open("02-shapes");
    await page.waitForSelector(".thumbs .thumb");
    assert.equal(await page.locator(".side-head").count(), 0);
    file = await open("08-structure");
    await page.waitForSelector(".read .blk .ti");
    assert.equal(await page.locator(".thumbs").count(), 0);
    await shoot("guion-ajeno");
    await page.click(".side-head button:last-child");
    await page.waitForSelector(".thumbs .thumb");
    await t.press("Control+k");
    await t.type("guion y diapo");
    await t.press("Enter");
    await page.waitForSelector(".read .blk .ti");
  },
  async "a line goes to its slide and takes its shape"() {
    const last = await page.locator(".read .blk").count();
    await page.locator(".read .blk").nth(last - 1).locator(".ti").click();
    await is(current, last);
    await page.waitForSelector(".read .cur .ti[data-taken]");
    await page.waitForSelector(".live[data-chosen]");
    await t.press("F6", "F6", "F6", "F6");
    await page.locator(".read .cur").focus();
    await t.press("Home");
    await is(current, 1);
    await t.press("ArrowDown", "ArrowDown");
    await is(current, 3);
  },
  async "what is found is marked in the script and on the slide"() {
    await t.press("Control+f");
    await t.type("slide");
    await page.waitForFunction(() => {
      const inSlide = (range) => range.startContainer.getRootNode() instanceof ShadowRoot;
      const now = [...(CSS.highlights.get("found-now") ?? []), ...(CSS.highlights.get("found-light") ?? [])];
      return now.some((range) => !inSlide(range)) && now.some(inSlide);
    });
    await shoot("guion-ajeno-buscar");
    const seen = [];
    for (let press = 0; press < 3; press++) {
      seen.push(await current());
      await t.press("Enter");
      await page.waitForTimeout(150);
    }
    assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
    await page.click(".fx-find [aria-label='Cerrar']");
  },
  async "words are corrected on the slide from their line"() {
    const line = page.locator(".read .blk").first().locator(".ti");
    const before = await line.textContent();
    await line.dblclick();
    await page.waitForFunction(() => document.querySelector(".live .slide")?.shadowRoot.activeElement?.isContentEditable);
    await t.type(" corregido");
    await t.press("Escape");
    await is(() => line.textContent(), `${before} corregido`);
    await t.press("Control+z");
    await is(() => line.textContent(), before);
  },
  async "slides are taken by their number, and nothing else of the file changes"() {
    const before = await titles();
    const at = (nth) => page.locator(".read .blk").nth(nth).boundingBox();
    const [first, third] = [await at(0), await at(2)];
    await page.mouse.move(first.x + 44, first.y + 12);
    await page.mouse.down();
    await page.mouse.move(first.x + 44, first.y + 60, { steps: 4 });
    await page.mouse.move(first.x + 44, third.y + 2, { steps: 6 });
    await page.waitForSelector(".read .drop");
    await page.mouse.up();
    await until(async () => (await titles()) !== before, "not moved");
    await is(current, 2);
    await t.press("Control+s");
    await t.clean();
    const [old, now] = [new Map(await parts(path.join(decks, "08-structure.pptx"))), new Map(await parts(file))];
    assert.deepEqual([...now.keys()].filter((name) => now.get(name) !== old.get(name)), ["ppt/presentation.xml"]);
    if (shots) await copyFile(file, path.join(shots, "leida.pptx"));
    await t.press("Control+z");
    await is(titles, before);
  },
  async "opening, reading and saving leaves the file as it was"() {
    const own = await open("07-motion");
    await page.waitForSelector(".read .blk .ti");
    await page.locator(".read .blk").nth(2).click();
    await t.press("Control+Shift+s");
    await t.answer(p.file("igual.pptx"));
    await until(async () => (await t.tabs()).includes("*igual"), "not saved", 30);
    assert.deepEqual(await parts(p.file("igual.pptx")), await parts(own));
  },
  ...(given("--deck") && {
    async "another deck, in pictures"() {
      await open("otra", given("--deck"));
      await page.waitForSelector(".read .blk .ti, .thumbs .thumb");
      await t.press("PageDown");
      await page.waitForTimeout(600);
      await shoot("otra");
    },
  }),
}, t);
await p.clean();
process.exit(failed);
