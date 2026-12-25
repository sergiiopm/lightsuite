/** The format of letters and paragraphs from the script of a deck written here. */
import assert from "node:assert/strict";
import { doctor, hands, letters, parts, place, run, until } from "./harness.mjs";

const p = await place();
const file = p.file("guion.pptx");
const PART = "ppt/slides/slide1.xml";
const first = hands(await p.start([]));
await first.page.waitForSelector(".script-page .text");
await first.page.waitForTimeout(300);
await first.type("La plaza");
await first.press("Enter");
await first.type("El mercado de barrio");
await first.press("Enter");
await first.type("Una línea más");
await first.press("Control+s");
await first.answer(file);
await first.clean();
await first.stop();
const heavy = (xml) => xml.replaceAll(/ b="\d"/g, "").replaceAll("<a:defRPr", '<a:defRPr b="1"');
await doctor(file, {
  "ppt/slideMasters/slideMaster1.xml": (xml) => xml.replace(/<p:titleStyle>.*?<\/p:titleStyle>/s, heavy),
  ...Object.fromEntries((await parts(file)).map(([name]) => name).filter((name) => /slideLayout\d+\.xml$/.test(name)).map((name) => [name, (xml) => xml.replace(/type="(?:ctrT|t)itle".*?<\/p:sp>/s, heavy)])),
});
const t = hands(await p.start([file]));
const { page } = t;
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForSelector(".script-page .text");
await until(async () => (await t.script()).includes("La plaza"), "not open");
await page.waitForTimeout(300);
const before = await parts(file);
const save = async () => {
  await page.waitForTimeout(100);
  await t.press("Control+s");
  await t.clean();
};
const xml = async () => Buffer.from((await parts(file)).find(([name]) => name === PART)[1], "latin1").toString("utf8");
const lettersAre = async (expected) => { await save(); assert.equal(await letters(file, PART), expected); };
const same = async () => { await save(); assert.equal(await xml(), Buffer.from(before.find(([name]) => name === PART)[1], "latin1").toString("utf8")); };
const undoAll = async () => { for (let times = 0; times < 60 && !(await page.isDisabled('[data-command="edit.undo"]')); times++) { await t.press("Control+z"); await page.waitForTimeout(40); } };
/** Selects from some words to others of the script. */
const select = async (from, to = from) => {
  await page.evaluate(([from, to]) => {
    const find = (what, end) => {
      for (const block of document.querySelectorAll(".script :is(.ti, .li)")) {
        let at = block.textContent.indexOf(what);
        if (at < 0) continue;
        if (end) at += what.length;
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          if (at <= node.data.length) return [node, at];
          at -= node.data.length;
        }
      }
      throw new Error(`no ${what}`);
    };
    document.querySelector(".script-page .text").focus();
    document.getSelection().setBaseAndExtent(...find(from, false), ...find(to, true));
    document.dispatchEvent(new Event("selectionchange"));
  }, [from, to]);
  await page.waitForTimeout(150);
};
const on = (id) => page.evaluate((id) => document.querySelector(`.bar [data-command="${id}"]`)?.getAttribute("aria-pressed") === "true", id);
const size = () => page.evaluate(() => document.querySelector(".size input")?.value);
const pages = async () => [...(await xml()).matchAll(/<a:p>(<a:pPr.*?(?:\/>(?=<a:[re])|<\/a:pPr>))?/g)].map(([, props]) => props ?? "");

export const failed = await run("dress-script", {
  async "a title that its place makes bold can stop being so"() {
    await select("plaza");
    assert.equal(await on("text.bold"), true);
    await t.press("Control+b");
    await until(async () => !(await on("text.bold")), "still bold");
    await lettersAre('La plaza{b="0"}\nEl mercado de barrio\nUna línea más');
    await t.press("Control+b");
    await until(() => on("text.bold"), "not bold again");
    await undoAll();
    await same();
  },
  async "size, underline and color, and the letters take them along"() {
    await select("mercado");
    const was = Number(await size());
    assert.ok(was > 0);
    await t.press("Control+Shift+>");
    await until(async () => Number(await size()) > was, "not larger");
    const now = Number(await size()) * 100;
    await t.press("Control+u");
    await until(() => on("text.underline"), "no line");
    await page.click('.bar [aria-label^="Color de texto"]');
    await page.click('.ui-pop:popover-open [data-color="accent1"]');
    await until(() => page.evaluate(() => document.activeElement?.closest(".script-page") !== null), "the script does not have the keys");
    assert.equal(await page.evaluate(() => getSelection().toString()), "mercado");
    const LOOK = (await (async () => { await save(); return letters(file, PART); })());
    assert.match(LOOK, new RegExp(`^La plaza\\nEl mercado\\{(?=[^}]*sz="${now}")(?=[^}]*u="sng")[^}]*<a:schemeClr val="accent1"/></a:solidFill>\\} de barrio\\nUna línea más$`));
    // Cut and put in another line.
    await t.press("Control+x");
    await select("más");
    await t.press("End");
    await t.press("Control+v");
    const moved = /mercado(\{[^}]*\})/.exec(LOOK)[1];
    await lettersAre(`La plaza\nEl  de barrio\nUna línea másmercado${moved}`);
    await undoAll();
    await same();
  },
  async "with nothing taken, what is typed next has the look"() {
    await select("barrio");
    await t.press("End");
    await t.press("Control+u");
    await until(() => on("text.underline"), "not chosen");
    await t.type(" vivo");
    await lettersAre('La plaza\nEl mercado de barrio vivo{u="sng"}\nUna línea más');
    await undoAll();
    await same();
  },
  async "a line is aligned, spaced and is a list"() {
    await select("mercado");
    await t.press("Control+r");
    await page.waitForTimeout(200);
    await save();
    const [title, first, second] = await pages();
    assert.match(first, /algn="r"/);
    assert.doesNotMatch(title + second, /algn="r"/);
    await page.click('.bar [data-command="text.numbers"]');
    await until(() => on("text.numbers"), "no numbers");
    await save();
    assert.match((await pages())[1], /algn="r".*buAutoNum/);
    await undoAll();
    await same();
  },
}, t);
await p.clean();
process.exit(failed);
