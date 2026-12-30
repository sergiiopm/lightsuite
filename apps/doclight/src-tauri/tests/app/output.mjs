/**
 * PDF and printing of files with pictures far from the window, with drawings and with a metafile, of a broken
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
import { exe, open, readDocx, zip } from "./document.mjs";
import { corpus, place, run, until } from "./harness.mjs";
import { neverAddsHeaders } from "./print-window.mjs";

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

/** File 17 with its first picture in a format of old Windows, which Windows draws for the page. */
async function oldPicture() {
  const { parts } = await readDocx(path.join(corpus, "17-images-inline-es.docx"));
  const files = Object.fromEntries(parts);
  // An enhanced metafile of 100 by 50 with a rectangle.
  const picture = Buffer.alloc(152);
  const words = [1, 108, 0, 0, 99, 49, 0, 0, 2646, 1323, 0x464d4520, 0x10000, 152, 3, 1, 0, 0, 0, 1000, 1000, 265, 265];
  [...words, ...Array(5).fill(0), 43, 24, 10, 10, 90, 40, 14, 20, 0, 16, 20].forEach((word, index) => picture.writeInt32LE(word, index * 4));
  files["word/media/image1.emf"] = picture;
  delete files["word/media/image1.png"];
  const change = (name, from, to) => (files[name] = Buffer.from(files[name].toString("utf8").replace(from, to)));
  change("word/_rels/document.xml.rels", "image1.png", "image1.emf");
  change("[Content_Types].xml", /(<Types[^>]*>)/, '$1<Default Extension="emf" ContentType="image/x-emf"/>');
  return zip(files);
}

let failed = 0;
for (const name of [
  "18-images-floating-en", "52-long-report-es", "35-shapes-es", "36-smartart-en", "37-charts-es", "38-ole-en", "51-proposal-en", "old-picture",
]) {
  const isOld = name === "old-picture";
  if (!asked(name)) continue;
  const t = await start(name, isOld && await oldPicture());
  failed += await run(name, {
    async "the PDF"() {
      await t.command("PDF");
      await t.answer(t.at.file("out.pdf"));
      const begin = Date.now();
      const pdf = await t.read(20);
      console.log(`  ${pdf.pages} pages, ${pdf.images} images, ${Date.now() - begin} ms`);
      assert.equal(pdf.pages, await pagesOf(isOld ? "17-images-inline-es" : name));
      await t.notice("Se ha creado out.pdf").waitFor();
      assert.equal(await t.notice("podido leer").count(), 0);
    },
    async "the printer"() {
      await t.press("Control+p");
      await until(() => t.page.evaluate(() => window.printed.length === 1), "nothing was printed");
      assert.equal((await t.page.evaluate(() => window.printed[0])).filter((there) => !there).length, 0, "pictures that are missing");
    },
    ...(isOld && {
      async "it is seen on dark paper"() {
        const seen = await t.text.locator(".dl-image-box").first().evaluate((box) => {
          const { dataset } = document.documentElement;
          const colors = ["light", "dark"].map((theme) => { dataset.theme = theme; return getComputedStyle(box.firstElementChild).backgroundColor; });
          return [box.querySelector("img").naturalWidth > 0, ...colors];
        });
        assert.deepEqual(seen, [true, "rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"]);
      },
    }),
    "goes on working": () => t.isUsable(),
  }, t);
  await t.at.clean();
}

if (asked("window")) {
  const at = await place(exe);
  let app;
  const visit = async () => {
    app = await at.start();
    await app.ask("close");
    await until(async () => (await app.ask("window")) === "none", "it does not close");
    await app.stop();
  };
  failed += await run("the print window", { "never adds the headers of the browser": () => neverAddsHeaders(at.data, visit) }, { stop: () => app?.stop() });
  await at.clean();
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
  const pictures = await photographs(120);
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
      assert.equal((await t.read(60)).pages, 60);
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
      assert.equal([...closed.matchAll(/\/MediaBox ?\[/g)].length, 60);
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
