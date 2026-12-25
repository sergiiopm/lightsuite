/**
 * Types with something selected that has no text, in the real app, and looks in the saved file:
 *
 *   node src-tauri/tests/app/selected.mjs   from apps/doclight, with the builds of shell.mjs
 *
 * What Word does with each key is in tests/editor/word/objects.json, and the whole table in tests/layout/selected-objects.test.ts.
 */
import assert from "node:assert/strict";
import { copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { check, open, readDocx, zip } from "./document.mjs";
import { corpus, until } from "./harness.mjs";

const t = await open();
const { page } = t;
const VIEW = ".scroll:not(.is-hidden) .dl-stage > .ProseMirror";
const OBJECT = /<c:chart |<dgm:relIds |<o:OLEObject |<w:altChunk /g;
const count = ({ document }) => (document.replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, "").match(OBJECT) ?? []).length;
/** The parts that objects bring, with their bytes. */
const partsOf = (docx) => [...docx.parts].filter(([name]) => /^word\/(?:charts|diagrams|embeddings|media|chunk)/.test(name)).map(([name, data]) => `${name} ${data.length}`).sort();

async function openFile(name) {
  await t.press("Control+o");
  await t.answer(t.at.file(`${name}.docx`));
  await until(async () => (await t.tab()) === name, `${name} is not open`);
}
async function select(selector) {
  const box = page.locator(`${VIEW} ${selector}`).first();
  await box.evaluate((item) => item.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  await box.click();
  await page.waitForTimeout(100);
}
async function undoAll() {
  const undo = page.locator(".tab[aria-selected=true] .tab-dot");
  for (let time = 0; time < 12 && await undo.count(); time += 1) await t.press("Control+z");
}

/** The object `selector` of a file: nothing that is typed is lost, no object goes by typing, and undo brings everything back. */
const survives = (name, selector) => async () => {
  await openFile(name);
  const file = t.at.file(`${name}.docx`);
  const source = await readDocx(file);
  assert(count(source) > 0, "the file has no object");

  await select(selector);
  await t.type("q1z");
  await select(selector);
  await t.press("Enter");
  await t.type("q2z");
  const typed = await t.save(file);
  assert.deepEqual(["q1z", "q2z"].map((word) => typed.document.split(word).length - 1), [1, 1], "a word is missing");
  // Before the object, as in Word.
  assert(typed.document.indexOf("q2z") < typed.document.search(OBJECT), "it went after the object");
  assert.equal(count(typed), count(source));

  for (const key of ["Delete", "Backspace"]) {
    await select(selector);
    await t.press(key);
    await until(async () => (await page.locator(".tab[aria-selected=true] .tab-dot").count()) > 0, `${key} did nothing`);
    await undoAll();
    await t.type("k");
    const back = await t.save(file);
    assert.equal(count(back), count(source), `${key} and undo`);
    assert.deepEqual(partsOf(back), partsOf(source), `${key} and undo, the parts`);
  }
  assert.deepEqual(t.errors, []);
};

for (const name of ["36-smartart-en", "37-charts-es", "38-ole-en"]) await copyFile(path.join(corpus, `${name}.docx`), t.at.file(`${name}.docx`));
// Another document inside this one, which Word would read when it opens it.
const { parts } = await readDocx(path.join(corpus, "01-runs-es.docx"));
const change = (name, from, to) => parts.set(name, Buffer.from(parts.get(name).toString("utf8").replace(from, to)));
change("word/document.xml", /<w:body>/, '<w:body><w:p><w:r><w:t>first</w:t></w:r></w:p><w:altChunk xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdChunk"/>');
change("word/_rels/document.xml.rels", "</Relationships>", '<Relationship Id="rIdChunk" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/></Relationships>');
change("[Content_Types].xml", /(<Types[^>]*>)/, '$1<Default Extension="html" ContentType="text/html"/>');
parts.set("word/chunk.html", Buffer.from("<html><body>inside</body></html>"));
await writeFile(t.at.file("bloque.docx"), zip(Object.fromEntries(parts)));

await check("selected", {
  "a chart": survives("37-charts-es", ".dl-raw-object"),
  "a diagram": survives("36-smartart-en", ".dl-raw-object"),
  "an embedded file": survives("38-ole-en", ".dl-raw-object"),
  "a whole block": survives("bloque", ".dl-raw-block"),
}, t);
