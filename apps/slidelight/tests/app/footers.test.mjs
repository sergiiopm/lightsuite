/** The footer, the date and the number of the slides. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { decks, DISK, hands, parts, place, run, until } from "./harness.mjs";

const flag = process.argv.indexOf("--shots");
const shots = flag > 0 ? path.resolve(process.argv[flag + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
await copyFile(path.join(decks, "08-structure.pptx"), p.file("seis.pptx"));
const t = hands(await p.start([p.file("seis.pptx")]));
await t.page.setViewportSize({ width: 1440, height: 900 });
await t.page.waitForSelector(".live .slide");
t.page.setDefaultTimeout(8000);
const open = async () => { await t.press("Control+k"); await t.type("fecha y número"); await t.press("Enter"); await t.page.waitForSelector(".foot"); };
const check = (label) => t.page.click(`.foot .ui-check:has-text("${label}")`);
const day = () => t.page.evaluate(() => new Date().toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" }));
const picture = async (name) => {
  if (!shots) return;
  for (const dark of [false, true]) {
    await t.page.evaluate((on) => { document.documentElement.dataset.theme = on ? "dark" : "light"; }, dark);
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: path.join(shots, `${name}-${dark ? "oscuro" : "claro"}.png`) });
  }
  await t.page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
};

const failed = await run("footers", {
  async "the dialog starts as the slide is, and changes only that one"() {
    await open();
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll(".foot .ui-check input")].map((one) => one.checked)), [true, false, true, true]);
    assert.equal(await t.page.inputValue(".foot input[type=text]"), "Fictional company");
    await t.page.fill(".foot input[type=text]", "Otra empresa");
    await check("Fecha");
    await picture("pie");
    await t.choose("Solo en esta");
    await until(async () => (await t.slide()).includes(`Otra empresa`) && (await t.slide()).includes(await day()), "not there");
    await t.page.click(".thumbs button:has(i) >> nth=1");
    await until(async () => (await t.slide()).includes("Slide 2"), "not the second");
    assert.ok((await t.slide()).includes("Fictional company"));
  },
  async "on all of them, and off, in one step of the history"() {
    await open();
    await check("Número");
    await check("Pie de página");
    await t.page.press(".foot .ui-check input", "Enter");
    await until(async () => /^Slide 2\|.?Body of slide 2$/.test(await t.slide()), "still there");
    await t.press("Control+z");
    await until(async () => (await t.slide()).includes("Fictional company"), "not undone");
  },
  async "a new slide has those of the others"() {
    await t.press("Control+m");
    await t.page.click(".layout-grid button >> nth=1");
    await until(async () => (await t.status()).endsWith("de 7"), "not made");
    await until(async () => (await t.slide()).includes("Fictional company"), "without them");
    await t.press("Control+s");
    await t.clean();
    await until(async () => (await parts(p.file("seis.pptx"))).some(([name, data]) => name === "ppt/slides/slide7.xml" && data.includes('type="slidenum"')), "not written", DISK);
  },
  async "in a deck written here they have a place too"() {
    await t.press("Control+n");
    await t.type("Portada");
    await t.command("slide.new");
    await t.type("Dos");
    await t.press("Enter");
    await t.type("Una idea");
    await open();
    await check("Número");
    await check("Pie de página");
    await t.page.fill(".foot input[type=text]", "Resultados");
    await t.choose("En todas");
    await until(async () => /Resultados/.test(await t.slide()), "not there");
    await t.command("slide.new");
    await t.type("Tres");
    await t.press("Enter");
    await t.type("Otra idea");
    await until(async () => /Tres.*Otra idea.*Resultados.*3|Tres.*Otra idea.*3.*Resultados/.test(await t.slide()), "not in the new one");
    await picture("pie-guion");
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
