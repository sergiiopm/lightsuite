/** The slide seen at other sizes: what is done on it by hand stays as exact. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, hands, listDeck, place, run, until } from "./harness.mjs";

const flag = process.argv.indexOf("--shots");
const shots = flag > 0 ? path.resolve(process.argv[flag + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const file = p.file("dibujo.pptx");
await copyFile(path.join(decks, "03-drawing.pptx"), file);
const t = hands(await p.start([file]));
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
page.setDefaultTimeout(8000);
await page.waitForSelector(".live .slide");
await until(() => page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s").length > 0), "not drawn");

// The notice of what is drawn simpler takes a strip of the window, and the slide that fits is smaller meanwhile.
await page.click('.notices [aria-label="Cerrar aviso"]');
await until(async () => (await page.locator(".notice").count()) === 0, "the notice stays");
await page.waitForTimeout(200);

const slide = () => page.evaluate(() => { const { x, y, width } = document.querySelector(".live .slide").getBoundingClientRect(); return { x, y, scale: width / 1280 }; });
const at = async (x, y) => { const box = await slide(); return [box.x + x * box.scale, box.y + y * box.scale]; };
const under = async ([left, top]) => { const box = await slide(); return [(left - box.x) / box.scale, (top - box.y) / box.scale]; };
const shown = () => page.textContent(".status-zoom");
const wheel = async (by, spot) => { await page.mouse.move(...spot); await page.keyboard.down("Control"); await page.mouse.wheel(0, by); await page.keyboard.up("Control"); await page.waitForTimeout(80); };
const drag = async (from, to, keys = []) => {
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
};
/** Its place in the file, in pixels of the slide. */
const saved = async (id) => {
  await page.waitForTimeout(150);
  await t.press("Control+s");
  await t.clean();
  const line = listDeck(file).split(/^(?=\d+\t)/m)[0].split("\n").find((row) => new RegExp(`^\\s+${id}\\t`).test(row));
  return /(-?\d+),(-?\d+) (\d+)x(\d+) r/.exec(line).slice(1).map((value) => Number(value) / 9525);
};
const near = (got, want, reach) => assert.ok(got.every((value, index) => Math.abs(value - want[index]) <= reach), `${got} is not ${want}`);
const picture = async (name) => {
  if (!shots) return;
  for (const dark of [false, true]) {
    await page.evaluate((on) => { document.documentElement.dataset.theme = on ? "dark" : "light"; }, dark);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `${name}-${dark ? "oscuro" : "claro"}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
};

const failed = await run("zoom", {
  async "the wheel keeps what is under the pointer, and the number says it"() {
    const spot = await at(900, 500);
    for (let i = 0; i < 6; i++) await wheel(-120, spot);
    near(await under(spot), [900, 500], 1.5);
    const { scale } = await slide();
    assert.ok(scale > 1.8, `only ${scale}`);
    assert.equal(await shown(), `${Math.round(scale * 100)} %`);
    for (let i = 0; i < 2; i++) await wheel(120, spot);
    near(await under(spot), [900, 500], 1.5);
  },
  async "the keys go by steps, over what is chosen, and back to the whole slide"() {
    await t.press("Control+0");
    const whole = (await slide()).scale;
    const { x, y } = await page.evaluate(() => { const { x, y } = document.querySelector(".show-in").getBoundingClientRect(); return { x, y }; });
    await page.mouse.click(...await at(100, 80));
    await t.press("Control++");
    await t.press("Control++");
    await until(async () => (await slide()).scale > whole * 1.15, "not bigger");
    assert.match(await shown(), /^(90|100|110|125) %$/);
    await page.click(".status [aria-label='Alejar']");
    await t.press("Control+-");
    for (let i = 0; i < 12; i++) await t.press("Control++");
    await until(async () => await shown() === "400 %", "not at the end");
    const seen = await page.evaluate(() => {
      const [view, own] = [".show-view", ".over .frame"].map((one) => document.querySelector(one).getBoundingClientRect());
      return own.left < view.right && own.right > view.left && own.top < view.bottom && own.bottom > view.top;
    });
    assert.ok(seen, "what was chosen went out of sight");
    await page.click(".status-zoom");
    await until(async () => (await slide()).scale === whole, "not back");
    assert.deepEqual(await page.evaluate(() => { const { x, y } = document.querySelector(".show-in").getBoundingClientRect(); return { x, y }; }), { x, y });
  },
  async "a shape is moved, made bigger and drawn as exact as before"() {
    for (const by of [-5, 6]) {
      await t.press("Control+0", "Escape", "Escape");
      const spot = await at(60, 60);
      for (let i = 0; i < Math.abs(by); i++) await wheel(-120 * Math.sign(by), spot);
      const old = await saved(2);
      await page.mouse.click(...await at(old[0] + 100, old[1] + 60));
      await page.waitForSelector(".over .frame");
      await drag(await at(old[0] + 100, old[1] + 60), await at(old[0] + 140, old[1] + 90), ["Alt"]);
      const moved = await saved(2);
      const { scale } = await slide();
      near(moved, [old[0] + 40, old[1] + 30, old[2], old[3]], 1 / scale);
      await page.evaluate(() => document.querySelector('.over [data-handle="-1,-1"]').getBoundingClientRect()).then(async ({ x, y, width, height }) => {
        const from = [Math.round(x + width / 2), Math.round(y + height / 2)];
        await drag(from, [from[0] - 12, from[1] - 7], ["Alt"]);
      });
      const [dx, dy] = [12 / scale, 7 / scale];
      near(await saved(2), [moved[0] - dx, moved[1] - dy, moved[2] + dx, moved[3] + dy], 0.6);
      await t.press("Control+z", "Control+z");
      await page.waitForTimeout(200);
      near(await saved(2), old, 0.01);
    }
    await picture("zoom-grande");
    await page.click('.bar [aria-label="Formas"]');
    await page.click('.ui-pop:popover-open [data-command="insert.rect"]');
    const [from, to] = [[600, 300], [800, 420]];
    const [a, b] = [await under(from), await under(to)];
    await drag(from, to, ["Alt"]);
    await until(async () => (await page.getAttribute(".live", "aria-label")).includes("Rect"), "not drawn");
    await page.waitForTimeout(150);
    await t.press("Control+s");
    await t.clean();
    const places = listDeck(file).split(/^(?=\d+\t)/m)[0].split("\n").map((row) => /(-?\d+),(-?\d+) (\d+)x(\d+) r/.exec(row)?.slice(1).map((value) => Number(value) / 9525)).filter(Boolean);
    near(places.at(-1), [a[0], a[1], b[0] - a[0], b[1] - a[1]], 0.6);
    await t.press("Control+z");
  },
  async "at the edge the slide goes on under the hand"() {
    const old = await saved(2);
    const from = await at(old[0] + 100, old[1] + 60);
    const view = await page.evaluate(() => { const { right, y, height } = document.querySelector(".show-view").getBoundingClientRect(); return [right - 6, y + height / 2]; });
    const before = await page.evaluate(() => document.querySelector(".show-view").scrollLeft);
    await page.keyboard.down("Alt");
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...view, { steps: 5 });
    await page.waitForTimeout(500);
    await page.mouse.move(view[0] - 60, view[1], { steps: 2 });
    const [x] = await under([view[0] - 60, view[1]]);
    await page.mouse.up();
    await page.keyboard.up("Alt");
    assert.ok(await page.evaluate(() => document.querySelector(".show-view").scrollLeft) > before + 60, "it did not move");
    near([(await saved(2))[0]], [x - 100], 1);
    await t.press("Control+z");
  },
  async "one writes where one clicks"() {
    await t.press("Escape", "Escape", "Control+0");
    const spot = await at(146, 100);
    for (let i = 0; i < 5; i++) await wheel(-120, spot);
    await page.mouse.dblclick(...await at(146, 100));
    await page.waitForFunction(() => document.querySelector(".live .slide").shadowRoot.activeElement?.isContentEditable);
    await t.type("Hola");
    // Bigger while one writes, with the keys in their place.
    await t.press("Control++");
    await t.type(" y adiós");
    await t.press("Escape");
    await until(async () => (await t.slide()).includes("Hola y adiós"), "not written");
    const { scale } = await slide();
    const frame = await page.evaluate(() => document.querySelector(".over .frame").getBoundingClientRect().width);
    near([frame / scale], [213.3], 1);
  },
  async "a deck with a script has it too, also in a small window"() {
    await t.press("Control+n");
    await page.waitForSelector(".script-page .text");
    await t.type("Uno");
    await wheel(-120, await at(640, 360));
    await wheel(-120, await at(640, 360));
    await picture("zoom-guion");
    await page.setViewportSize({ width: 820, height: 900 });
    await page.waitForTimeout(150);
    const spot = await at(500, 300);
    await wheel(-120, spot);
    near(await under(spot), [500, 300], 1.5);
    await picture("zoom-guion-820");
    await t.press("Control+0");
    await page.waitForTimeout(100);
    assert.ok((await slide()).scale < 0.7);
  },
}, t);
await p.clean();
process.exit(failed);
