/**
 * A contract with comments and suggested changes, and what the other party finds in the file:
 *
 *   node src-tauri/tests/app/contract.mjs   from apps/doclight, with the builds of shell.mjs
 */
import assert from "node:assert/strict";
import { check, open, textOf } from "./document.mjs";

const t = await open();
const file = t.at.file("contrato.docx");
const note = t.page.locator(".fx-note[data-active]");
let saved;

/** Comments on the selection by keyboard. */
async function comment(text) {
  await t.press("Control+Alt+m");
  await note.locator("textarea").waitFor();
  await t.type(text);
  await t.press("Control+Enter");
  await note.locator("textarea").waitFor({ state: "detached" });
}
const comments = () => saved.xml("word/comments.xml");
const authors = (xml) => [...new Set([...xml.matchAll(/w:author="([^"]*)"/g)].map((match) => match[1]))];

await check("contract", {
  async "writes it, comments and answers"() {
    for (const line of ["Contrato de servicios", "El plazo es de diez días.", "El precio es de 900 euros.", "Aviso interno para el equipo.", "Se firma en Vigo."]) {
      await t.type(line);
      await t.press("Enter");
    }
    await t.click("diez", 2);
    await comment("¿No eran quince?");
    await note.getByRole("button", { name: "Responder" }).click();
    await t.type("Sí, lo cambio");
    await t.press("Control+Enter");
    await t.click("interno", 2);
    await comment("Esto no debe verse fuera");
    saved = await t.save(file, true);
    assert.equal(textOf(comments()), "¿No eran quince?Sí, lo cambioEsto no debe verse fuera");
    assert.match(saved.xml("word/commentsExtended.xml"), /w15:paraIdParent=/, "the answer is not tied to its comment");
  },
  async "a deleted paragraph takes its comment out of the file"() {
    await t.click("Aviso interno", 3);
    await t.press("Delete");
    saved = await t.save(file);
    assert(!saved.document.includes("Aviso"));
    assert(textOf(comments()).includes("¿No eran quince?"));
    assert(!textOf(comments()).includes("Esto no debe verse fuera"), "its text is still in word/comments.xml");
  },
  async "a deleted comment leaves the file"() {
    await t.click("precio", 2);
    await comment("Comentario equivocado");
    await t.press("Control+s");
    await note.hover();
    await note.getByRole("button", { name: "Más acciones" }).click();
    await t.page.getByRole("menuitem", { name: "Eliminar" }).click();
    saved = await t.save(file);
    assert(![...saved.parts.values()].some((part) => part.includes("equivocado")), "its text is still in the file");
  },
  async "suggests changes"() {
    await t.press("Control+Shift+e");
    await t.click("900", 2);
    await t.type("950");
    await t.click("Vigo", 2);
    await t.type("Lugo");
    saved = await t.save(file);
    const [price, place] = ["euros", "Se firma"].map((text) => saved.paragraphs.find((paragraph) => paragraph.text.includes(text)));
    for (const [{ xml }, before, after] of [[price, "900", "950"], [place, "Vigo", "Lugo"]]) {
      assert.equal(textOf(xml.match(/<w:del .*?<\/w:del>/s)?.[0] ?? ""), before);
      assert.equal(textOf(xml.match(/<w:ins .*?<\/w:ins>/s)?.[0] ?? ""), after);
    }
  },
  async "asks for the name without stopping, and signs with it"() {
    const name = note.getByRole("textbox", { name: "Tu nombre" });
    await name.click();
    await t.type("Ana Ruiz");
    await t.press("Enter");
    await name.waitFor({ state: "detached" });
    saved = await t.save(file);
    assert.deepEqual(authors(saved.document), ["Ana Ruiz"]);
    assert.deepEqual(authors(comments()), ["Ana Ruiz"]);
    assert.match(comments(), /w:initials="AR"/);
  },
  async "accepts one change and rejects the other"() {
    await t.click("950");
    await note.getByRole("button", { name: "Aceptar" }).click();
    await t.click("Lugo");
    await note.getByRole("button", { name: "Rechazar" }).click();
    saved = await t.save(file);
    assert.doesNotMatch(saved.document, /<w:(ins|del) /);
    const texts = saved.paragraphs.map(({ text }) => text).filter(Boolean);
    assert.deepEqual(texts, ["Contrato de servicios", "El plazo es de diez días.", "El precio es de 950 euros.", "Se firma en Vigo."]);
    assert.deepEqual(t.errors, []);
  },
}, t);
