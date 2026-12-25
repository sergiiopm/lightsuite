/** Links in the script, on the clipboard, in the file and presenting. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { hands, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const t = hands(await p.start());
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
page.setDefaultTimeout(8000);
await page.waitForSelector(".script-page .text");
await page.waitForTimeout(300);
/** The app writes down what it would have opened, see `trouble.rs`. */
const opened = async () => {
  const file = path.join(p.data, "opened");
  const text = await readFile(file, "utf8").catch(() => "");
  // It may be on its way to it.
  if (text) await rm(file, { force: true });
  return text.trim();
};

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
const links = () => page.evaluate(() => [...document.querySelectorAll(".script .link")].map((node) => `${node.textContent}>${node.dataset.href}`).join(" "));
const drawn = () => page.evaluate(() => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll("[data-link]")].map((node) => `${node.textContent}>${node.dataset.link}`).join(" "));
const is = async (read, want) => {
  let last;
  await until(async () => (last = await read()) === want, "", 5).catch(() => assert.equal(last, want));
};

export const failed = await run("links", {
  async "an address just written is a link, and undo takes only that away"() {
    await t.type("Uno");
    await t.press("Enter");
    await t.type("mira https://a.es/x y");
    await is(links, "https://a.es/x>https://a.es/x");
    await is(drawn, "https://a.es/x>https://a.es/x");
    await t.press("Control+z", "Control+z");
    await is(links, "");
    await t.scriptIs("*Uno\nmira https://a.es/x ");
    await t.press("Control+y", "Control+y");
    await is(links, "https://a.es/x>https://a.es/x");
    await t.scriptIs("*Uno\nmira https://a.es/x y");
    await t.press("Enter");
    await t.type("o www.b.es.");
    await t.press("Enter");
    await is(links, "https://a.es/x>https://a.es/x www.b.es>https://www.b.es");
    await t.scriptIs("*Uno\nmira https://a.es/x y\no www.b.es.\n");
  },
  async "an address pasted over a word links it, and alone says itself"() {
    await t.type("la web");
    await t.press("Control+Shift+ArrowLeft");
    await t.clip("paste", { "text/plain": "https://c.es", "text/html": "<a href='https://c.es'>El título de C</a>" });
    await t.press("End");
    await t.type(" ");
    await t.clip("paste", { "text/plain": "https://d.es" });
    await t.type("!");
    await is(links, "https://a.es/x>https://a.es/x www.b.es>https://www.b.es web>https://c.es https://d.es>https://d.es");
    await t.scriptIs("*Uno\nmira https://a.es/x y\no www.b.es.\nla web https://d.es!");
    await is(async () => (await drawn()).split(" ").length, 4);
  },
  async "the panel changes the address, the text, goes to a slide and takes it away"() {
    await t.press("Control+m");
    await t.type("Dos");
    await t.press("Control+m");
    await t.type("Tres");
    await page.click(".link:text-is('web')");
    await t.press("Control+Shift+k");
    await page.waitForSelector(".fx-link");
    assert.equal(await page.inputValue(".fx-link input >> nth=1"), "https://c.es");
    assert.equal(await page.inputValue(".fx-link input >> nth=0"), "web");
    await shoot("enlace");
    await t.type("tres");
    await shoot("enlace-diapositiva");
    await t.press("ArrowDown", "Enter");
    await is(async () => /web>#\d+/.test(await links()), true);
    // The caret is after it, and what is typed is not part of it.
    await t.type("s");
    await t.scriptIs("*Uno\nmira https://a.es/x y\no www.b.es.\nla webs https://d.es!\n\nDos\n\nTres");
    await page.click(".link:text-is('www.b.es')");
    await page.click("[data-command='text.link']");
    await page.fill(".fx-link input >> nth=0", "la página de B");
    await page.fill(".fx-link input >> nth=1", "b.es/otra");
    await page.click(".fx-link [type=submit]");
    await t.scriptIs("*Uno\nmira https://a.es/x y\no la página de B.\nla webs https://d.es!\n\nDos\n\nTres");
    await is(async () => (await links()).includes("la página de B>https://b.es/otra"), true);
    await page.click(".link:text-is('https://d.es')");
    await t.press("Control+Shift+k");
    await page.fill(".fx-link input >> nth=1", "javascript:alert(1)");
    assert.equal(await page.isDisabled(".fx-link [type=submit]"), true);
    await page.click(".fx-link .fx-actions button >> nth=0");
    await is(async () => (await links()).includes("d.es"), false);
    await t.scriptIs("*Uno\nmira https://a.es/x y\no la página de B.\nla webs https://d.es!\n\nDos\n\nTres");
  },
  async "with Ctrl it goes there"() {
    await page.click(".link:text-is('la página de B')", { modifiers: ["Control"] });
    await is(opened, "https://b.es/otra");
    await page.hover(".link:text-is('web')");
    await page.waitForFunction(() => document.querySelector("[data-tip].link:hover")?.dataset.tip === "Diapositiva 3, Tres");
    await page.waitForTimeout(700);
    if (shots) await page.screenshot({ path: path.join(shots, "enlace-aviso.png") });
    await page.click(".link:text-is('web')", { modifiers: ["Control"] });
    await t.type("!");
    await is(async () => (await t.script()).endsWith("*Tres!"), true);
  },
  async "copied and pasted, here and in another deck"() {
    await page.click(".link:text-is('web')");
    await t.press("Home", "Shift+End");
    const data = await t.clip("copy");
    assert.match(data["text/html"], /<a href="#\d+" data-jump="\d+">web<\/a>/);
    await page.click(".ti:text-is('Dos')");
    await t.press("End", "Enter");
    await t.clip("paste", data);
    await is(async () => (await links()).match(/web>#/g).length, 2);
    await t.press("Control+n");
    await t.clip("paste", data);
    await t.scriptIs("*la webs https://d.es!");
    await is(links, "");
    await t.press("Control+z", "Control+w");
    await page.waitForSelector(".link");
  },
  async "presenting, a link goes where it says and the rest goes on"() {
    await page.click(".ti:text-is('Uno')");
    await t.press("F5");
    const slide = () => page.getAttribute(".present", "data-at");
    await is(slide, "1");
    await page.waitForSelector(".present [data-link]");
    await page.click(".present [data-link^='https://b.es']");
    await is(opened, "https://b.es/otra");
    assert.equal(await slide(), "1");
    await page.click(".present [data-link^='#']");
    await is(slide, "3");
    await t.press("Home");
    await is(slide, "1");
    await page.mouse.click(1300, 850);
    await is(slide, "2");
    await t.press("Escape");
  },
}, t);
await p.clean();
process.exit(failed);
