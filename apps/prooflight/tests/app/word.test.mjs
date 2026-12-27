/** A PDF as a Word document. What is written is unpacked and read here, without the app. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { hands, place, run, until } from "./harness.mjs";
import { lines, paint, pdf, scans, STORY } from "./pdf.mjs";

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

/** The same file, whose owner does not let its text be copied. The oldest protection, which changes no length. */
function closed(bytes) {
  const rc4 = (key, data) => {
    const s = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
    let i = 0, j = 0;
    return Buffer.from(data.map((byte) => { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; return byte ^ s[(s[i] + s[j]) & 255]; }));
  };
  const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();
  const pad = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
  const rights = -20;
  const id = Buffer.alloc(16, 7);
  const owner = rc4(md5(Buffer.concat([Buffer.from("owner"), pad]).subarray(0, 32)).subarray(0, 5), pad);
  const p = Buffer.alloc(4);
  p.writeInt32LE(rights);
  const key = md5(pad, owner, p, id).subarray(0, 5);
  let text = Buffer.from(bytes).toString("latin1");
  text = text.replace(/(\d+) 0 obj\s*<<\/Length \d+>>stream\n([^]*?)\nendstream/g, (whole, number, inside) => {
    const own = Buffer.from([number & 255, number >> 8, 0, 0, 0]);
    return whole.replace(inside, () => rc4(md5(key, own).subarray(0, 10), Buffer.from(inside, "latin1")).toString("latin1"));
  });
  const hex = (buffer) => `<${buffer.toString("hex")}>`;
  const lock = `/ID[${hex(id)}${hex(id)}]/Encrypt<</Filter/Standard/V 1/R 2/P ${rights}/O${hex(owner)}/U${hex(rc4(key, pad))}>>`;
  return Buffer.from(text.replace(/trailer\s*<</, (start) => start + lock), "latin1");
}

const [offer, shut, book, scan] = ["Oferta.pdf", "Cerrado.pdf", "Libro.pdf", "Escaneo.pdf"].map(at.file);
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
    assert.match(said, /Texto leído de un escaneo, sin sus fotos ni firmas, revísalo \(página 1\)\./);
    assert.match(said, /Como imagen, porque no se le ha podido leer texto \(página 2\)\./);
    await shot(t, "scan");
    // One paragraph, as in the paper, and not one for each line.
    const words = await wordsOf(file);
    assert(words.includes("de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza en astillero"), words);
    // The PDF is as it was.
    await t.tabsAre("Oferta + | Libro | Cerrado | *Escaneo");
  },
}, hands(await at.start([offer])));
await at.clean();
process.exit(failed);
