/**
 * Charts and diagrams drawn in the real app: how long they take, where they are, and that nothing of them goes to the file:
 *
 *   node src-tauri/tests/app/drawings.mjs --debug   from apps/doclight, with `npx tauri build --debug --no-bundle`
 */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { check, open, readDocx, zip } from "./document.mjs";
import { corpus, until } from "./harness.mjs";

const t = await open();
const { page } = t;
const VIEW = ".scroll:not(.is-hidden) .dl-stage > .ProseMirror";
const count = (selector, where = VIEW) => page.locator(`${where} ${selector}`).count();

/** The first chart of file 37 so many times. Each one is another object. */
async function charts(name, times) {
  const source = await readDocx(path.join(corpus, "37-charts-es.docx"));
  const paragraph = source.paragraphs.find(({ xml }) => xml.includes("<c:chart ")).xml;
  const body = Array.from({ length: times }, (_, index) => paragraph.replace(/(<wp:docPr [^>]*?id=")\d+/, `$1${100 + index}`).replace(/ w14:paraId="[^"]*"/, "")).join("");
  const parts = Object.fromEntries(source.parts);
  parts["word/document.xml"] = source.document.replace(/<w:body>.*(?=<w:sectPr\b)/s, `<w:body><w:p><w:r><w:t>Primero</w:t></w:r></w:p>${body}`);
  await writeFile(t.at.file(`${name}.docx`), zip(parts));
}
async function openFile(name) {
  await t.press("Control+o");
  await t.answer(t.at.file(`${name}.docx`));
  await until(async () => (await t.tab()) === name, `${name} is not open`);
}
/** Milliseconds from each key to the next paint, the one in the middle. */
const typing = () => page.evaluate(async () => {
  const times = [];
  for (let index = 0; index < 25; index += 1) {
    const start = performance.now();
    document.execCommand("insertText", false, "x");
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[12];
});

await charts("treinta", 30);
await charts("uno", 1);

await check("drawings", {
  async "a watermark is painted once, although the page has the header twice"() {
    await writeFile(t.at.file("borrador.docx"), await readFile(path.join(corpus, "41-dropcap-frames-es.docx")));
    await openFile("borrador");
    await until(async () => await count(".dl-drawn", ".scroll:not(.is-hidden)") === 2, "the watermark is not drawn");
    const seen = await page.evaluate(() => [...document.querySelectorAll(".scroll:not(.is-hidden) .dl-drawn")]
      .map((host) => getComputedStyle(host.shadowRoot.querySelector(".dl-in")).visibility));
    assert.deepEqual(seen.sort(), ["hidden", "visible"]);
  },
  async "thirty charts come in a moment, and writing takes the same"() {
    await openFile("uno");
    await until(async () => await count(".dl-drawn") === 1, "the chart is not drawn");
    await t.click("Primero");
    const one = await typing();
    await openFile("treinta");
    const begin = Date.now();
    await until(async () => await count(".dl-drawn") === 30, "the charts are not drawn");
    console.log(`  30 charts, ${Date.now() - begin} ms after the text`);
    await t.click("Primero");
    const many = await typing();
    console.log(`  a key, ${one.toFixed(1)} ms with one and ${many.toFixed(1)} ms with thirty`);
    assert(many < one * 1.5 + 8, "writing is slower");
  },
  async "those of another tab are not seen through this one"() {
    const seen = await page.locator(".scroll.is-hidden .dl-drawn").evaluateAll((hosts) => hosts.map((host) =>
      [...host.shadowRoot.querySelectorAll("*")].some((item) => item.checkVisibility({ visibilityProperty: true }))));
    assert(seen.length && !seen.includes(true), `${seen}`);
  },
  async "one is the size of its box at any zoom"() {
    const fits = () => page.locator(`${VIEW} .dl-drawn`).first().evaluate((host) => {
      const [box, inside] = [host, host.shadowRoot.querySelector("svg")].map((item) => item.getBoundingClientRect());
      return Math.round(box.width) > 100 && Math.abs(box.width - inside.width) < 1.5 && Math.abs(box.left - inside.left) < 1.5;
    });
    assert(await fits());
    for (const key of ["Control+Shift+ArrowRight", "Control++", "Control++"]) await t.press(key);
    await page.waitForTimeout(300);
    assert(await fits());
    await t.press("Control+0");
  },
  async "deleted, undone and redone"() {
    await page.locator(`${VIEW} .dl-drawn`).first().click();
    await t.press("Delete");
    await until(async () => await count(".dl-drawn") === 29, "it is still there");
    await t.press("Control+z");
    await until(async () => await count(".dl-drawn") === 30, "it did not come back");
    await t.press("Control+y");
    await until(async () => await count(".dl-drawn") === 29, "it did not go");
    await t.press("Control+z");
  },
  async "in a header and in a note"() {
    await openFile("uno");
    await page.locator(`${VIEW} .dl-drawn`).first().click();
    const clipboard = (type, where) => page.evaluate(([name, selector]) => {
      if (name === "copy") window.copied = new DataTransfer();
      document.querySelector(selector).dispatchEvent(new ClipboardEvent(name, { clipboardData: window.copied, bubbles: true, cancelable: true }));
    }, [type, where]);
    await clipboard("copy", VIEW);
    const story = ".dl-story-editor .ProseMirror";
    await t.press("ArrowLeft");
    await t.command("Insertar encabezado");
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await clipboard("paste", story);
    await until(async () => await count(".dl-drawn", story) === 1, "it is not in the open header");
    await t.press("Escape");
    await until(async () => await page.locator(".scroll:not(.is-hidden) .dl-story:not(.dl-story-editor) .dl-drawn").count() >= 1, "it is not in the header of the page");
    await t.click("xxxxx");
    await t.press("Control+Alt+o");
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await clipboard("paste", story);
    await until(async () => await count(".dl-drawn", story) === 1, "it is not in the open note");
    await t.press("Escape");
  },
  async "a box that Word fits to its text grows with it, and undone the file is the one that was"() {
    const source = await readDocx(path.join(corpus, "35-shapes-es.docx"));
    const at = source.document.indexOf("<wps:bodyPr", source.document.indexOf("con dos párrafos"));
    const parts = Object.fromEntries(source.parts);
    parts["word/document.xml"] = source.document.slice(0, at) + source.document.slice(at).replace("<a:noAutofit/>", "<a:spAutoFit/>");
    const file = t.at.file("ajustado.docx");
    await writeFile(file, zip(parts));
    await openFile("ajustado");
    const box = page.locator(`${VIEW} .dl-textbox`, { hasText: "con dos párrafos" });
    const size = () => box.evaluate((text) => ({ height: text.offsetHeight, left: text.scrollHeight - text.clientHeight, top: text.scrollTop }));
    const before = await size();
    await box.locator("p").last().click();
    await t.press("End");
    for (let index = 1; index <= 6; index += 1) {
      await t.press("Enter");
      await t.type(`Más ${index}`);
    }
    const after = await size();
    assert(after.height > before.height + 60 && after.left <= 1 && after.top === 0, JSON.stringify([before, after]));
    const { document } = await t.save(file);
    const saved = document.slice(document.lastIndexOf("<wp:anchor", document.indexOf("Más 6")), document.indexOf("Más 6"));
    const heights = [/<wp:extent cx="\d+" cy="(\d+)"/, /<a:ext cx="\d+" cy="(\d+)"/].map((tag) => Number(tag.exec(saved)[1]));
    assert(heights[0] === heights[1] && Math.abs(heights[0] / 9525 - after.height) < 1, `${heights} and ${after.height}`);
    for (let index = 0; index < 40 && (await box.textContent()).includes("Más"); index += 1) await t.press("Control+z");
    assert.equal((await t.save(file)).document, parts["word/document.xml"]);
  },
  async "nothing of the drawings goes to the file"() {
    const source = await readDocx(t.at.file("uno.docx"));
    const docx = await t.save(t.at.file("uno.docx"));
    assert(!/svg|dl-|data-lacks/.test(docx.document));
    const chart = /<c:chart [^>]*>/;
    assert.equal(chart.exec(docx.document)[0].replace(/r:id="[^"]*"/, ""), chart.exec(source.document)[0].replace(/r:id="[^"]*"/, ""));
    assert.deepEqual(t.errors, []);
  },
}, t);
