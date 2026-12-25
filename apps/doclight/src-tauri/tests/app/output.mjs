/**
 * PDF and printing of files with pictures far from the window and with objects that are not drawn yet, of a broken
 * picture and of 200 photographs:
 *
 *   node src-tauri/tests/app/output.mjs --debug   from apps/doclight, with `npx tauri build --debug --no-bundle`
 *
 * With `DOCLIGHT_PDFS`, a folder, it keeps the PDFs, to compare them with those of Word.
 */
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { open, zip } from "./document.mjs";
import { corpus, run, until } from "./harness.mjs";

const wanted = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const asked = (name) => !wanted.length || wanted.some((prefix) => name.startsWith(prefix));
const pagesOf = async (name) => JSON.parse(await readFile(path.join(corpus, `../reference/${name}.json`), "utf8")).pages;

/** The app with a document, brought as a person does. */
async function start(name, bytes) {
  const t = await open();
  const file = t.at.file(`${name}.docx`);
  if (bytes) await writeFile(file, bytes);
  else await cp(path.join(corpus, `${name}.docx`), file);
  await t.press("Control+o");
  await t.answer(file);
  await until(async () => (await t.tab()) === name, "the document did not open");
  // The dialog of Windows cannot be closed here. What goes before it is what is tested.
  await t.page.evaluate(() => {
    window.printed = [];
    window.print = () => window.printed.push([...document.querySelectorAll("body > :last-child img:not(.ProseMirror-separator)")].map((image) => image.complete && image.naturalWidth > 0));
  });
  const dialog = t.page.locator("dialog[open]");
  const notice = (text) => t.page.locator(".notice", { hasText: text });
  const read = async (seconds) => {
    const limit = Date.now() + seconds * 1000;
    for (;;) {
      const pdf = await readFile(t.at.file("out.pdf")).catch(() => null);
      if (pdf?.includes("%%EOF")) break;
      const failure = await t.page.locator(".notice", { hasText: "No se ha creado el PDF" }).allTextContents();
      assert(!failure.length, failure.join());
      assert(Date.now() < limit, `no PDF in ${seconds} s`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const bytes = await readFile(t.at.file("out.pdf"));
    if (process.env.DOCLIGHT_PDFS) await writeFile(path.join(process.env.DOCLIGHT_PDFS, `${name}.pdf`), bytes);
    const raw = bytes.toString("latin1");
    return { pages: [...raw.matchAll(/\/MediaBox ?\[/g)].length, images: [...raw.matchAll(/\/Subtype ?\/Image/g)].length, size: bytes.length };
  };
  const isUsable = async () => {
    await until(async () => !(await t.page.locator("html.dl-printing").count()), "the page is still the one that is printed");
    await t.press("Control+End");
    await t.type("still here");
    await t.text.getByText("still here").first().waitFor();
  };
  return Object.assign(t, { dialog, notice, read, isUsable });
}

let failed = 0;
for (const [name, objects] of Object.entries({
  "18-images-floating-en": null, "52-long-report-es": null, "35-shapes-es": "1 grupo de formas y 1 texto de WordArt",
  "36-smartart-en": "2 diagramas SmartArt", "37-charts-es": "2 gráficos", "38-ole-en": "1 objeto incrustado", "51-proposal-en": "1 gráfico",
})) {
  if (!asked(name)) continue;
  const t = await start(name);
  failed += await run(name, {
    async "the PDF"() {
      await t.command("PDF");
      if (objects) {
        assert.match(await t.dialog.textContent(), new RegExp(`En el PDF no saldrán? ${objects}`));
        await t.dialog.getByRole("button", { name: "Crear el PDF igualmente" }).click();
      }
      await t.answer(t.at.file("out.pdf"));
      const begin = Date.now();
      const pdf = await t.read(20);
      console.log(`  ${pdf.pages} pages, ${pdf.images} images, ${Date.now() - begin} ms`);
      assert.equal(pdf.pages, await pagesOf(name));
      await t.notice("Se ha creado out.pdf").waitFor();
      assert.equal(await t.notice("podido leer").count(), 0);
    },
    async "the printer"() {
      await t.press("Control+p");
      if (objects) await t.dialog.getByRole("button", { name: "Imprimir igualmente" }).click();
      await until(() => t.page.evaluate(() => window.printed.length === 1), "nothing was printed");
      assert(!(await t.page.evaluate(() => window.printed[0])).includes(false), "a picture is missing");
    },
    "goes on working": () => t.isUsable(),
  }, t);
  await t.at.clean();
}

/** A document with each of these JPEG files in a paragraph, two in each page. */
function album(pictures) {
  const type = (name) => `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${name}`;
  const relations = (items) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  const size = 'cx="5400000" cy="4050000"';
  const paragraph = (_, index) => `<w:p><w:r><w:drawing><wp:inline><wp:extent ${size}/><wp:docPr id="${index + 1}" name="p"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${index + 1}" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="r${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  return zip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels": relations([`<Relationship Id="d" Type="${type("officeDocument")}" Target="word/document.xml"/>`]),
    "word/_rels/document.xml.rels": relations(pictures.map((_, index) => `<Relationship Id="r${index}" Type="${type("image")}" Target="media/p${index}.jpg"/>`)),
    "word/document.xml": '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<w:body>${pictures.map(paragraph).join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ...Object.fromEntries(pictures.map((bytes, index) => [`word/media/p${index}.jpg`, bytes])),
  });
}

/** Photographs of 12 megapixels, with grain so that they take what a real one does. */
async function photographs(count) {
  const t = await open();
  const made = await t.page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4000, 3000);
    const pen = canvas.getContext("2d");
    const grain = new ImageData(500, 500);
    for (let index = 0; index < grain.data.length; index += 1) grain.data[index] = index % 4 === 3 ? 255 : 90 + Math.random() * 70;
    for (let x = 0; x < 4000; x += 500) for (let y = 0; y < 3000; y += 500) pen.putImageData(grain, x, y);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 })).arrayBuffer());
    let text = "";
    for (let index = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192));
    return btoa(text);
  });
  await t.stop();
  await t.at.clean();
  const jpeg = Buffer.from(made, "base64");
  // Another file each time: a comment with its number after the first mark.
  return Array.from({ length: count }, (_, index) => Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 4, index >> 8, index & 255]), jpeg.subarray(2)]));
}

if (asked("broken")) {
  const [good, other] = await photographs(2);
  const t = await start("broken", album([good, Buffer.from("not a picture"), other]));
  failed += await run("a broken picture", {
    async "the PDF has the rest, and it is said"() {
      await t.command("PDF");
      await t.answer(t.at.file("out.pdf"));
      assert.equal((await t.read(20)).pages, 2);
      await t.notice("Una imagen no se ha podido leer").waitFor();
    },
    "goes on working": () => t.isUsable(),
  }, t);
  await t.at.clean();
}

if (asked("two")) {
  const pictures = await photographs(60);
  const t = await start("first", album(pictures));
  const other = t.at.file("52-long-report-es.docx");
  await cp(path.join(corpus, "52-long-report-es.docx"), other);
  failed += await run("two documents", {
    async "a second PDF says that the first one is being made"() {
      await t.command("PDF");
      await t.answer(t.at.file("out.pdf"));
      await t.notice("Preparando las páginas de first").waitFor();
      await t.press("Control+o");
      await t.answer(other);
      await until(async () => (await t.tab()) === "52-long-report-es", "the second document did not open");
      await t.command("PDF");
      await t.notice("Se están preparando las páginas de first. Espera").waitFor();
      assert.equal(await t.notice("Preparando las páginas de 52").count(), 0);
      assert.equal((await t.read(60)).pages, 30);
      await until(async () => !(await t.notice("las páginas de").count()), "a notice stays for ever");
    },
    async "and it can be made then"() {
      await t.command("PDF");
      await t.answer(t.at.file("other.pdf"));
      await t.notice("Se ha creado other.pdf").waitFor({ timeout: 30_000 });
    },
    async "closing the document once its pages are ready does not stop it"() {
      await t.page.locator(".tab-name", { hasText: "first" }).first().click();
      await t.command("PDF");
      await t.answer(t.at.file("closed.pdf"));
      await t.notice("Preparando las páginas de first").waitFor();
      await t.press("Control+w");
      await t.notice("Se ha creado closed.pdf").waitFor({ timeout: 60_000 });
      const closed = (await readFile(t.at.file("closed.pdf"))).toString("latin1");
      assert.equal([...closed.matchAll(/\/MediaBox ?\[/g)].length, 30);
      const all = (await t.page.locator(".notice").allTextContents()).join(" ");
      assert.doesNotMatch(all, /pagination|Preparando/);
    },
    "goes on working": () => t.isUsable(),
  }, t, 110_000);
  await t.at.clean();
}

if (asked("album")) {
  const pictures = await photographs(200);
  console.log(`200 photographs of ${(pictures[0].length / 1e6).toFixed(1)} MB`);
  const t = await start("album", album(pictures));
  failed += await run("200 photographs", {
    async "says that it is working"() {
      await t.command("PDF");
      await t.answer(t.at.file("out.pdf"));
      await t.notice("Preparando las páginas").waitFor();
    },
    // Some 30 to 40 seconds in a debug build: 200 photographs are a PDF of 500 MB.
    async "the PDF"() {
      const begin = Date.now();
      const pdf = await t.read(100);
      console.log(`  ${pdf.pages} pages, ${pdf.images} images, ${(pdf.size / 1e6).toFixed(0)} MB, ${Date.now() - begin} ms`);
      assert.deepEqual([pdf.pages, pdf.images >= 200], [100, true]);
      await t.notice("Se ha creado out.pdf").waitFor();
      assert.equal(await t.notice("podido leer").count(), 0);
    },
    "goes on working": () => t.isUsable(),
  }, t, 110_000);
  await t.at.clean();
}
process.exit(failed ? 1 : 0);
