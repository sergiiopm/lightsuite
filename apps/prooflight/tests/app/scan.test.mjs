/** The text of scanned pages: told once, recognised, searched, copied, undone, stopped, saved and recovered. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { hands, place, run, until } from "./harness.mjs";
import { lines, pdf, scans } from "./pdf.mjs";

const at = await place();
const [scan, long, plain, shut, tail] = ["Scan.pdf", "Long.pdf", "Plain.pdf", "Shut.pdf", "Tail.pdf"].map(at.file);
const shot = (t, name) => (process.env.SHOTS ? t.page.screenshot({ path: `${process.env.SHOTS}/scan ${name}.png` }) : undefined);

/** Lines of 1240 x 1754 points, an A4 at 150 for each inch, and where a word of them is, as parts of the page. */
const STORY = ["En un lugar de la Mancha, de cuyo nombre no quiero", "acordarme, no ha mucho tiempo que vivía un hidalgo", "de los de lanza en astillero, adarga antigua, rocín", "flaco y galgo corredor. Frisaba la edad de nuestro", "hidalgo con los cincuenta años."];
const paint = (page, list) => page.evaluate((pages) => pages.map((rows) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1240, height: 1754 });
  const draw = canvas.getContext("2d");
  draw.fillStyle = "#fff";
  draw.fillRect(0, 0, 1240, 1754);
  draw.fillStyle = "#1a1a1a";
  draw.font = "38px Georgia";
  rows.forEach((row, index) => draw.fillText(row, 130, 220 + index * 60));
  const from = draw.measureText("acordarme, no ha mucho tiempo que ").width;
  return { data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1], word: [(130 + from) / 1240, (130 + from + draw.measureText("vivía").width) / 1240, 280 / 1754] };
}), list);

const notice = (t) => t.page.evaluate(() => [...document.querySelectorAll(".notice p")].map((node) => node.textContent).join(" / "));
const says = (t, part, seconds = 30) => until(async () => (await notice(t)).includes(part), `no notice with "${part}"`, seconds).catch(async (error) => { throw new Error(`${error.message}, but "${await notice(t)}"`); });
const press = (t, label) => t.page.click(`.notice button:text-is("${label}")`);
const find = async (t, words) => {
  await t.page.focus(".scroll");
  await t.press("Control+f");
  // Before the box has the keys, they would be for the page.
  await until(() => t.page.evaluate(() => document.activeElement?.matches(".find-field")), "the box to search has no keys");
  await t.press("Control+a");
  await t.type(words);
};
const total = (t) => t.page.textContent(".find-count");
const palette = async (t, words) => {
  await t.press("Control+k");
  await t.type(words);
};
/** Another program, when this PC has it. */
function elsewhere(file, password = []) {
  const read = spawnSync("pdftotext", [...password, "-enc", "UTF-8", file, "-"], { encoding: "utf8" });
  if (read.error) console.log("not proved: there is no pdftotext");
  return read.error ? null : read.stdout;
}
const saved = async (t, file) => {
  const before = (await stat(file)).mtimeMs;
  await t.press("Control+s");
  await until(async () => (await stat(file)).mtimeMs !== before, "not saved", 30);
  await t.clean();
};
const close = async (t) => {
  await t.press("Control+w");
  await until(async () => (await t.tabs()) === "", "not closed");
};
const open = async (t, file, name) => {
  await t.ask(`run ${file}`);
  await t.tabsAre(`*${name}`);
  await t.drawn();
};
let word;

const failed = await run("scan", {
  async "a scan that is opened says so, once"(t) {
    const pages = await paint(t.page, [STORY, [], ["Segunda página del escaneo, con otra", "frase para copiar entera."]]);
    word = pages[0].word;
    await writeFile(scan, scans(pages.map(({ data }) => Buffer.from(data, "base64"))));
    await writeFile(plain, pdf(lines(2, "Written")));
    await open(t, scan, "Scan");
    await says(t, "Esta página es una imagen");
    await shot(t, "offer");
    await close(t);
    await open(t, scan, "Scan");
    await t.page.waitForTimeout(1500);
    assert.equal(await notice(t), "", "it is told again");
    await find(t, "hidalgo");
    await until(async () => (await total(t)) === "Nada", "a picture was searched");
    await until(() => t.page.$(".found button:has-text('Reconocer el texto')"), "it does not offer to recognise the page");
    await shot(t, "nothing found");
    await t.press("Escape");
  },
  async "its text is recognised, and found over its letters"(t) {
    await palette(t, "ocr");
    await shot(t, "palette");
    await t.press("Enter");
    await says(t, "Ya se puede buscar y copiar el texto de 2 páginas.");
    assert((await notice(t)).includes("No hay texto en la página 2."), await notice(t));
    await shot(t, "done");
    await t.tabsAre("*Scan +");
    await find(t, "vivia");
    await until(async () => (await total(t)) === "1 de 1", "it is not found");
    await until(() => t.page.$(".hits > .now"), "the word is not marked");
    const [mark, sheet] = await t.page.evaluate(() => [".hits > .now", ".leaf .page"].map((name) => document.querySelector(name).getBoundingClientRect().toJSON()));
    const part = [(mark.left - sheet.left) / sheet.width, (mark.right - sheet.left) / sheet.width, (mark.top - sheet.top) / sheet.height, (mark.bottom - sheet.top) / sheet.height];
    assert(Math.abs(part[0] - word[0]) < 0.01 && Math.abs(part[1] - word[1]) < 0.01 && part[2] < word[2] - 0.008 && part[3] > word[2] - 0.004, `${part} is not over ${word}`);
    await shot(t, "found");
    await t.press("Escape");
  },
  async "a sentence is copied"(t) {
    await t.page.focus(".scroll");
    await t.press("Control+End");
    await t.drawn();
    await t.press("Control+a");
    await until(async () => (await t.selected()).includes("Segunda página del escaneo, con otra frase para copiar entera.") || (await t.selected()).replace(/\s+/g, " ").includes("con otra frase para copiar entera."), "the sentence is not there");
    assert((await t.selected()).replace(/\s+/g, " ").includes("no ha mucho tiempo que vivía un hidalgo de los de lanza"), await t.selected());
    await t.press("Escape");
  },
  async "it is undone and done again"(t) {
    await t.press("Control+z");
    await t.tabsAre("*Scan");
    await find(t, "hidalgo");
    await until(async () => (await total(t)) === "Nada", "it is still found");
    await t.press("Escape", "Control+y");
    await t.tabsAre("*Scan +");
    await find(t, "hidalgo");
    await until(async () => (await total(t)) === "1 de 2", "it is not found again");
    await t.press("Escape");
  },
  async "it is saved after the same bytes, and other programs read it"(t) {
    const before = await readFile(scan);
    await saved(t, scan);
    const after = await readFile(scan);
    assert(after.length > before.length && after.subarray(0, before.length).equals(before), "the file was written again");
    const text = elsewhere(scan);
    if (text !== null) assert(text.replace(/\s+/g, " ").includes("vivía un hidalgo de los de lanza en astillero"), text);
    await close(t);
    await open(t, scan, "Scan");
    await palette(t, "reconocer");
    await t.press("Enter");
    // Only the empty one is still a picture.
    await says(t, "No hay texto en la página 2.");
    await t.tabsAre("*Scan");
    await close(t);
  },
  async "a file without scans says why there is nothing to do"(t) {
    await open(t, plain, "Plain");
    await palette(t, "escaneo");
    await t.press("Enter");
    await says(t, "Ninguna página es solo una imagen");
    await t.tabsAre("*Plain");
    await close(t);
  },
  async "stopped in the middle, what was ready stays"(t) {
    const [{ data }] = await paint(t.page, [[...STORY, ...STORY, ...STORY, ...STORY]]);
    await writeFile(long, scans(Array(60).fill(Buffer.from(data, "base64"))));
    await open(t, long, "Long");
    await says(t, "Esta página es una imagen");
    await press(t, "Reconocer el texto");
    await until(async () => /página [5-9] de 60/.test(await t.page.textContent(".status")), "it does not say how far it is", 60);
    await shot(t, "under way");
    // One goes on reading meanwhile.
    await t.page.focus(".scroll");
    await t.press("Control+End");
    await t.statusIs("Página 60 de 60");
    await t.page.click('.status button:text-is("Detener")');
    await says(t, "sin reconocer");
    await t.tabsAre("*Long +");
    const [done, left] = (await notice(t)).match(/\d+/g).map(Number);
    assert(done >= 5 && done + left === 60, await notice(t));
    assert(!(await notice(t)).includes("podido leer"), "pages that are read at once get in each other's way");
    await shot(t, "stopped");
    await press(t, "Deshacer");
    await t.tabsAre("*Long");
  },
  async "closed in the middle, nothing is left of it"(t) {
    await palette(t, "ocr");
    await t.press("Enter");
    await until(async () => /página [2-9] de 60/.test(await t.page.textContent(".status")), "it did not start", 60);
    await close(t);
    await open(t, scan, "Scan");
    await t.page.waitForTimeout(1000);
    assert.equal(await notice(t), "");
    await close(t);
  },
  async "with a password, and joined to another"(t) {
    const pages = await paint(t.page, [STORY]);
    await writeFile(tail, scans([Buffer.from(pages[0].data, "base64")]));
    await open(t, plain, "Plain");
    await t.page.click('[data-command="table.join"]');
    await t.page.click(".join-menu >> text=Un PDF del equipo");
    await t.answer(tail);
    await until(() => t.page.isVisible(".slot"), "it does not ask for the place");
    await t.press("End", "Enter");
    await t.tabsAre("*Plain +");
    await t.press("Escape");
    await palette(t, "ocr");
    await t.press("Enter");
    await says(t, "el texto de una página");
    await palette(t, "poner contraseña");
    await t.press("Enter");
    await t.page.waitForSelector(".ui-dialog");
    await t.type("secreta");
    await t.press("Tab");
    await t.type("secreta");
    await t.press("Enter");
    await until(async () => (await t.page.textContent(".status")).includes("contraseña"), "it has no password");
    await t.press("Control+Shift+s");
    await t.answer(shut);
    await until(async () => (await stat(shut).catch(() => ({ size: 0 }))).size > 500, "not saved", 30);
    await t.clean();
    const text = elsewhere(shut, ["-upw", "secreta"]);
    if (text !== null) assert(text.includes("Written") && text.replace(/\s+/g, " ").includes("vivía un hidalgo"), text);
    await close(t);
  },
  async "a scan with a password is recognised with it"(t) {
    // Without its text: the file that was joined, with a password only.
    await open(t, tail, "Tail");
    await palette(t, "poner contraseña");
    await t.press("Enter");
    await t.page.waitForSelector(".ui-dialog");
    await t.type("otra");
    await t.press("Tab");
    await t.type("otra");
    await t.press("Enter");
    await until(async () => (await t.page.textContent(".status")).includes("contraseña"), "it has no password");
    await saved(t, tail);
    await close(t);
    await t.ask(`run ${tail}`);
    await t.page.waitForSelector(".ui-dialog");
    await t.type("otra");
    await t.press("Enter");
    await t.tabsAre("*Tail");
    await t.drawn();
    await palette(t, "ocr");
    await t.press("Enter");
    await says(t, "el texto de una página");
    await saved(t, tail);
    const [text, none] = [elsewhere(tail, ["-upw", "otra"]), elsewhere(tail)];
    if (text !== null) assert(text.replace(/\s+/g, " ").includes("vivía un hidalgo") && !none, text);
    await close(t);
  },
  async "recognised and not saved, it comes back after a crash"(t) {
    const [{ data }] = await paint(t.page, [STORY]);
    await writeFile(long, scans([Buffer.from(data, "base64")]));
    await open(t, long, "Long");
    await palette(t, "ocr");
    await t.press("Enter");
    await says(t, "el texto de una página");
    await t.page.waitForTimeout(5000);
    process.kill(t.pid);
    await t.stop();
    const next = hands(await at.start([], { lang: "en-US" }));
    await next.page.waitForSelector(".ui-dialog");
    await next.page.click(".ui-dialog .ui-button[data-variant=primary], .ui-dialog .ui-button:last-of-type");
    await next.tabsAre("*Long (recovered) +");
    await next.drawn();
    await find(next, "hidalgo");
    await until(async () => (await total(next)) === "1 of 2", "the text did not come back");
    await next.press("Escape", "Control+z");
    await next.page.waitForTimeout(300);
    await shot(next, "recovered");
    return next;
  },
}, hands(await at.start()));
await at.clean();
process.exit(failed);
