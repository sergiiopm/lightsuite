/**
 * Rows, sections, notices and the name of the build, in the real app:
 *
 *   node src-tauri/tests/app/beta.mjs   from apps/doclight, with the builds of shell.mjs
 *
 * With `DOCLIGHT_EDITION="Doclight Beta 1.0.0-beta.3"` it wants that name and that version on the window.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { check, open, readDocx, textOf, zip } from "./document.mjs";
import { corpus, until } from "./harness.mjs";

const t = await open();
const { page } = t;
const rows = () => t.text.locator("tr").evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.textContent).join()));
async function openFile(name) {
  const file = t.at.file(name);
  await copyFile(path.join(corpus, name), file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tab()) === name.replace(".docx", ""), `${name} is not open`);
  return file;
}
/** The clipboard of the person is not touched: the page gets its own. */
const clipboard = (type) => page.evaluate((name) => {
  if (name === "copy") window.copied = new DataTransfer();
  document.querySelector(".scroll:not(.is-hidden) .dl-stage > .ProseMirror")
    .dispatchEvent(new ClipboardEvent(name, { clipboardData: window.copied, bubbles: true, cancelable: true }));
}, type);
async function copyAll() {
  await t.text.click();
  await until(async () => {
    await t.press("Control+a");
    return page.evaluate(() => getSelection().toString().length > 200);
  }, "it does not select everything");
  // The editor reads the selection of the page a moment later. A real key makes it read it at once.
  await until(async () => {
    await clipboard("copy");
    return page.evaluate(() => window.copied.types.length > 0);
  }, "nothing was copied");
}
const paste = () => clipboard("paste");
const notice = () => page.locator(".notice").allTextContents().then((all) => all.join(" "));

await check("beta", {
  async "a new row or column gets what is typed next"() {
    await t.command("Insertar tabla");
    for (const text of ["a", "b", "c", "d", "e", "f"]) {
      await t.type(text);
      await t.press("Tab");
    }
    const add = async (at, name, text) => {
      await t.click(at);
      await page.locator(".bar").getByRole("button", { name, exact: true }).click();
      await t.type(text);
    };
    await add("e", "Fila debajo", "uno");
    await add("e", "Fila encima", "dos");
    await add("e", "Columna a la derecha", "tres");
    assert.deepEqual((await rows()).slice(0, 4), ["a,b,tres,c", "dos,,,", "d,e,,f", "uno,,,"]);
  },
  async "a whole document brings its sections, headers and one style of each"() {
    await openFile("21-sections-es.docx");
    await copyAll();
    await t.press("Control+n");
    await until(async () => /Documento/.test(await t.tab()), "no new document");
    await t.type("Antes");
    await t.press("Enter");
    await paste();
    await page.waitForTimeout(500);
    const saved = await t.save(t.at.file("pegado.docx"), true);
    const wide = (xml) => [...xml.matchAll(/<w:sectPr.*?<\/w:sectPr>/gs)].map(([one]) => /w:orient="landscape"/.test(one));
    const source = await readDocx(t.at.file("21-sections-es.docx"));
    // The last one is that of the document it is pasted in.
    assert.deepEqual(wide(saved.document).slice(0, -1), wide(source.document).slice(0, -1));
    assert(wide(saved.document).includes(true));
    assert(textOf(saved.document).startsWith("Antes"));
  },
  async "over the end of a section, the next one keeps its page and its footer"() {
    const target = await openFile("21-sections-es.docx");
    const { document } = await readDocx(target);
    const last = document.match(/<w:sectPr.*?<\/w:sectPr>/gs).at(-1);
    await copyAll();
    await paste();
    await page.waitForTimeout(500);
    const saved = await t.save(target);
    assert.equal(saved.document.match(/<w:sectPr.*?<\/w:sectPr>/gs).length, document.match(/<w:sectPr.*?<\/w:sectPr>/gs).length);
    const margins = (xml) => /<w:pgSz[^>]*>|<w:pgMar[^>]*>/.exec(xml)[0];
    assert.equal(margins(saved.document.match(/<w:sectPr.*?<\/w:sectPr>/gs).at(-1)), margins(last));
  },
  async "what is typed while a file is loaded again goes to it"() {
    const file = t.at.file("21-sections-es.docx");
    await t.press("Control+Home");
    await page.waitForTimeout(300);
    await copyFile(path.join(corpus, "21-sections-es.docx"), file);
    const again = page.locator(".notice").getByRole("button", { name: "Volver a cargar" });
    await again.waitFor({ timeout: 20_000 });
    const shown = () => page.locator(".scroll:not(.is-hidden)").getAttribute("data-document");
    const old = await shown();
    await again.click();
    await page.keyboard.type("Nadah");
    await t.press("Backspace");
    await until(async () => (await shown()) !== old, "it was not loaded again");
    await until(async () => /Nada(?!h)/.test(await t.text.textContent()), "what was typed is lost");
  },
  async "the cursor stays in its words when another program writes before them"() {
    const file = await openFile("12-tables-basic-en.docx");
    const saved = await readDocx(file);
    const { text } = saved.paragraphs.find((one) => one.text.length > 40);
    const words = text.slice(12, 24);
    const added = '<w:p><w:r><w:t>Another program wrote this line.</w:t></w:r></w:p>';
    const parts = { ...Object.fromEntries(saved.parts), "word/document.xml": saved.document.replace("<w:body>", `<w:body>${added}${added}`) };
    await t.click(words);
    await writeFile(file, zip(parts));
    const again = page.locator(".notice").getByRole("button", { name: "Volver a cargar" });
    await again.waitFor({ timeout: 20_000 });
    await again.click();
    await until(async () => /Another program/.test(await t.text.textContent()), "it was not loaded again");
    await page.waitForTimeout(500);
    await t.type("QQ");
    // The click goes in the middle of the words.
    const middle = 12 + Math.floor(words.length / 2);
    const all = await t.text.textContent();
    assert(all.includes(`${text.slice(0, middle)}QQ${text.slice(middle)}`), all.slice(0, 400));
    await t.press("Control+z");
  },
  async "cells are joined and split with changes tracked"() {
    await t.press("Control+n");
    await until(async () => /Documento/.test(await t.tab()), "no new document");
    await t.command("Insertar tabla");
    for (const text of ["a1", "b1", "c1", "a2", "b2", "c2", "a3", "b3"]) {
      await t.type(text);
      await t.press("Tab");
    }
    await t.type("c3");
    await t.command("Sugerir cambios");
    const cell = async (text) => {
      const box = await t.text.locator("td", { hasText: text }).first().boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const drag = async (from, to) => {
      await page.mouse.move(...await cell(from));
      await page.mouse.down();
      await page.mouse.move(...await cell(to), { steps: 8 });
      await page.mouse.up();
    };
    const spans = () => t.text.locator("tr").evaluateAll((all) => all.map((row) => [...row.cells].map((one) => `${one.innerText.trim().replace(/\s+/g, "/")}${one.colSpan > 1 ? ` x${one.colSpan}` : ""}`).join(" | ")));
    const kept = async (name) => {
      const docx = await t.save(t.at.file("celdas.docx"), !existsSync(t.at.file("celdas.docx")));
      if (process.env.DOCLIGHT_SAVED) await copyFile(t.at.file("celdas.docx"), path.join(process.env.DOCLIGHT_SAVED, `${name}.docx`));
      return docx;
    };
    await drag("a1", "b1");
    await t.command("Combinar celdas");
    assert.deepEqual(await spans(), ["a1/b1 x2 | c1", "a2 | b2 | c2", "a3 | b3 | c3"]);
    const { document } = await kept("cells-joined");
    // As Word: it is not a change that can be taken back.
    assert.doesNotMatch(document, /<w:(?:ins|del|cellIns|cellDel|cellMerge)\b/);
    await t.press("Control+z");
    assert.deepEqual(await spans(), ["a1 | b1 | c1", "a2 | b2 | c2", "a3 | b3 | c3"]);
    await t.press("Control+y");
    await t.click("a2");
    await page.locator(".bar").getByRole("button", { name: "Fila debajo", exact: true }).click();
    await t.type("new");
    await t.click("a3");
    await page.locator(".bar").getByRole("button", { name: "Columna a la derecha", exact: true }).click();
    await kept("cells-row-column");
  },
  async "the styles of the contents are not there twice"() {
    await openFile("25-toc-es.docx");
    await copyAll();
    await t.press("Control+n");
    await until(async () => /Documento/.test(await t.tab()), "no new document");
    await t.press("Control+Alt+1");
    await t.type("Un apartado");
    await t.press("Enter");
    await t.command("tabla de contenido");
    await page.locator("dialog[open] button[type=submit]").click();
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    await t.press("Control+End");
    await paste();
    await page.waitForTimeout(500);
    const names = [...(await t.save(t.at.file("indice.docx"), true)).xml("word/styles.xml").matchAll(/<w:name w:val="([^"]+)"/g)].map(([, name]) => name.toLowerCase());
    assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);
  },
  async "says what a document has, and what can be done with it"() {
    await openFile("39-content-controls-es.docx");
    await page.locator(".notice").waitFor();
    assert.match(await notice(), /controles? de contenido\. Aquí puedes cambiar su texto/);
    assert.doesNotMatch(await notice(), /control[^.]*\. Doclight lo conserva al guardar, pero no lo edita/);
    await openFile("41-dropcap-frames-es.docx");
    await until(async () => /una marca de agua/.test(await notice()), await notice());
    assert.doesNotMatch(await notice(), /elementos? especial/);
  },
  async "the notice covers nothing and leaves the keys in the text"() {
    await page.setViewportSize({ width: 820, height: 600 });
    await t.press("Control+End");
    await page.waitForTimeout(300);
    const [paper, strip] = await Promise.all([page.locator(".canvas-documents").boundingBox(), page.locator(".notices").boundingBox()]);
    assert(paper.y + paper.height <= strip.y + 0.5);
    await page.locator(".notice p").first().click();
    await t.type("sigo");
    assert.match(await t.text.textContent(), /sigo/);
  },
  async "the window says which build it is"() {
    const [, name, version] = /^(Doclight(?: \D+)?) (\S+)$/.exec(process.env.DOCLIGHT_EDITION ?? "Doclight 0.2.6");
    const windows = await t.ask("windows");
    assert(windows.includes(` - ${name}`), windows);
    assert.deepEqual(await page.locator(".edition").allTextContents(), name === "Doclight" ? [] : [name.replace("Doclight ", "")]);
    await t.press("Control+,");
    await page.locator(".fx-about span").waitFor();
    assert.equal(await page.locator(".fx-about span").textContent(), `${name} ${version}`);
    assert.deepEqual(t.errors, []);
  },
}, t);
