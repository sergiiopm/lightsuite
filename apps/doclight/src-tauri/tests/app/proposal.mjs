/**
 * A proposal written from nothing, as a person does, and read in the saved file:
 *
 *   node src-tauri/tests/app/proposal.mjs   from apps/doclight, with the builds of shell.mjs
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { check, open, png, textOf } from "./document.mjs";

const t = await open();
const file = t.at.file("propuesta.docx");
const photo = png(60, 40, [120, 140, 160]);
await writeFile(t.at.file("foto.png"), photo);
let saved;
const find = (text) => saved.paragraphs.find((paragraph) => paragraph.text.includes(text));

await check("proposal", {
  async "writes it"() {
    await t.type("Propuesta para Casa Lago");
    await t.press("Enter");
    await t.type("Preparada por Taller Norte");
    await t.press("Control+Enter", "Control+Alt+1");
    await t.type("Alcance");
    await t.press("Enter");
    await t.type("El trabajo incluye");
    await t.press("Control+Alt+o");
    await t.page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await t.type("Sin contar los materiales");
    await t.press("Escape");
    await t.type(" todo lo que sigue");
    await t.press("Enter");
    await t.type("- Planos");
    await t.press("Enter");
    await t.type("Licencias");
    await t.press("Enter", "Enter", "Control+Alt+2");
    await t.type("Precio");
    await t.press("Enter");
    await t.type("Una segunda nota");
    await t.press("Control+Alt+o");
    await t.page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await t.type("Nota que se borra");
    await t.press("Escape");
    await t.press("Enter");
    await t.command("Insertar tabla");
    for (const cell of ["Fase", "Días", "Importe", "Diseño", "10", "900"]) {
      await t.type(cell);
      await t.press("Tab");
    }
    await t.press("Control+End");
    await t.command("Insertar imagen");
    await t.answer(t.at.file("foto.png"));
    await t.text.locator("img[src]").waitFor();
    await t.type("Foto de la casa");
  },
  async "adds the header with page numbers and the contents"() {
    await t.command("Insertar encabezado");
    await t.page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await t.type("Taller Norte, página ");
    await t.command("Insertar número de página");
    await t.press("Escape");
    await t.click("Alcance");
    await t.press("Home");
    await t.command("tabla de contenido");
    await t.page.locator("dialog[open] button[type=submit]").click();
    await t.page.locator("dialog[open]").waitFor({ state: "detached" });
    await t.page.waitForTimeout(700); // the numbers settle once the pages do
    saved = await t.save(file, true);
  },
  async "the cover stays apart from the first heading"() {
    const cover = find("Preparada por Taller Norte");
    assert.equal(cover.text, "Preparada por Taller Norte");
    assert.doesNotMatch(cover.style ?? "", /heading|t[ií]tulo/i);
    const breaks = saved.paragraphs.filter(({ xml }) => /<w:br w:type="page"\/>/.test(xml));
    assert.deepEqual(breaks.map(({ text }) => text), [""], "the break is not alone in its paragraph");
    const headings = saved.paragraphs.filter(({ style }) => /^(heading|t[ií]tulo)\s?\d$/i.test(style ?? ""));
    assert.deepEqual(headings.map(({ text }) => text), ["Alcance", "Precio"]);
  },
  async "the contents go after the cover and list only the headings"() {
    const instruction = saved.document.indexOf("TOC \\o");
    assert(instruction > saved.document.indexOf("Preparada por Taller Norte"), "they are on the cover");
    assert(instruction > saved.document.indexOf('<w:br w:type="page"/>'), "they are before the break");
    const entries = saved.paragraphs.filter(({ style }) => /^(toc|tdc)\s?\d$/i.test(style ?? "")).map(({ text }) => text);
    assert.deepEqual(entries.map((text) => text.replace(/\d+$/, "")), ["Alcance", "Precio"]);
    assert(entries.every((text) => /[2-9]$/.test(text)), `the page is not the one of the heading, ${entries}`);
  },
  async "the text goes on as normal after a footnote"() {
    const { runs, text } = find("El trabajo incluye");
    assert.equal(text, "El trabajo incluye todo lo que sigue");
    const [mark] = runs.filter((xml) => xml.includes("<w:footnoteReference"));
    assert.match(mark, /<w:rStyle|superscript/);
    const after = runs.slice(runs.indexOf(mark) + 1);
    assert.equal(textOf(after.join("")), " todo lo que sigue");
    for (const xml of after) assert.doesNotMatch(xml, /<w:rStyle|<w:vertAlign/, "written as a note mark");
    assert(textOf(saved.xml("word/footnotes.xml")).includes("Sin contar los materiales"));
  },
  async "keeps the list, the table, the image and the header"() {
    for (const item of ["Planos", "Licencias"]) assert.match(find(item).xml, /<w:numPr>/);
    assert.match(saved.document, /<w:tbl>.*Fase.*Importe.*900.*<\/w:tbl>/s);
    assert.deepEqual(saved.images(), [photo.toString("base64")]);
    assert(find("Foto de la casa"), "the text after the image is lost");
    const header = saved.named(/^word\/header\d*\.xml$/).map(saved.xml).find((xml) => textOf(xml).includes("Taller Norte"));
    assert.match(header, /PAGE/);
    assert.match(saved.document, /<w:headerReference /);
  },
  async "a deleted footnote leaves the file"() {
    await t.click("Una segunda nota", 3);
    await t.press("Delete");
    saved = await t.save(file);
    assert(!find("Una segunda nota"));
    const notes = textOf(saved.xml("word/footnotes.xml"));
    assert(notes.includes("Sin contar los materiales"));
    assert(!notes.includes("Nota que se borra"), "its text is still in word/footnotes.xml");
  },
  async "opens again as it was"() {
    const words = async () => (await t.text.textContent()).replace(/\s+/g, " ");
    const before = await words();
    await t.press("Control+w");
    await t.press("Control+o");
    await t.answer(file);
    await t.page.waitForFunction(() => document.querySelector(".tab[aria-selected=true] .tab-name")?.textContent === "propuesta");
    assert.equal(await words(), before);
    assert.deepEqual(t.errors, []);
  },
}, t);
