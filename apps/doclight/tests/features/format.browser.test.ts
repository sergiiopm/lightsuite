import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => { f = await openFeatures({ width: 1280, height: 860 }); }, 90_000);
afterAll(() => f?.close(), 40_000);
const press = (key: string) => f.page.keyboard.press(key);
const run = (id: string) => f.page.evaluate((command) => void window.h.run(command), id);
const button = (name: string) => f.page.getByRole("button", { name, exact: true });
const tab = (name: string) => f.page.getByRole("tab", { name, exact: true }).click();
const label = (name: string) => f.page.getByLabel(name, { exact: true });
const formatting = () => f.page.evaluate(() => { const { run: value, paragraph } = window.h.core.getFormatting(window.h.editor.state); return { run: value, paragraph }; });
const json = () => f.page.evaluate(() => JSON.stringify([window.h.json(), window.h.parts().styles, window.h.parts().numbering]));
const undo = () => f.page.evaluate(() => void window.h.undo());

beforeEach(async () => {
  f.errors.length = 0;
  await f.page.evaluate(async () => {
    const { h } = window;
    const { p, doc } = h.content;
    await h.open(doc(
      p("Contrato de servicios", { styleId: "Heading1" }), p("Las partes acuerdan los términos que siguen y firman el documento en dos copias."),
      p("Objeto", { styleId: "Heading2" }), p("El proveedor presta el servicio descrito en el anexo."), p("Primero"), p("Segundo"),
    ));
    h.select("Las partes acuerdan");
  });
}, 30_000);

describe("font and paragraph", () => {
  it("applies uncommon properties in one step", async () => {
    const before = await json();
    await run("format.font");
    await label("Fuente").last().fill("Georgia");
    await label("Tamaño").fill("13,5");
    await label("Subrayado").selectOption("wave");
    await label("Color del subrayado").click();
    await button("#C00000").click();
    await f.page.getByText("Versalitas").click();
    await label("Espacio entre letras").fill("1,5");
    await press("Tab");
    await f.shot("font");
    await button("Aplicar").click();
    expect((await formatting()).run).toMatchObject({ font: "Georgia", size: 27, underline: { style: "wave", color: "C00000" }, smallCaps: true, letterSpacing: 30 });
    await undo();
    expect(await json()).toBe(before);
    expect(f.errors).toEqual([]);
  });

  it("applies indents, spacing, tab stops, pagination and borders", async () => {
    const before = await json();
    await run("format.paragraph");
    await label("Alineación").selectOption("justify");
    await label("Sangría especial").selectOption("hanging");
    await label("Cuánto").fill("1");
    await label("Interlineado").selectOption("exact");
    await label("Valor").fill("18");
    await label("Espacio después").fill("12");
    await press("Tab");
    await f.shot("paragraph");
    await tab("Tabulaciones");
    await button("Añadir tabulación").click();
    await button("Añadir tabulación").click();
    await label("Relleno").nth(1).selectOption("dot");
    await f.shot("paragraph-tabs");
    await tab("Paginación");
    await f.page.getByText("Conservar con el siguiente").click();
    await tab("Bordes y sombreado");
    await button("Contorno").click();
    await label("Sombreado").click();
    await button("#F2F2F2").click();
    await f.shot("paragraph-borders");
    await button("Aplicar").click();
    expect((await formatting()).paragraph).toMatchObject({
      align: "justify", firstLine: -567, line: { rule: "exact", value: 360 }, spaceAfter: 240, keepNext: true, shading: "F2F2F2",
      tabs: [{ pos: 1418, align: "left" }, { pos: 2836, align: "left", leader: "dot" }], borders: { top: { style: "single" }, left: { style: "single" } },
    });
    await f.shot("paragraph-result");
    await undo();
    expect(await json()).toBe(before);
    expect(f.errors).toEqual([]);
  }, 20_000);
});

describe("styles", () => {
  it("creates a style with a live preview and uses it", async () => {
    const before = await json();
    await run("format.styleNew");
    await f.page.locator("dialog input").first().waitFor();
    await label("Nombre").fill("Cláusula");
    await tab("Fuente");
    await label("Tamaño").fill("16");
    await label("Estilo").selectOption("bold");
    await f.shot("styles");
    await expect.poll(() => f.page.locator(".fx-style-sample .ProseMirror p").evaluate((node) => getComputedStyle(node).fontWeight)).toBe("700");
    await button("Guardar").click();
    const paragraph = await f.page.evaluate(() => window.h.core.getFormatting(window.h.editor.state).paragraphStyle);
    expect(paragraph).toBe("Clausula");
    expect((await formatting()).run).toMatchObject({ size: 32, bold: true });
    await undo();
    expect(await json()).toBe(before);
  });

  it("edits a heading, and takes the look of the selection", async () => {
    await f.page.evaluate(() => { window.h.core.run(window.h.editor, window.h.core.setRun({ color: "C00000", italic: true })); });
    await run("format.styles");
    await f.page.getByRole("listbox", { name: "Estilos" }).getByText("Título 1", { exact: true }).click();
    await f.shot("styles-edit");
    await button("Igualar a la selección").click();
    await tab("Párrafo");
    await label("Espacio antes").fill("30");
    await press("Tab");
    await button("Guardar").click();
    const style = () => f.page.evaluate(() => window.h.parts().styles.styles.Heading1);
    await expect.poll(async () => (await style()).run).toMatchObject({ color: "C00000", italic: true });
    expect((await style()).paragraph?.spaceBefore).toBe(600);
    expect(f.errors).toEqual([]);
  });
});

describe("lists", () => {
  it("builds a multilevel list and numbers the headings", async () => {
    await f.page.evaluate(() => window.h.select("Primero", "Segundo"));
    await run("format.lists");
    await button("Artículo 1. 1.1 (a)").click();
    await f.page.getByText("Numerar los títulos con esta lista").click();
    await f.page.getByRole("radio", { name: "Nivel 2" }).click();
    await f.shot("lists");
    // The sample has the indent of each level.
    const left = (level: number) => f.page.locator(".fx-levels .ProseMirror p", { hasText: `Texto del nivel ${level}` }).first().evaluate((node) => parseFloat(getComputedStyle(node).marginLeft) + parseFloat(getComputedStyle(node).paddingLeft));
    expect(await left(4)).toBeGreaterThan(await left(3));
    await label("Texto del número").fill("%1.%2)");
    await button("Aplicar").click();
    const labels = () => f.page.evaluate(() => {
      const all: (string | null)[] = [];
      window.h.editor.state.doc.forEach((_node, pos) => all.push(window.h.core.listLabelAt(window.h.editor.state, pos)));
      return all;
    });
    await expect.poll(labels).toEqual(["Artículo 1.", null, "1.1)", null, null, null]);
    await f.shot("lists-result");
    await run("format.lists");
    await button("Viñetas").click();
    await button("Aplicar").click();
    await expect.poll(async () => (await labels()).slice(4)).toEqual(["•", "•"]);
    expect(f.errors).toEqual([]);
  });
});
