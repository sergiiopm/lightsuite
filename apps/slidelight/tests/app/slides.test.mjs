/** Whole slides copied from one deck to another, between tabs. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, doctor, hands, parts, place, readDeck, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
for (const [from, to] of [["01-text", "propia"], ["12-foreign", "ajena"], ["08-structure", "orden"]]) await copyFile(path.join(decks, `${from}.pptx`), p.file(`${to}.pptx`));
// With the same colors there would be no other look to keep.
await doctor(p.file("ajena.pptx"), { "ppt/theme/theme1.xml": (text) => text.replace("4472C4", "AA0000") });
const t = hands(await p.start([p.file("propia.pptx"), p.file("ajena.pptx"), p.file("orden.pptx")]));
const { page } = t;
page.setDefaultTimeout(8000);
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".thumbs button");

const tab = async (name) => {
  await page.click(`.tab:has-text("${name}")`);
  await until(() => page.evaluate((want) => document.querySelector(".tab[aria-selected=true] .tab-name").textContent === want, name), `no ${name}`);
  await page.waitForTimeout(150);
};
/** The list as numbers of slides: "*" the current one, "+" the others that are taken. */
const list = () => page.evaluate(() => [...document.querySelectorAll(".thumbs button:has(i)")].map((b, i) => `${b.ariaCurrent ? "*" : b.dataset.marked ? "+" : ""}${i + 1}`).join(" "));
const listIs = (want) => until(async () => (await list()) === want, "").catch(async () => assert.equal(await list(), want));
const names = () => page.evaluate(() => [...document.querySelectorAll(".thumbs button:has(i)")].map((b) => b.ariaLabel.replace(/^.*?\. /, "")));
const thumb = (n, options) => page.click(`:nth-match(.thumbs button:has(i), ${n})`, options);
const notices = () => page.evaluate(() => [...document.querySelectorAll(".notice")].map((one) => one.innerText.replace(/\s+/g, " ")).filter((text) => /pegad|enlace|diapositiva/i.test(text)).join("\n"));
const packed = async (name) => new Map(await parts(p.file(`${name}.pptx`)));
/** After a change, which is known a moment later than the key. */
const saved = async (name) => {
  await until(() => page.evaluate(() => document.querySelector(".tab[aria-selected=true] .tab-dot") !== null), "nothing to save");
  await t.press("Control+s");
  await t.clean();
  return packed(name);
};
const count = (all, start) => [...all.keys()].filter((name) => name.startsWith(start) && !name.includes("_rels")).length;
async function shoot(name) {
  if (!shots) return;
  for (const dark of [false, true]) for (const width of [1440, 820]) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, dark ? "dark" : "light");
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.setViewportSize({ width: 1440, height: 900 });
}
let taken;
let before;

export const failed = await run("slides", {
  async "several are taken with Ctrl, with Shift and with the keys"() {
    await tab("propia");
    await thumb(2);
    await thumb(4, { modifiers: ["Control"] });
    const total = (await names()).length;
    const rest = (from) => Array.from({ length: total - from + 1 }, (_, i) => ` ${from + i}`).join("");
    await listIs(`1 +2 3 *4${rest(5)}`);
    await thumb(4, { modifiers: ["Control"] });
    await listIs(`1 *2 3 4${rest(5)}`);
    await thumb(4, { modifiers: ["Shift"] });
    await listIs(`1 +2 +3 *4${rest(5)}`);
    await t.press("Shift+ArrowUp");
    await listIs(`1 +2 *3 4${rest(5)}`);
    await t.press("ArrowUp");
    await listIs(`1 *2 3 4${rest(5)}`);
    // Coming back to where they were taken does not take them again.
    await t.press("ArrowDown");
    await listIs(`1 2 *3 4${rest(5)}`);
    await t.press("ArrowUp");
    await t.press("Shift+ArrowDown");
    await listIs(`1 +2 *3 4${rest(5)}`);
    await shoot("varias");
  },
  async "they go to another deck with its look, and undo takes them away"() {
    before = { propia: await packed("propia"), ajena: await packed("ajena") };
    const wanted = (await names()).slice(1, 3);
    taken = await t.clip("copy");
    assert.match(taken["text/html"], /data-slides="[\w-]+ 2 whole"/);
    assert.equal(taken["text/plain"].split("\n").length, 2);
    await tab("ajena");
    await thumb(1);
    await t.clip("paste", taken);
    await listIs("1 +2 *3 4 5 6");
    assert.deepEqual((await names()).slice(1, 3), wanted);
    await until(async () => /han tomado el aspecto/.test(await notices()), "nothing offered");
    await shoot("pegadas");
    await t.press("Control+z");
    await listIs("*1 2 3 4");
    await until(async () => !/aspecto/.test(await notices()), "still offered");
    await t.press("Control+y");
    await listIs("1 2 *3 4 5 6");
    await t.press("Control+z");
    await listIs("*1 2 3 4");
  },
  async "the look they had is one press, and one undo"() {
    await t.clip("paste", taken);
    await listIs("1 +2 *3 4 5 6");
    const one = await saved("ajena");
    assert.equal(count(one, "ppt/slideMasters"), 1);
    await page.click('.notice button:text-is("Mantener el aspecto original")');
    await listIs("1 +2 *3 4 5 6");
    const two = await saved("ajena");
    assert.equal(count(two, "ppt/slideMasters"), 2);
    await until(async () => !/aspecto/.test(await notices()), "still offered");
    for (const [name, data] of before.ajena) if (/slides\/|charts|media|theme|slideLayouts|slideMasters/.test(name)) assert.ok(two.get(name) === data, name);
    await t.press("Control+z");
    await listIs("*1 2 3 4");
    const back = await saved("ajena");
    assert.deepEqual([...back.keys()].sort(), [...before.ajena.keys()].sort());
    assert.deepEqual(await packed("propia"), before.propia);
  },
  async "typing something else ends the offer, and nothing is lost"() {
    await t.clip("paste", taken);
    await until(async () => /aspecto/.test(await notices()), "nothing offered");
    await page.fill(".notes textarea", "algo nuevo");
    await page.click(".thumbs [aria-current]");
    await until(async () => !/aspecto/.test(await notices()), "still offered");
    assert.match(readDeck((await saved("ajena"), p.file("ajena.pptx"))), /algo nuevo/);
    await t.press("Control+z", "Control+z");
    await listIs("*1 2 3 4");
  },
  async "charts go the other way, and a cut leaves the deck without them"() {
    await thumb(1);
    await thumb(2, { modifiers: ["Shift"] });
    const cut = await t.clip("cut");
    await until(async () => (await names()).length === 2, "not cut");
    await tab("propia");
    const had = (await names()).length;
    await t.press("End");
    await t.clip("paste", cut);
    await until(async () => (await names()).length === had + 2, "not pasted");
    const now = await saved("propia");
    assert.equal(count(now, "ppt/charts/chart"), count(before.ajena, "ppt/charts/chart"));
    await until(() => page.evaluate(() => (document.querySelector(".live .slide")?.shadowRoot.querySelectorAll("svg text").length ?? 0) > 5), "the chart is not drawn");
    await t.press("Control+z");
    await until(async () => (await names()).length === had, "not undone");
    await tab("ajena");
    await t.press("Control+z");
    await until(async () => (await names()).length === 4, "the cut is not undone");
  },
  async "the menu of a slide, with the clipboard of a menu"() {
    await page.evaluate(() => {
      // The one of Windows belongs to who uses the PC.
      window.kept = [];
      navigator.clipboard.write = async (items) => { window.kept = items; };
      navigator.clipboard.read = async () => window.kept;
    });
    await thumb(3, { button: "right" });
    await listIs("1 2 *3 4");
    await page.waitForSelector(".ui-pop:popover-open [data-command='slide.copy']");
    await page.waitForTimeout(200);
    await shoot("menu");
    await page.click(".ui-pop:popover-open [data-command='slide.copy']");
    await thumb(1, { button: "right" });
    await page.click(".ui-pop:popover-open [data-command='slide.paste']");
    await listIs("1 *2 3 4 5");
    // In its own deck there is no other look.
    assert.doesNotMatch(await notices(), /aspecto/);
    await t.press("Delete");
    await until(async () => (await names()).length === 4, "not deleted");
    await t.press("Control+a");
    await until(async () => /\+/.test(await list()), "not all");
    await t.press("Delete");
    await page.waitForTimeout(300);
    assert.equal((await names()).length, 4);
    const all = await t.clip("cut");
    assert.deepEqual(all, {});
    assert.equal((await names()).length, 4);
  },
  async "a slide of others comes into a script, as it is"() {
    await tab("orden");
    await thumb(3);
    const one = await t.clip("copy");
    await t.press("Control+n");
    await page.waitForSelector(".script-page .text");
    await page.waitForTimeout(300);
    await t.clip("paste", { "text/plain": "Uno\nalfa\n\nDos\nbeta" });
    await t.scriptIs("Uno\nalfa\n\n*Dos\nbeta");
    await t.clip("paste", one);
    await until(async () => /^\*/m.test((await t.script()).split("\n\n")[2] ?? ""), "not there");
    await until(async () => /ha tomado el aspecto/.test(await notices()), "nothing offered");
    await shoot("guion");
    await page.click('.notice button:text-is("Mantener el aspecto original")');
    await until(async () => !/aspecto/.test(await notices()), "still offered");
    // One goes on writing.
    await t.type("x");
    await until(async () => (await t.script()).split("\n\n")[2]?.includes("x"), "not written");
    await t.press("Control+z", "Control+z");
    await t.scriptIs("Uno\nalfa\n\n*Dos\nbeta");
  },
  async "slides of a script go to a deck of others, and to another script when they are whole"() {
    await t.press("Control+a");
    const all = await t.clip("copy");
    assert.match(all["text/html"], /data-slides="[\w-]+ 2 whole" data-slidelight=/);
    await tab("orden");
    const had = (await names()).length;
    await thumb(1);
    await t.clip("paste", all);
    await until(async () => (await names()).length === had + 2, "not pasted");
    assert.deepEqual((await names()).slice(1, 3), ["Uno", "Dos"]);
    await t.press("Control+z");
    await until(async () => (await names()).length === had, "not undone");
    await t.press("Control+n");
    await until(async () => (await t.tabs()).split("|").length === 5, "no new tab");
    await page.waitForTimeout(300);
    await t.clip("paste", { "text/plain": "Tres\ngamma" });
    await t.scriptIs("*Tres\ngamma");
    await t.clip("paste", all);
    await t.scriptIs("Tres\ngamma\n\nUno\nalfa\n\n*Dos\nbeta");
    // Copied before the app was opened, the words still come, and what has none is told.
    await t.press("Control+z");
    await t.scriptIs("*Tres\ngamma");
    await t.clip("paste", { ...all, "text/html": all["text/html"].replace(/data-slides="[\w-]+/, 'data-slides="x') });
    await t.scriptIs("Tres\ngamma\n\nUno\nalfa\n\n*Dos\nbeta");
    await t.clip("paste", { "text/plain": "Uno", "text/html": '<div data-slides="x 1 whole"><p>Uno</p></div>' });
    await until(async () => /ya no están disponibles/.test(await notices()), "not told");
    // Cut from one end to the other, its words go away when the copy is safe.
    await t.press("Control+a");
    await t.clip("cut");
    await until(async () => !(await t.script()).includes("gamma"), "not cut");
    await t.press("Control+z");
    await t.scriptIs("Tres\ngamma\n\nUno\nalfa\n\n*Dos\nbeta");
    await t.press("Control+z");
    await t.scriptIs("*Tres\ngamma");
  },
}, t);
await p.clean();
process.exit(failed);
