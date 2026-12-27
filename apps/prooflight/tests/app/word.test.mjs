/** A PDF as a Word document. What is written is unpacked and read here, without the app. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { hands, place, run, until } from "./harness.mjs";
import { closed, lines, NO_CHANGES, paint, pdf, scans, STORY } from "./pdf.mjs";

const at = await place();
const there = (file) => access(file).then(() => true, () => false);
const shot = (t, name) => (process.env.SHOTS ? t.page.screenshot({ path: `${process.env.SHOTS}/word ${name}.png` }) : undefined);

/** The words of a `.docx`, by the list at the end of its zip. */
async function wordsOf(file) {
  const zip = await readFile(file);
  let entry = zip.readUInt32LE(zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1")) + 16);
  for (;;) {
    assert.equal(zip.readUInt32LE(entry), 0x02014b50, "no word/document.xml");
    const [packed, name, extra, note, from] = [zip.readUInt32LE(entry + 20), zip.readUInt16LE(entry + 28), zip.readUInt16LE(entry + 30), zip.readUInt16LE(entry + 32), zip.readUInt32LE(entry + 42)];
    if (zip.toString("utf8", entry + 46, entry + 46 + name) === "word/document.xml") {
      const start = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28);
      const bytes = zip.subarray(start, start + packed);
      const xml = (zip.readUInt16LE(entry + 10) ? inflateRawSync(bytes) : bytes).toString("utf8");
      assert(!/<w:txbxContent|<w:framePr/.test(xml), "text in a box");
      return xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
    }
    entry += 46 + name + extra + note;
  }
}

const [offer, shut, book, scan, fixed] = ["Oferta.pdf", "Cerrado.pdf", "Libro.pdf", "Escaneo.pdf", "Firme.pdf"].map(at.file);
await writeFile(offer, pdf([["Oferta de obra", "Primera hoja del documento"], ["Segunda hoja y final"], ["Tercera hoja, que se quita"]]));
await writeFile(shut, closed(pdf([["No se puede copiar"]])));
await writeFile(book, pdf(lines(3000, "Hoja")));
const notice = (t, text) => t.page.waitForSelector(`.notice:has-text("${text}")`, { timeout: 30_000 });
const opened = () => readFile(path.join(at.data, "opened"), "utf8").catch(() => "");

const failed = await run("word", {
  async "a PDF is written as a Word document, and opened from the notice"(t) {
    await t.drawn();
    const file = at.file("Oferta.docx");
    await t.command("word");
    await t.answer(file);
    await notice(t, "Oferta.docx guardado");
    await shot(t, "done");
    const words = await wordsOf(file);
    for (const one of ["Oferta de obra", "Primera hoja del documento", "Segunda hoja y final", "Tercera hoja, que se quita"]) assert(words.includes(one), `without ${one} in ${words}`);
    await t.page.click('.notice button:text-is("Abrir")');
    await until(async () => (await opened()).includes(file), "not opened");
    // The PDF is as it was.
    assert(!(await t.tabs()).includes("+"));
  },
  async "it is what is on screen, and what does not go is said"(t) {
    await t.page.focus(".scroll");
    await t.press("Control+End");
    await t.press("Control+Home");
    const box = await t.page.locator(".leaf[data-now] .page").boundingBox();
    await t.page.mouse.dblclick(box.x + (60 * box.width) / 300, box.y + (47 * box.width) / 300);
    await t.page.waitForSelector("[data-context=text]");
    await t.command("mark.comment");
    await t.page.waitForSelector(".card textarea");
    await t.type("Subir el precio");
    await t.press("Escape", "Escape");
    await t.press("Control+End");
    await t.statusIs("Página 3 de 3");
    await t.press("Control+k");
    await t.type("quitar la página actual");
    await t.press("Enter");
    await t.statusIs("Página 2 de 2");
    const file = at.file("Cambiado.docx");
    await t.press("Escape");
    await t.press("Control+k");
    await t.type("docx");
    await t.page.waitForSelector(".palette [aria-selected=true]:has-text('Pasar a Word')");
    await t.press("Enter");
    await t.answer(file);
    await notice(t, "Cambiado.docx guardado");
    assert.match(await t.page.textContent(".notice:has-text('Cambiado.docx')"), /Notas, marcas y firmas, que no se pasan \(página 1\)\./);
    await shot(t, "lost");
    const words = await wordsOf(file);
    assert(words.includes("Segunda hoja") && !words.includes("Tercera hoja"), words);
  },
  async "a document that is open in Word is said, and can be tried again"(t) {
    const file = at.file("Cambiado.docx");
    const before = await readFile(file);
    const hold = spawn("powershell", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${file}','Open','ReadWrite','Read');'held';[void][Console]::In.ReadLine();$f.Close()`], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    await once(hold.stdout, "data");
    await t.command("word");
    await t.answer(file);
    // Windows asks before writing over it.
    await until(async () => (await t.ask("yes")) === "ok", "it does not ask");
    await notice(t, "está abierto en Word");
    await shot(t, "in use");
    assert.deepEqual(await readFile(file), before);
    hold.stdin.end("\n");
    await once(hold, "exit");
    await t.page.click('.notice button:text-is("Reintentar")');
    await notice(t, "Cambiado.docx guardado");
  },
  async "a long one can be stopped, and leaves nothing"(t) {
    await t.ask(`run ${book}`);
    await t.tabsAre("Oferta + | *Libro");
    await t.drawn();
    const file = at.file("Libro.docx");
    await t.command("word");
    await t.answer(file);
    await t.page.waitForSelector(".status .job:has-text('Pasando a Word')");
    await until(async () => /página \d+ de 3000/i.test(await t.page.textContent(".status .job")), "no pages");
    assert(await t.page.isDisabled('[data-command="word"]'));
    await shot(t, "working");
    await t.page.click('.status button:text-is("Detener")');
    await t.page.waitForSelector(".status .job", { state: "detached", timeout: 20_000 });
    assert(!(await there(file)), "half a file");
    assert.equal(await t.page.locator(".notice:has-text('Libro.docx')").count(), 0);
  },
  async "one that cannot be copied is not turned, and says why"(t) {
    await t.ask(`run ${shut}`);
    await t.tabsAre("Oferta + | Libro | *Cerrado");
    await t.drawn();
    assert(await t.page.isDisabled('[data-command="word"]'));
    await t.press("Control+k");
    await t.type("pasar a word");
    await t.page.waitForSelector(".palette :text('El archivo no permite copiar su texto')");
    await shot(t, "why");
    await t.press("Escape");
  },
  async "a scan goes with the text that is read in it"(t) {
    const pages = await paint(t.page, [STORY, []]);
    await writeFile(scan, scans(pages.map(({ data }) => Buffer.from(data, "base64"))));
    await t.ask(`run ${scan}`);
    await t.tabsAre("Oferta + | Libro | Cerrado | *Escaneo");
    await t.drawn();
    const file = at.file("Escaneo.docx");
    await t.command("word");
    await t.answer(file);
    await notice(t, "Escaneo.docx guardado");
    const said = await t.page.textContent(".notice:has-text('Escaneo.docx')");
    assert.match(said, /Texto leído de un escaneo, sin sus fotos ni firmas y quizá sin lo escrito a mano, revísalo \(página 1\)\./);
    assert.match(said, /Como imagen, porque no se le ha podido leer texto \(página 2\)\./);
    await shot(t, "scan");
    // One paragraph, as in the paper, and not one for each line.
    const words = await wordsOf(file);
    assert(words.includes("de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza en astillero"), words);
    // The PDF is as it was.
    await t.tabsAre("Oferta + | Libro | Cerrado | *Escaneo");
  },
  async "one that nobody may change is read too, because it does not change"(t) {
    const [{ data }] = await paint(t.page, [STORY]);
    const before = closed(scans([Buffer.from(data, "base64")]), NO_CHANGES);
    await writeFile(fixed, before);
    await t.ask(`run ${fixed}`);
    await t.tabsAre("Oferta + | Libro | Cerrado | Escaneo | *Firme");
    await t.drawn();
    // Its own text cannot be added to it.
    await t.press("Control+k");
    await t.type("ocr");
    await t.page.waitForSelector(".palette :text('no permite')");
    await t.press("Escape");
    const file = at.file("Firme.docx");
    await t.command("word");
    await t.answer(file);
    await notice(t, "Firme.docx guardado");
    const said = await t.page.textContent(".notice:has-text('Firme.docx')");
    assert.match(said, /Texto leído de un escaneo/);
    assert(!said.includes("Como imagen"), said);
    assert((await wordsOf(file)).includes("no ha mucho tiempo que vivía un hidalgo"));
    assert.deepEqual(await readFile(fixed), before);
  },
}, hands(await at.start([offer])));
await at.clean();
process.exit(failed);
