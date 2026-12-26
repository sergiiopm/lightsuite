/** What a review by hand found rough: where things open, the smallest window, and what is told and left behind. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { decks, hands, place, run, until } from "./harness.mjs";

const flag = process.argv.indexOf("--shots");
const shots = flag > 0 ? path.resolve(process.argv[flag + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
await copyFile(path.join(decks, "08-structure.pptx"), p.file("seis.pptx"));
const open = async (files) => {
  const t = hands(await p.start(files));
  await t.page.setViewportSize({ width: 1440, height: 900 });
  t.page.setDefaultTimeout(8000);
  await t.page.waitForSelector(".live .slide");
  return t;
};
let t = await open([p.file("seis.pptx")]);
const picture = async (name) => {
  if (!shots) return;
  for (const dark of [false, true]) {
    await t.page.evaluate((on) => { document.documentElement.dataset.theme = on ? "dark" : "light"; }, dark);
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: path.join(shots, `${name}-${dark ? "oscuro" : "claro"}.png`) });
  }
  await t.page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
};
/** SipHash 1-3 without a key, which is what Rust makes of the name of a deck. */
function hash(name) {
  const [bytes, mask] = [Buffer.from(name), (1n << 64n) - 1n];
  const turn = (value, by) => ((value << by) | (value >> (64n - by))) & mask;
  let [a, b, c, d] = [0x736f6d6570736575n, 0x646f72616e646f6dn, 0x6c7967656e657261n, 0x7465646279746573n];
  const round = () => {
    a = (a + b) & mask; b = turn(b, 13n) ^ a; a = turn(a, 32n);
    c = (c + d) & mask; d = turn(d, 16n) ^ c;
    a = (a + d) & mask; d = turn(d, 21n) ^ a;
    c = (c + b) & mask; b = turn(b, 17n) ^ c; c = turn(c, 32n);
  };
  const last = Buffer.alloc(8);
  bytes.copy(last, 0, bytes.length - (bytes.length % 8));
  last[7] = bytes.length;
  for (let at = 0; at <= bytes.length - (bytes.length % 8); at += 8) {
    const word = at + 8 <= bytes.length ? bytes.readBigUInt64LE(at) : last.readBigUInt64LE(0);
    d ^= word; round(); a ^= word;
  }
  c ^= 0xffn;
  round(); round(); round();
  return (a ^ b ^ c ^ d).toString(16).padStart(16, "0");
}
const box = (selector) => t.page.evaluate((what) => { const { x, y, width, height, bottom } = document.querySelector(what).getBoundingClientRect(); return { x, y, width, height, bottom }; }, selector);

const failed = await run("rough", {
  async "a new slide starts on the layout of the one before"() {
    const before = await t.slide();
    await t.press("Control+m");
    await t.page.waitForSelector(".layout-grid button");
    const [own, first] = await t.page.evaluate(() => [document.activeElement.dataset.layout, document.querySelector(".layout-grid button").dataset.layout]);
    assert.ok(own && own !== first, `${own} is the first one`);
    await picture("nueva");
    await t.press("Enter");
    await until(async () => (await t.status()).startsWith("Diapositiva 2 de 7"), "no new slide");
    assert.notEqual(await t.slide(), before);
    await t.press("Control+z");
    await until(async () => (await t.status()).includes("de 6"), "not undone");
  },
  async "the looks open by the bar, also when their button is not there"() {
    await t.page.click(".thumbs button:has(i) >> nth=0");
    await t.page.waitForTimeout(150);
    const slide = await box(".live .slide");
    await t.page.mouse.click(slide.x + slide.width * 0.15, slide.y + slide.height * 0.15);
    await t.page.waitForSelector(".live[data-chosen]");
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('.bar [data-command="looks.open"]')].some((one) => one.checkVisibility())), false);
    await t.press("Control+k");
    await t.type("aspecto");
    await t.press("Enter");
    await t.page.waitForSelector(".look-pop:popover-open .look-grid");
    const [bar, pop] = [await box(".bar"), await box(".look-pop:popover-open")];
    assert.ok(pop.y >= bar.bottom && pop.y < bar.bottom + 12, `at ${pop.y}, and the bar ends at ${bar.bottom}`);
    await picture("aspecto");
    await t.press("Escape");
  },
  async "several files that do not open are told together"() {
    const wrong = [];
    for (let i = 1; i < 8; i++) {
      wrong.push(p.file(`roto ${i}.pptx`));
      await writeFile(wrong.at(-1), i < 7 ? "nothing" : "");
    }
    wrong.push(p.file("no está.pptx"));
    await t.stop();
    t = await open(wrong);
    await t.page.waitForSelector('.notice[data-tone="error"]');
    await t.page.waitForTimeout(400);
    const told = await t.page.evaluate(() => [...document.querySelectorAll('.notice[data-tone="error"] p')].map((one) => one.innerText));
    assert.equal(told.length, 1, told.join("|"));
    assert.match(told[0], /^No se han abierto 8 archivos\.\n/);
    assert.match(told[0], /no está\.pptx/);
    await picture("no-abiertos");
    await t.page.click('.notice[data-tone="error"] button');
    return t;
  },
  async "in the smallest window one still writes"() {
    await t.press("Control+n");
    await t.page.waitForSelector(".script-page .text");
    await t.type("Uno");
    await t.press("Enter");
    await t.type("Una idea");
    await t.page.setViewportSize({ width: 560, height: 480 });
    await t.page.waitForTimeout(200);
    const { height } = await box(".script");
    assert.ok(height >= 130, `the script is ${height} high`);
    await picture("minima");
    await t.page.setViewportSize({ width: 1440, height: 900 });
    assert.ok((await box(".looks")).height > 60);
  },
  async "what a kill left beside a deck goes at the next start"() {
    await t.press("Control+z", "Control+z", "Control+z");
    await t.stop();
    const names = async () => (await readdir(path.dirname(p.file("x")))).filter((name) => /^~slidelight-/.test(name));
    assert.deepEqual(await names(), []);
    // A number that Windows never reaches.
    await writeFile(p.file(`~slidelight-${hash("seis.pptx")}-99999996-0.tmp`), "half");
    await writeFile(p.file(`~slidelight-${hash("only copy.pptx")}-99999996-1.tmp`), "whole");
    t = await open([]);
    await until(async () => (await names()).length === 1, "still there");
    assert.ok((await names())[0].includes(hash("only copy.pptx")));
    return t;
  },
}, t);
await p.clean();
process.exit(failed);
