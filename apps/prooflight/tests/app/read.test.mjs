/** Opening and reading: pages, zoom, the line, the search, copying, links and printing. */
import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf } from "./pdf.mjs";

const at = await place();
const long = at.file("Long.pdf");
const heads = [["First part", 0], ["A detail", 3, 1], ["Second part", 12], ["Third part", 25]];
const pages = lines(40);
pages[7].push("The deadline is here", "and it goes on");
pages[30].push("Another DEADLINE");
await writeFile(long, pdf(pages, { heads, links: [[0, [40, 200, 200, 220], 20], [0, [40, 160, 200, 180], "https://example.org/x"]] }));
const side = at.file("Side.pdf");
await writeFile(side, pdf(lines(3, "Side"), { turn: 90 }));

const top = (t) => t.page.evaluate(() => document.querySelector(".pages > .scroll").scrollTop);
/** Drags over the paper, from one point of the page being read to another, in points of the page. */
const drag = (t, from, to, count = 1) => t.page.evaluate(async ([a, b, times]) => {
  const page = document.querySelector(".leaf[data-now] .page").getBoundingClientRect();
  const scroll = document.querySelector(".pages > .scroll");
  const scale = page.width / 300;
  const at = ([x, y]) => ({ clientX: page.left + x * scale, clientY: page.top + y * scale, bubbles: true, pointerId: 1, button: 0, buttons: 1, isPrimary: true });
  scroll.setPointerCapture = () => {};
  const target = document.querySelector(".leaf[data-now] .page");
  for (let time = 0; time < times; time++) target.dispatchEvent(new PointerEvent("pointerdown", at(a)));
  if (b) for (let step = 1; step <= 4; step++) scroll.dispatchEvent(new PointerEvent("pointermove", at([a[0] + (b[0] - a[0]) * step / 4, a[1] + (b[1] - a[1]) * step / 4])));
  scroll.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: false, pointerId: 1 }));
}, [from, to, count]);

const failed = await run("read", {
  async "a file opens, is drawn and says its pages"(t) {
    await t.drawn();
    await t.tabsAre("*Long");
    await t.statusIs("Página 1 de 40");
    const drawn = await t.page.evaluate(() => { const image = document.querySelector(".leaf[data-now] .picture"); return [image.naturalWidth, Math.round(image.getBoundingClientRect().width * devicePixelRatio)]; });
    assert.equal(drawn[0], drawn[1], "drawn with the pixels of the window");
    const names = await t.page.evaluate(() => [...document.querySelectorAll(".labels button span")].map((node) => node.textContent));
    assert.deepEqual(names, ["First part", "A detail", "Second part", "Third part"]);
  },
  async "the keys move the page, and the line and the box go to any one"(t) {
    await t.page.focus(".pages > .scroll");
    await t.press("PageDown", "PageDown");
    assert(await top(t) > 500);
    await t.press("Control+End");
    await t.statusIs("Página 40 de 40");
    await t.press("Control+Home");
    await t.statusIs("Página 1 de 40");
    await t.page.click(".labels button:has-text('Second part')");
    await t.statusIs("Página 13 de 40");
    await t.press("Control+g");
    await t.type("31");
    await t.press("Enter");
    await t.statusIs("Página 31 de 40");
    const box = await t.page.locator(".axis").boundingBox();
    await t.page.mouse.click(box.x + 16, box.y + box.height / 2);
    assert.match(await t.status(), /^Página (19|20|21|22) de 40$/);
    await t.drawn();
  },
  async "the size changes and what is read stays"(t) {
    await t.press("Control+g");
    await t.type("8");
    await t.press("Enter");
    for (let time = 0; time < 5; time++) await t.press("Control++");
    await t.statusIs("Página 8 de 40");
    const width = await t.page.evaluate(() => document.querySelector(".leaf").getBoundingClientRect().width);
    await until(() => t.page.evaluate(() => document.querySelector(".leaf[data-now] .near") !== null || document.querySelector(".leaf[data-now] .picture")?.naturalWidth >= document.querySelector(".leaf").getBoundingClientRect().width * devicePixelRatio - 1), "not sharp when it is seen big");
    await t.press("Control+0");
    await t.statusIs("Página 8 de 40");
    assert(await t.page.evaluate(() => document.querySelector(".leaf").getBoundingClientRect().width) < width / 1.9);
  },
  async "a page seen big takes the whole window, and its sharp part grows with it"(t) {
    const seen = () => t.page.evaluate(() => {
      const box = (query) => document.querySelector(query)?.getBoundingClientRect();
      const [page, line, near] = [box(".leaf[data-now] .page"), box(".line"), box(".leaf[data-now] .near")];
      return { left: page.left, right: page.right, line: line.right, window: innerWidth, near: near && [(near.left - page.left) / page.width, near.width / page.width] };
    });
    await t.press("Control++", "Control++");
    const fits = await seen();
    assert(fits.left > fits.line && fits.right < fits.window, `the page is cut while it fits: ${JSON.stringify(fits)}`);
    for (let time = 0; time < 9; time++) await t.press("Control++");
    assert.equal((await seen()).line, 44);
    await until(async () => (await seen()).near, "not sharp when it is seen big");
    await t.page.waitForTimeout(600);
    const before = (await seen()).near;
    // At once, before the next sharp part comes.
    const during = await t.page.evaluate(() => {
      const scroll = document.querySelector(".pages > .scroll");
      const { left, top } = scroll.getBoundingClientRect();
      scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, clientX: left + 500, clientY: top + 300, bubbles: true, cancelable: true }));
      const [page, near] = [".page", ".near"].map((query) => document.querySelector(`.leaf[data-now] ${query}`).getBoundingClientRect());
      return [(near.left - page.left) / page.width, near.width / page.width];
    });
    before.forEach((value, index) => assert(Math.abs(value - during[index]) < 0.002, `the sharp part is out of its place: ${before} and ${during}`));
    await t.press("Control+0");
    await t.statusIs("Página 8 de 40");
  },
  async "words are found in every page, with their sentence"(t) {
    await t.press("Control+f");
    await t.type("deadline");
    await t.says(() => t.page.textContent(".find-count"), "1 de 2");
    await t.statusIs("Página 8 de 40");
    assert.equal(await t.page.evaluate(() => document.querySelectorAll(".hits > .now").length), 1);
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll(".found h4 span")].map((node) => node.textContent)), ["A detail", "Third part"]);
    await t.press("Enter");
    await t.says(() => t.page.textContent(".find-count"), "2 de 2");
    await t.statusIs("Página 31 de 40");
    await t.press("F3");
    await t.says(() => t.page.textContent(".find-count"), "1 de 2");
    await t.page.fill(".find-field", "nowhere");
    await t.says(() => t.page.textContent(".find-count"), "Nada");
    await t.press("Escape");
    assert.equal(await t.page.evaluate(() => document.querySelector(".found")), null);
  },
  async "text is selected and copied"(t) {
    await t.press("Control+g");
    await t.type("8");
    await t.press("Enter");
    await t.statusIs("Página 8 de 40");
    await t.drawn();
    await drag(t, [70, 87], null, 2);
    assert.equal(await t.selected(), "deadline");
    await t.page.waitForSelector("[data-context=text]");
    // Later than a double press lasts.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await drag(t, [70, 87], null, 3);
    assert.equal(await t.selected(), "The deadline is here");
    await drag(t, [38, 87], [250, 107]);
    assert.equal(await t.selected(), "The deadline is here\nand it goes on");
    await t.press("Escape");
    assert.equal(await t.selected(), "");
    await t.press("Control+a");
    await until(async () => (await t.page.evaluate(() => document.querySelectorAll(".selected > i").length)) > 3, "nothing selected");
    await t.press("Escape");
  },
  async "links lead to their page, and outside only through Windows"(t) {
    await t.press("Control+Home");
    await t.page.waitForSelector(".leaf[data-now] .links a");
    await t.page.evaluate(() => document.querySelectorAll(".leaf[data-now] .links a")[1].click());
    await until(async () => (await readFile(path.join(at.data, "opened"), "utf8").catch(() => "")).includes("https://example.org/x"), "the address was not asked for");
    await t.page.evaluate(() => document.querySelector(".leaf[data-now] .links a").click());
    await t.statusIs("Página 21 de 40");
  },
  async "a page that is turned in the file is read as it is seen"(t) {
    await t.ask(`run ${side}`);
    await t.tabsAre("Long | *Side");
    await t.drawn();
    const { width, height } = await t.page.evaluate(() => { const box = document.querySelector(".leaf").getBoundingClientRect(); return { width: box.width, height: box.height }; });
    assert(width > height);
    await t.press("Control+a");
    await until(async () => (await t.selected()).startsWith("Side 1\nThe number 1"), "its text is not there").catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify((await t.selected()).slice(0, 80))}`); });
    // In the page the lines stand, and in the window they lie.
    assert(await t.page.evaluate(() => { const { width, height } = document.querySelector(".selected > i").getBoundingClientRect(); return width > height; }));
    await t.press("Control+Tab");
    await t.tabsAre("*Long | Side");
    await t.statusIs("Página 21 de 40");
  },
  async "it is printed"(t) {
    await t.press("Control+Tab");
    await t.press("Control+p");
    await until(async () => ((await stat(path.join(at.data, "paper.pdf")).catch(() => null))?.size ?? 0) > 1000, "nothing was printed", 30);
    assert.equal((await readFile(path.join(at.data, "paper.pdf"))).subarray(0, 5).toString(), "%PDF-");
  },
}, hands(await at.start([long])));
await at.clean();
process.exit(failed);
