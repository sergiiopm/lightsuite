/** The bar fits the width of the window, whatever is taken, and nothing in it goes out of its place. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");

const WIDTHS = [1440, 1180, 980, 820, 640, 560];
/** What is over another button, or out of the bar. */
const wrong = () => page.evaluate(() => {
  const bar = document.querySelector(".bar");
  const all = [...bar.querySelectorAll("button, input")].filter((node) => !node.closest("[popover]") && node.getClientRects().length);
  const boxes = all.map((node) => ({ name: node.getAttribute("aria-label") ?? node.textContent, box: node.getBoundingClientRect() }));
  const out = boxes.filter(({ box }) => box.left < 0 || box.right > innerWidth + 0.5).map(({ name }) => `${name} is out`);
  const over = boxes.flatMap((one, index) => boxes.slice(index + 1).filter(({ box }) => box.left < one.box.right - 1 && box.right > one.box.left + 1 && !(box.left >= one.box.left && box.right <= one.box.right)).map(({ name }) => `${name} is over ${one.name}`));
  return [...out, ...over, ...(bar.scrollWidth > bar.clientWidth ? ["the bar scrolls"] : [])];
});
const fits = async (name) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await until(async () => (await wrong()).length === 0, `${name} at ${width}`, 2).catch(async () => assert.fail(`${name} at ${width}: ${(await wrong()).join(", ")}`));
    const more = page.locator('.bar button[aria-label="Más herramientas"]');
    // What is not seen is behind its button.
    if (await more.count()) {
      await more.click();
      assert.ok(await page.evaluate(() => document.querySelectorAll(".more-tools:popover-open button").length) > 0, `${name} at ${width}: nothing behind the button`);
      await t.press("Escape");
    }
    if (shots && [1440, 820, 560].includes(width)) for (const dark of [false, true]) {
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(100);
};
const spot = (x, y) => page.evaluate(([x, y]) => { const box = document.querySelector(".live .slide").getBoundingClientRect(); return [box.x + (x * box.width) / 1280, box.y + (y * box.width) / 1280]; }, [x, y]);
const click = async (x, y) => page.mouse.click(...(await spot(x, y)));
const kindIs = (kind) => until(() => page.evaluate((want) => document.querySelector(".tools").dataset.context === want, kind), `the bar is not of ${kind}`);
const open = async (name) => {
  const file = p.file(name);
  await copyFile(path.join(decks, name), file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tabs()).includes(`*${name.replace(".pptx", "")}`), "not open");
  await page.waitForSelector(".live .slide");
  await page.waitForTimeout(200);
};

export const failed = await run("bar", {
  async "in the script"() {
    // The caret is in the title of a new deck.
    await t.type("Un título");
    await until(() => page.isEnabled('.bar [data-command="text.bold"]'), "no format for a title");
    await kindIs("text");
    await fits("texto");
  },
  async "with nothing taken, a shape, several and a text that is written"() {
    await open("03-drawing.pptx");
    await kindIs("slide");
    // The notice goes by itself in some seconds, and not while something is dragged.
    await page.waitForSelector(".notice");
    await page.mouse.move(...(await spot(100, 80)));
    await page.mouse.down();
    await page.waitForTimeout(11_000);
    assert.equal(await page.locator(".notice").count(), 1);
    await page.mouse.up();
    await until(async () => (await page.locator(".notice").count()) === 0, "the notice stays");
    await t.press("Escape");
    await fits("diapositiva");
    await click(100, 80);
    await kindIs("shape");
    await fits("forma");
    await click(100, 80);
    await page.mouse.dblclick(...(await page.evaluate(() => { const box = document.querySelector(".over .frame").getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })));
    await until(async () => (await page.locator(".frame[data-writing]").count()) === 1, "not writing");
    await fits("escribiendo");
    await t.press("Escape", "Escape");
  },
  async "with a table"() {
    await open("04-tables.pptx");
    await page.keyboard.press("Tab");
    await click(640, 360);
    await kindIs("table");
    await fits("tabla");
  },
}, t);
await p.clean();
process.exit(failed);
