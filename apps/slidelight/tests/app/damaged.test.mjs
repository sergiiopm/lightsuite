/** Decks that are broken, or made to do harm. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { decks, DISK, hands, pack, parts, place, run, until } from "./harness.mjs";

const flag = process.argv.indexOf("--shots");
const shots = flag > 0 ? path.resolve(process.argv[flag + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const SLIDE = "ppt/slides/slide2.xml";
const make = async (name, from, change) => pack(p.file(`${name}.pptx`), (await parts(path.join(decks, from))).map(([part, data]) => [part, change(part, data)]).filter(([, data]) => data !== null));
await make("cortada", "08-structure.pptx", (part, data) => (part === SLIDE ? data.slice(0, data.length / 2) : data));
await make("sin-diseño", "08-structure.pptx", (part, data) => (part === "ppt/slideLayouts/slideLayout2.xml" ? null : data));
await make("sin-imagenes", "06-media.pptx", (part, data) => (/media\/image/.test(part) ? null : data));
await make("sin-centro", "08-structure.pptx", (part, data) => (part === "ppt/presentation.xml" ? null : data));
await make("nombres", "01-text.pptx", (part, data) => (part === "ppt/slides/slide1.xml" ? data.replaceAll('name="', 'name="&lt;img src=x onerror=&quot;window.harm=1&quot;&gt;') : data));
await writeFile(p.file("a-medias.pptx"), (await readFile(path.join(decks, "08-structure.pptx"))).subarray(0, 20_000));

const t = hands(await p.start([p.file("cortada.pptx")]));
await t.page.setViewportSize({ width: 1440, height: 900 });
await t.page.waitForSelector(".live .slide");
t.page.setDefaultTimeout(8000);
const notices = () => t.page.evaluate(() => [...document.querySelectorAll(".notice")].map((one) => one.innerText).join("\n"));
const says = (what) => until(async () => what.test(await notices()), `not told: ${what}`).catch(async (error) => { throw new Error(`${error.message}\nbut\n${await notices()}`); });
const open = async (name) => { await t.press("Control+o"); await t.answer(p.file(`${name}.pptx`)); };
const thumb = (nth) => t.page.locator(".thumbs button:has(i)").nth(nth);
const picture = async (name) => {
  if (!shots) return;
  for (const dark of [false, true]) {
    await t.page.waitForTimeout(400);
    await t.page.screenshot({ path: path.join(shots, `${name}-${dark ? "oscuro" : "claro"}.png`) });
    await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
  }
};

const failed = await run("damaged", {
  async "one slide cut short does not close the others"() {
    await says(/La diapositiva 2 está dañada/);
    assert.equal(await thumb(1).textContent(), "2Dañada");
    await thumb(1).click();
    await t.page.waitForSelector(".show-failed");
    assert.match(await t.page.textContent(".show-failed"), /dañada/);
    assert.equal(await t.page.locator(".notes").count(), 0);
    await picture("danada");
  },
  async "nothing is written in it, and it goes when it is asked to"() {
    await t.page.focus(".live, .thumbs [aria-current]");
    await t.type("abc");
    await t.press("Delete");
    await until(async () => (await t.status()).endsWith("de 5"), "it does not go");
    await t.press("Control+z");
    await until(async () => (await t.status()).endsWith("de 6"), "it does not come back");
    assert.equal(await thumb(1).textContent(), "2Dañada");
  },
  async "presenting passes over it"() {
    await thumb(0).click();
    await t.press("Shift+F5");
    await t.page.waitForSelector(".present");
    await t.press("ArrowRight");
    await t.page.waitForSelector('.present[data-at="3"]');
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
  },
  async "it is saved as it was, after a change in another one"() {
    await thumb(0).click();
    await t.page.fill(".notes textarea", "Una nota");
    const before = new Map(await parts(p.file("cortada.pptx")));
    await t.press("Control+s");
    await t.clean();
    await until(async () => [...(await parts(p.file("cortada.pptx"))).values()].some(([, data]) => data.includes("Una nota")), "not written", DISK);
    assert.equal(new Map(await parts(p.file("cortada.pptx"))).get(SLIDE), before.get(SLIDE));
  },
  async "without a layout, or without its pictures, it says what is missing"() {
    await open("sin-diseño");
    await says(/le falta el diseño de alguna diapositiva/);
    await until(async () => (await t.slide()).includes("Slide 1"), "not drawn");
    await thumb(1).click();
    await until(async () => (await t.slide()).includes("Slide 2"), "without its layout it is not drawn");
    await picture("sin-diseno");
    await open("sin-imagenes");
    await says(/le falta alguna imagen/);
    await picture("sin-imagenes");
    await t.press("Control+p");
    await t.page.waitForSelector(".print-gaps");
    assert.match(await t.page.textContent(".print-gaps"), /Falta la imagen.*no están dentro del archivo/s);
    if (shots) await t.page.screenshot({ path: path.join(shots, "sin-imagenes-pdf.png") });
    await t.press("Escape");
  },
  async "what cannot be opened says why"() {
    await open("sin-centro");
    await says(/le falta una parte \(ppt\/presentation\.xml\)/);
    await open("a-medias");
    await says(/a-medias.pptx. El archivo está dañado/);
  },
  async "names are only names"() {
    await open("nombres");
    await until(async () => (await t.tabs()).includes("*nombres"), "not open");
    await t.page.waitForTimeout(800);
    assert.equal(await t.page.evaluate(() => window.harm), undefined);
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
