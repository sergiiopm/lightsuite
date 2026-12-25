/**
 * PDF and printing of files with pictures far from the window and with objects that are not drawn yet, of a broken
 * picture and of 200 photographs, and the memory of the app with a PDF of 100 MB:
 *
 *   node src-tauri/tests/app/output.mjs --debug   from apps/doclight, with `npx tauri build --debug --no-bundle`
 *
 * With `DOCLIGHT_PDFS`, a folder, it keeps the PDFs, to compare them with those of Word.
 */
import assert from "node:assert/strict";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { album, photographs } from "./album.mjs";
import { open } from "./document.mjs";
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
  "36-smartart-en": null, "37-charts-es": null, "38-ole-en": "1 objeto incrustado", "51-proposal-en": null,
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
    // Each photograph is made smaller first, as Word does.
    async "the PDF"() {
      const begin = Date.now();
      const pdf = await t.read(100);
      console.log(`  ${pdf.pages} pages, ${pdf.images} images, ${(pdf.size / 1e6).toFixed(0)} MB, ${Date.now() - begin} ms`);
      assert.deepEqual([pdf.pages, pdf.images >= 200], [100, true]);
      // The first command of the palette is the one with light pictures.
      assert(pdf.size < 60e6, `${pdf.size} bytes`);
      await t.notice("Se ha creado out.pdf").waitFor();
      assert.equal(await t.notice("podido leer").count(), 0);
    },
    "goes on working": () => t.isUsable(),
  }, t, 110_000);
  await t.at.clean();
}
/** The PDF never is whole in the process of the app, however big it is. */
if (asked("memory")) {
  const t = await start("memory", album(await photographs(40)));
  failed += await run("memory", {
    async "stays the same for a PDF of 100 MB"() {
      // Each of the pictures goes through the app when the copy of the pages asks for it, a few at a time: some 60 MB. With
      // the whole PDF in the answer of the browser it was ten times its size.
      const [before] = (await t.ask("memory start")).split(" ").map(Number);
      await t.command("PDF con las imágenes originales");
      await t.answer(t.at.file("out.pdf"));
      const { size } = await t.read(100);
      await t.notice("Se ha creado out.pdf").waitFor();
      const [, most, , all] = (await t.ask("memory")).split(" ").map(Number);
      console.log(`  ${(size / 1e6).toFixed(0)} MB of PDF, ${before} MB before, ${most} MB at most, ${all} MB with the browser`);
      assert(size > 80e6, `the pictures are not the original ones: ${size} bytes`);
      assert(most - before < 100, `${most - before} MB more for a PDF of ${(size / 1e6).toFixed(0)} MB`);
    },
    async "and the usual PDF is light"() {
      await t.command("Exportar a PDF");
      await rm(t.at.file("out.pdf"));
      await t.answer(t.at.file("out.pdf"));
      const { size, images } = await t.read(100);
      assert(images >= 40 && size < 20e6, `${images} pictures in ${size} bytes`);
    },
    "goes on working": () => t.isUsable(),
  }, t, 110_000);
  await t.at.clean();
}
process.exit(failed ? 1 : 0);
