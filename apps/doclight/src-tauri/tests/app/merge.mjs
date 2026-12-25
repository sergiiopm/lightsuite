/**
 * Letters for a list, with a photo that is not saved yet, a logo in the header and a folder that is not empty:
 *
 *   node src-tauri/tests/app/merge.mjs   from apps/doclight, with the builds of shell.mjs
 */
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { until } from "./harness.mjs";
import { check, open, png, readDocx, textOf } from "./document.mjs";

const t = await open();
const [photo, logo] = [png(60, 40, [120, 140, 160]), png(30, 30, [160, 120, 60])];
await writeFile(t.at.file("foto.png"), photo);
await writeFile(t.at.file("logo.png"), logo);
await writeFile(t.at.file("lista.csv"), "Nombre;Ciudad\nAna;Vigo\nLuis;Lugo\nEva;Ourense\n");
const folder = (name) => t.at.file(name);

async function image(name) {
  const count = await t.page.locator(".scroll:not(.is-hidden) img[src]").count();
  await t.command("Insertar imagen");
  await t.answer(t.at.file(name));
  await until(async () => (await t.page.locator(".scroll:not(.is-hidden) img[src]").count()) > count, `${name} is not in the text`);
}
async function header() {
  await t.command("Insertar encabezado");
  await t.page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
  await image("logo.png");
  await t.press("Escape");
}
async function write() {
  await t.command("Combinar correspondencia");
  await t.page.getByRole("button", { name: "Elegir lista" }).click();
  await t.answer(t.at.file("lista.csv"));
  await t.page.getByText("3 filas").waitFor();
  await t.text.click();
  await t.type("Hola ");
  await t.page.locator(".fx-fields button", { hasText: "Nombre" }).click();
  await t.type(", gracias por venir desde ");
  await t.page.locator(".fx-fields button", { hasText: "Ciudad" }).click();
  await t.type(".");
  await t.press("Enter");
}
/** One file per row in a folder. Returns the question that it asked, if any. */
async function manyFiles(where, answer) {
  await t.page.getByLabel("Resultado").selectOption("many");
  await t.page.getByRole("button", { name: "Guardar archivos" }).click();
  await t.answer(where);
  const question = t.page.locator("dialog[open]");
  const done = t.page.getByText("Se han guardado 3 archivos");
  await question.or(done).first().waitFor({ timeout: 30_000 });
  if (!(await question.count())) return null;
  const text = await question.innerText();
  await question.getByRole("button", { name: answer }).click();
  await done.waitFor({ timeout: 30_000 });
  return text;
}
const headers = (letter) => letter.named(/^word\/header\d*\.xml$/).flatMap((name) => letter.images(name));
async function checkOne(where, name, city) {
  const letter = await readDocx(path.join(where, `${name}.docx`));
  assert.equal(textOf(letter.document), `Hola ${name}, gracias por venir desde ${city}.`);
  assert.deepEqual(letter.images(), [photo.toString("base64")], `${name} has no photo`);
  assert.deepEqual(headers(letter), [logo.toString("base64")], `${name} has no logo`);
}
async function checkAll(where) {
  await checkOne(where, "Ana", "Vigo");
  await checkOne(where, "Luis", "Lugo");
  await checkOne(where, "Eva", "Ourense");
}
async function oneDocument(file) {
  await t.page.getByLabel("Resultado").selectOption("one");
  await t.page.getByRole("button", { name: "Crear documento" }).click();
  await until(async () => /combinado/.test(await t.tab()), "no merged document");
  await until(async () => (await t.text.locator("img[src]").evaluateAll((all) => all.length === 3 && all.every((one) => one.naturalWidth > 0))), "the merged document shows empty images");
  const merged = await t.save(t.at.file(file), true);
  assert.equal(textOf(merged.document), "Hola Ana, gracias por venir desde Vigo.Hola Luis, gracias por venir desde Lugo.Hola Eva, gracias por venir desde Ourense.");
  assert.deepEqual(merged.images(), Array(3).fill(photo.toString("base64")));
  assert.deepEqual(headers(merged)[0], logo.toString("base64"));
  await t.press("Control+w");
  await until(async () => !(await t.page.locator(".tab").allInnerTexts()).some((name) => name.includes(file.replace(".docx", ""))), "still open");
}

await check("merge", {
  "writes a letter that is never saved": write,
  async "does not replace a file without asking"() {
    await mkdir(folder("llena"));
    const own = path.join(folder("llena"), "Luis.docx");
    await writeFile(own, "corregida a mano");
    const question = await manyFiles(folder("llena"), "Conservar");
    assert.equal(await readFile(own, "utf8"), "corregida a mano", "a letter that was there is lost");
    assert.match(question ?? "", /Luis/, "it does not say which files exist");
    assert.equal((await readdir(folder("llena"))).length, 4, "the new letter is not beside the old one");
  },
  async "adds a photo, and a logo in the header"() {
    await image("foto.png");
    await header();
  },
  async "makes one file for each row"() {
    await mkdir(folder("cartas"));
    assert.equal(await manyFiles(folder("cartas")), null, "it asks with an empty folder");
    await checkAll(folder("cartas"));
  },
  "makes one document with all of them": () => oneDocument("todas.docx"),
  async "the same with a saved letter and new images"() {
    await t.press("Control+n");
    await t.page.waitForFunction(() => !document.querySelector(".scroll:not(.is-hidden) .ProseMirror")?.textContent);
    await write();
    await t.save(t.at.file("carta.docx"), true);
    await image("foto.png");
    await header();
    await mkdir(folder("otras"));
    await manyFiles(folder("otras"));
    await checkAll(folder("otras"));
  },
  "and in one document": () => oneDocument("todas dos.docx"),
  async "nothing failed in the page"() {
    assert.deepEqual(t.errors, []);
  },
}, t);
