/**
 * Documents in Aptos, with the fonts that Office keeps on this PC, without them, and with damaged ones:
 *
 * and fonts asked for by their whole name, as "Arial Bold":
 *
 *   node src-tauri/tests/app/fonts.mjs --debug   from apps/doclight, with `npx tauri build --debug --no-bundle`
 */
import assert from "node:assert/strict";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { open, zip } from "./document.mjs";
import { corpus, run, until } from "./harness.mjs";

const cache = path.join(process.env.LOCALAPPDATA, "Microsoft/FontCache/4/CloudFonts/Aptos");
const hasOffice = await readdir(cache).then((files) => files.length > 0, () => false);
if (!hasOffice) console.log("\nSKIPPED: Office keeps no Aptos on this PC. Only the case without it is tested.\n");

const names = ["43-aptos-en", "44-aptos-display-es", "45-aptos-narrow-en"];
const pagesOf = async (name) => JSON.parse(await readFile(path.join(corpus, `../reference/${name}.json`), "utf8")).pages;
const start = async (name, env) => {
  const t = await open(undefined, env);
  await cp(path.join(corpus, `${name}.docx`), t.at.file(`${name}.docx`));
  await t.press("Control+o");
  await t.answer(t.at.file(`${name}.docx`));
  await until(async () => (await t.tab()) === name, "the document did not open");
  /** The table of contents: its entries and page numbers. */
  const toc = () => t.text.evaluate((root) => Array.from(root.querySelectorAll("p"), (p) => p.textContent).slice(1, 26));
  const pdf = async () => {
    const bytes = (await readFile(t.at.file("out.pdf"))).toString("latin1");
    return { pages: [...bytes.matchAll(/\/MediaBox ?\[/g)].length, fonts: [...new Set([...bytes.matchAll(/\/BaseFont ?\/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)].map((match) => match[1]))] };
  };
  const written = () => until(() => readFile(t.at.file("out.pdf")).then((bytes) => bytes.includes("%%EOF"), () => false), "no PDF");
  return Object.assign(t, { toc, pdf, written });
};

/** One of them alone: aptos, missing, names or damaged. */
const only = process.argv.slice(2).find((name) => !name.startsWith("--"));
const asked = (name) => !only || only === name;
let failed = 0;
for (const name of hasOffice && asked("aptos") ? names : []) {
  const t = await start(name);
  const pages = await pagesOf(name);
  failed += await run(name, {
    async "has the pages of Word"() {
      await t.page.getByText(new RegExp(`\\bde ${pages}\\b`)).first().waitFor();
      const loaded = await t.page.evaluate(() => [...document.fonts].map((face) => `${face.family} ${face.status}`));
      assert(loaded.some((face) => /^"?Aptos.* loaded$/.test(face)), `no face loaded: ${loaded}`);
      assert.equal(await t.page.locator(".notice", { hasText: "fuente" }).count(), 0);
    },
    async "F9 writes the numbers Word wrote"() {
      const before = await t.toc();
      assert(before.filter((text) => /\d$/.test(text)).length > 20, "no table of contents");
      await t.press("F9");
      await t.page.waitForTimeout(800);
      assert.equal(await t.page.locator("dialog[open]").count(), 0);
      assert.deepEqual(await t.toc(), before);
    },
    async "the PDF has them too, in the same font"() {
      await t.command("PDF");
      await t.answer(t.at.file("out.pdf"));
      await t.written();
      const pdf = await t.pdf();
      console.log("  fonts of the PDF:", pdf.fonts.join(" "));
      assert.equal(pdf.pages, pages);
      assert(pdf.fonts.some((font) => font.startsWith("Aptos")) && !pdf.fonts.some((font) => /Arial|Segoe/.test(font)), pdf.fonts.join());
    },
    async "the page gets no other file"() {
      const answers = await t.page.evaluate(() => Promise.all(
        ["1", "..%2F..%2Fa.ttf", "C%3A%5CWindows%5CFonts%5Carial.ttf", "..%5CCatalog%5Ca.xml"].map((id) => fetch(`http://doclight-media.localhost/font/office/${id}`).then(({ status }) => status)),
      ));
      assert.deepEqual(answers, [404, 404, 404, 404]);
    },
  }, t);
  await t.at.clean();
}

if (asked("missing")) {
  const t = await start(names[0], { DOCLIGHT_OFFICE_FONTS: "C:\\nowhere" });
  const dialog = t.page.locator("dialog[open]");
  failed += await run("without the fonts", {
    async "says which one is missing"() {
      await t.page.locator(".notice", { hasText: "Aptos y Aptos Display" }).waitFor();
    },
    async "asks before the page numbers"() {
      const before = await t.toc();
      await t.press("F9");
      await dialog.getByText("Los números de página se calculan con una fuente parecida").waitFor();
      await dialog.getByRole("button", { name: "Cancelar" }).click();
      assert.deepEqual(await t.toc(), before);
      await t.press("F9");
      await dialog.getByRole("button", { name: "Actualizar igualmente" }).click();
      await dialog.waitFor({ state: "detached" });
    },
    async "asks before the PDF"() {
      await t.command("PDF");
      await dialog.getByRole("button", { name: "Crear el PDF igualmente" }).click();
      await t.answer(t.at.file("out.pdf"));
      await t.written();
      const pdf = await t.pdf();
      console.log("  pages:", pdf.pages, "fonts of the PDF:", pdf.fonts.join(" "));
      assert(pdf.fonts.some((font) => /Segoe/.test(font)), pdf.fonts.join());
    },
  }, t);
  await t.at.clean();
}
if (asked("names")) {
  const t = await open();
  const words = "Hamburgefons 123";
  const fonts = ["Cambria Bold", "Arial Bold", "Georgia-Italic", "No Such Bold"];
  const paragraph = (font) => `<w:p><w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/><w:sz w:val="40"/></w:rPr><w:t>${words}</w:t></w:r></w:p>`;
  await writeFile(t.at.file("whole.docx"), zip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${fonts.map(paragraph).join("")}</w:body></w:document>`,
  }));
  failed += await run("by their whole name", {
    async "only the one that is nowhere is missing"() {
      await t.press("Control+o");
      await t.answer(t.at.file("whole.docx"));
      const notice = t.page.locator(".notice", { hasText: "fuente" });
      await notice.waitFor();
      const text = await notice.textContent();
      assert(text.includes("No Such Bold") && !/Cambria|Arial|Georgia/.test(text), text);
    },
    async "and the others are drawn as Word does"() {
      const seen = await t.page.evaluate(([words, fonts]) => {
        const width = (font) => {
          const context = document.createElement("canvas").getContext("2d");
          context.font = font;
          return Math.round(context.measureText(words).width);
        };
        return fonts.map((font) => [width(`40px "${font}", monospace`), width(`40px "${font.split(/[ -]/)[0]}"`), width(`bold 40px "${font.split(/[ -]/)[0]}"`)]);
      }, [words, fonts]);
      console.log("  width as asked, of the family and of its bold:", JSON.stringify(seen));
      const [cambria, arial, georgia] = seen;
      assert.equal(cambria[0], cambria[2]);
      // Windows has this one in its own language.
      assert(arial.slice(1).includes(arial[0]));
      assert.equal(georgia[0], georgia[1]);
      assert.deepEqual(t.errors, []);
    },
  }, t);
  await t.at.clean();
}
/** What Doclight reads of a font, and nothing to draw, so the browser refuses it. */
function hollow(family) {
  const names = Buffer.from(family, "utf16le").swap16();
  const shorts = (length, values) => {
    const table = Buffer.alloc(length);
    for (const [at, value] of Object.entries(values)) table.writeUInt16BE(value, Number(at));
    return table;
  };
  const name = Buffer.concat([shorts(18, { 2: 1, 4: 18, 6: 3, 8: 1, 10: 0x409, 12: 1, 14: names.length }), names]);
  const tables = { "OS/2": shorts(78, { 62: 0x40 }), head: shorts(54, { 18: 1000 }), hhea: shorts(36, { 4: 900, 8: 100 }), name };
  let at = 12 + 16 * 4;
  const list = Object.entries(tables).map(([tag, table]) => {
    const entry = Buffer.alloc(16);
    entry.write(tag, "latin1");
    entry.writeUInt32BE(at, 8);
    entry.writeUInt32BE(table.length, 12);
    at += table.length;
    return entry;
  });
  return Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0]), ...list, ...Object.values(tables)]);
}

if (asked("damaged")) {
  const folder = path.join(tmpdir(), `doclight-fonts-${process.pid}`);
  await mkdir(path.join(folder, "Aptos"), { recursive: true });
  await writeFile(path.join(folder, "Aptos/1.ttf"), hollow("Aptos"));
  await writeFile(path.join(folder, "Aptos/2.ttf"), hollow("Aptos Display").subarray(0, -10));
  const t = await start(names[0], { DOCLIGHT_OFFICE_FONTS: folder });
  failed += await run("with damaged fonts", {
    async "a cut font counts as missing"() {
      await t.page.locator(".notice", { hasText: "Aptos Display" }).waitFor();
    },
    async "so does one that only the browser refuses"() {
      await t.page.locator(".notice", { hasText: "Aptos y Aptos Display" }).waitFor();
      const before = await t.toc();
      await t.press("F9");
      const dialog = t.page.locator("dialog[open]");
      await dialog.getByText("Los números de página se calculan con una fuente parecida").waitFor();
      await dialog.getByRole("button", { name: "Cancelar" }).click();
      assert.deepEqual(await t.toc(), before);
      await t.command("PDF");
      await dialog.getByText("Faltan las fuentes Aptos y Aptos Display").waitFor();
      await dialog.getByRole("button", { name: "Cancelar" }).click();
    },
    async "the browser refuses the other, and the app goes on"() {
      const faces = await t.page.evaluate(() => [...document.fonts].filter(({ family }) => /^"?Aptos"?$/.test(family)).map(({ status }) => status));
      assert(faces.includes("error"), faces.join());
      await t.text.click();
      await t.press("Control+End");
      await t.type("Sigue viva");
      assert.match(await t.text.textContent(), /Sigue viva/);
      await t.save(t.at.file(`${names[0]}.docx`));
      assert.deepEqual(t.errors, []);
    },
  }, t);
  await t.at.clean();
  await rm(folder, { recursive: true });
}
process.exit(failed ? 1 : 0);
