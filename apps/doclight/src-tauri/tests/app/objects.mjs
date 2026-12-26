/**
 * Charts, diagrams, embedded files and old drawings that go to another document, in the real app:
 *
 *   node src-tauri/tests/app/objects.mjs   from apps/doclight, with the builds of shell.mjs
 *
 * With `DOCLIGHT_SAVED`, a folder, it keeps what it saves, to open it in Word.
 */
import assert from "node:assert/strict";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { check, open, readDocx, textOf } from "./document.mjs";
import { corpus, until } from "./harness.mjs";

const t = await open();
const { page } = t;
const FILES = ["35-shapes-es", "36-smartart-en", "37-charts-es", "38-ole-en", "51-proposal-en"];
const notice = () => page.locator(".notice").allTextContents().then((all) => all.join(" "));

async function openFile(name) {
  const file = t.at.file(`${name}.docx`);
  await copyFile(path.join(corpus, `${name}.docx`), file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tab()) === name, `${name} is not open`);
}
/** The clipboard of the person is not touched: the page gets its own. */
const clipboard = (type, where = ".scroll:not(.is-hidden) .dl-stage > .ProseMirror") => page.evaluate(([name, selector]) => {
  if (name === "copy") window.copied = new DataTransfer();
  document.querySelector(selector).dispatchEvent(new ClipboardEvent(name, { clipboardData: window.copied, bubbles: true, cancelable: true }));
}, [type, where]);
async function copyAll() {
  await t.text.click();
  await until(async () => {
    await t.press("Control+a");
    await page.waitForTimeout(300);
    await clipboard("copy");
    return page.evaluate(() => /"type":"(?:raw|shape)/.test(window.copied.getData("application/x-doclight+json")));
  }, "nothing was copied");
}
/** What the text shows: the objects kept as they came, the shapes and the pictures. */
const shown = () => t.text.evaluate((root) => root.querySelectorAll(".dl-raw-object, .dl-drawn, .dl-shape, .dl-image").length);
async function newDocument() {
  const before = await page.locator("[role=tab]").count();
  await t.press("Control+n");
  await until(async () => await page.locator("[role=tab]").count() > before && (await t.text.textContent()).trim() === "", "no new document");
}
async function paste(where) {
  const before = await page.evaluate(() => document.querySelector(".scroll:not(.is-hidden)").innerHTML.length);
  await clipboard("paste", where);
  await until(() => page.evaluate((size) => document.querySelector(".scroll:not(.is-hidden)").innerHTML.length !== size, before), "nothing was pasted");
  await page.waitForTimeout(300);
}

/** The objects of a file by kind, once it is sure that each one has all its parts, and only its own. */
function objects(docx, story = "document") {
  const seen = new Set();
  const follow = (part) => {
    const folder = part.slice(0, part.lastIndexOf("/") + 1);
    for (const [, id, target] of docx.xml(`${folder}_rels/${part.slice(folder.length)}.rels`).matchAll(/<Relationship (?=[^>]*Id="([^"]+)")(?=[^>]*Target="([^"]+)")(?![^>]*TargetMode="External")/g)) {
      const name = new URL(target, `http://x/${part}`).pathname.slice(1);
      assert(docx.parts.has(name), `${id} of ${part} leads to ${name}, which is not in the file`);
      if (!seen.has(name)) follow((seen.add(name), name));
    }
  };
  follow("word/document.xml");
  const lost = docx.named(/^word\/(?:charts|diagrams|embeddings|media)\/[^_]/).filter((name) => !seen.has(name));
  assert.deepEqual(lost, [], "nothing leads to them");
  const xml = docx.xml(`word/${story}.xml`);
  for (const attribute of ["r:dm", "r:lo", "r:cs", "r:qs"]) {
    const ids = [...xml.matchAll(new RegExp(` ${attribute}="([^"]+)"`, "g"))].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length, "two diagrams share a part");
  }
  const charts = [...xml.matchAll(/<c:chart [^>]*r:id="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(charts).size, charts.length, "two charts share a part");
  const drawn = [...xml.matchAll(/ ShapeID="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(drawn).size, drawn.length, "Word leaves the second object without its file");
  // What Word 2007 would show in the place of a shape is not one more object.
  const main = xml.replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, "");
  const count = (pattern) => (main.match(pattern) ?? []).length;
  return {
    charts: charts.length, diagrams: count(/<dgm:relIds /g), embedded: count(/<o:OLEObject /g), pictures: count(/<pic:pic\b/g), shapes: count(/<wps:wsp\b/g),
    old: count(/<w:pict\b/g), // Two objects may share an embedded file, but not the workbook of a chart.
    parts: docx.named(/^word\/(?:charts|diagrams|embeddings)\/(?!_|oleObject|Embedded)/).length,
  };
}
const twice = (counts) => Object.fromEntries(Object.entries(counts).map(([kind, count]) => [kind, count * 2]));
async function save(name, isNew = true, kept = name) {
  const file = t.at.file(`${name}.docx`);
  const docx = await t.save(file, isNew);
  if (process.env.DOCLIGHT_SAVED) await copyFile(file, path.join(process.env.DOCLIGHT_SAVED, `${kept}.docx`));
  return docx;
}

const whole = (name) => async () => {
  await openFile(name);
  const source = objects(await readDocx(t.at.file(`${name}.docx`)));
  await copyAll();
  await t.press("Control+w");
  await until(async () => (await t.tab()) !== name, "it did not close");
  await newDocument();
  await paste();
  const here = await shown();
  assert(here > 0, "no object is on the page");
  assert.deepEqual(objects(await save(`${name}-once`)), source);
  await t.press("Control+End");
  await paste();
  assert.equal(await shown(), here * 2);
  assert.deepEqual(objects(await save(`${name}-once`, false, `${name}-twice`)), twice(source));
  await t.press("Control+z");
  await until(async () => (await shown()) === here, "it did not undo");
  assert.deepEqual(objects(await save(`${name}-once`, false)), source);
  await t.press("Control+y");
  await until(async () => (await shown()) === here * 2, "it did not redo");
  assert.deepEqual(objects(await save(`${name}-once`, false, `${name}-redone`)), twice(source));
  assert.doesNotMatch(await notice(), /no se ha(?:n)? pegado/);
};

await check("objects", {
  ...Object.fromEntries(FILES.map((name) => [`${name} goes whole, once and twice, with its document closed`, whole(name)])),
  async "between two open documents, with parts of the same name"() {
    await openFile("37-charts-es");
    await copyAll();
    await openFile("51-proposal-en");
    const own = objects(await readDocx(t.at.file("51-proposal-en.docx")));
    await t.text.click();
    await t.press("Control+End");
    await page.waitForTimeout(300);
    await paste();
    const all = objects(await save("51-proposal-en", false));
    assert.deepEqual([all.charts, all.parts], [own.charts + 2, own.parts + 4]);
  },
  async "to a header and to a note"() {
    await newDocument();
    await t.type("Uno");
    await t.command("Insertar encabezado");
    const story = ".dl-story-editor .ProseMirror";
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await paste(story);
    await t.press("Escape");
    await t.press("Control+Alt+o");
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await paste(story);
    await t.press("Escape");
    const docx = await save("encabezado");
    const [header] = docx.named(/^word\/header\d*\.xml$/);
    assert.equal(objects(docx, header.slice(5, -4)).charts, 2);
    assert.equal(objects(docx, "footnotes").charts, 2);
  },
  async "what cannot come is not on the page either, and a notice says it"() {
    await newDocument();
    // As if it had been copied before the app was opened.
    await page.evaluate(() => {
      const type = "application/x-doclight+json";
      window.copied.setData(type, JSON.stringify({ ...JSON.parse(window.copied.getData(type)), documentId: "other-1" }));
    });
    await paste();
    assert.equal(await shown(), 0);
    assert.match(await notice(), /2 objetos no se han pegado/);
    assert.equal(objects(await save("nada")).charts, 0);
  },
  async "comments, with their replies, author, date and state"() {
    const name = "30-comments-threads-en";
    await openFile(name);
    const threads = (docx) => {
      const ids = [...docx.document.matchAll(/<w:commentReference [^>]*w:id="([^"]+)"/g)].map(([, id]) => id);
      const state = new Map([...docx.xml("word/commentsExtended.xml").matchAll(/<w15:commentEx [^>]*>/g)].map(([one]) =>
        [/paraId="([^"]+)"/.exec(one)[1], [/paraIdParent="([^"]+)"/.exec(one)?.[1], /done="1"/.test(one)]]));
      const all = [...docx.xml("word/comments.xml").matchAll(/<w:comment ([^>]*)>(.*?)<\/w:comment>/gs)].map(([, attributes, body]) => {
        const read = (key) => new RegExp(`w:${key}="([^"]*)"`).exec(attributes)?.[1];
        const paragraph = [...body.matchAll(/w14:paraId="([^"]+)"/g)].at(-1)?.[1];
        return { id: read("id"), author: read("author"), date: read("date"), text: textOf(body), paragraph };
      });
      const [byId, byParagraph] = [new Map(all.map((one) => [one.id, one])), new Map(all.map((one) => [one.paragraph, one]))];
      return ids.map((id) => {
        const { author, date, text, paragraph } = byId.get(id);
        const [parent, done] = state.get(paragraph) ?? [];
        return [author, date, text, byParagraph.get(parent)?.text ?? null, Boolean(done)];
      });
    };
    const source = threads(await readDocx(t.at.file(`${name}.docx`)));
    assert(source.some(([, , , parent]) => parent) && source.some((one) => one[4]), "the file has no replies or nothing solved");
    await t.text.click();
    await until(async () => {
      await t.press("Control+a");
      await page.waitForTimeout(300);
      await clipboard("copy");
      return page.evaluate(() => /"type":"comment"/.test(window.copied.getData("application/x-doclight+json")));
    }, "nothing was copied");
    await newDocument();
    await paste();
    const sorted = (list) => list.map((one) => JSON.stringify(one)).sort();
    assert.deepEqual(sorted(threads(await save("comentarios"))), sorted(source));
    await t.press("Control+End");
    await paste();
    assert.deepEqual(sorted(threads(await save("comentarios", false, "comentarios-twice"))), sorted([...source, ...source]));
    await t.command("Insertar encabezado");
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await paste(".dl-story-editor .ProseMirror");
    await until(async () => /comentarios no se han pegado/.test(await notice()), "nothing says that the comments stayed out");
    await t.press("Escape");
  },
}, t);
