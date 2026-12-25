import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => { f = await openFeatures({ width: 1280, height: 860 }); }, 90_000);
afterAll(() => f?.close(), 40_000);
const run = (id: string) => f.page.evaluate((command) => void window.h.run(command), id);
const button = (name: string) => f.page.getByRole("button", { name, exact: true });
const label = (name: string) => f.page.getByLabel(name, { exact: true });
const sections = () => f.page.evaluate(() => Object.values(window.h.parts().sections));
const undo = () => f.page.evaluate(() => void window.h.undo());

beforeEach(async () => {
  f.errors.length = 0;
  await f.page.evaluate(async () => {
    const { h } = window;
    const { p, doc } = h.content;
    await h.open(doc(p("Primera parte"), p("Segunda parte"), p("Tercera parte")));
    h.caret("Segunda");
  });
}, 30_000);

it("sets paper, orientation and margins of the document", async () => {
  await run("page.setup");
  await label("Tamaño del papel").selectOption("A5");
  await label("Orientación").selectOption("landscape");
  await label("Superior").fill("2");
  await f.page.keyboard.press("Tab");
  await f.shot("page-paper");
  await button("Aplicar").click();
  await expect.poll(async () => (await sections())[0]).toMatchObject({ page: { width: 11906, height: 8391, orientation: "landscape" }, margins: { top: 1134 } });
  await undo();
  expect((await sections())[0].page.width).toBe(11906);
  expect((await sections())[0].page.height).toBe(16838);
  expect(f.errors).toEqual([]);
});

it("puts what follows in two columns, in a section of its own", async () => {
  await run("page.columns");
  await label("Número de columnas").fill("2");
  await f.page.keyboard.press("Tab");
  await f.page.getByText("Línea entre columnas").click();
  await label("Aplicar a").selectOption("onward");
  await f.shot("page-columns");
  await f.page.getByRole("tab", { name: "Sección y numeración" }).click();
  await label("La sección empieza").selectOption("continuous");
  await label("Formato").selectOption("lowerRoman");
  await label("Empezar en").fill("3");
  await f.page.keyboard.press("Tab");
  await f.shot("page-section");
  await button("Aplicar").click();
  await expect.poll(async () => (await sections()).length).toBe(2);
  const [last, first] = await sections();
  expect(first.columns.count).toBe(1);
  expect(last).toMatchObject({ type: "continuous", columns: { count: 2, separator: true }, pageNumbers: { format: "lowerRoman", start: 3 } });
  await f.shot("page-result");
  await undo();
  expect((await sections()).length).toBe(1);
  expect(f.errors).toEqual([]);
});

it("does not let the margins eat the page", async () => {
  await run("page.setup");
  await label("Izquierdo").fill("20");
  await f.page.keyboard.press("Tab");
  await f.page.getByText("Los márgenes no dejan sitio para el texto").waitFor();
  expect(await button("Aplicar").isDisabled()).toBe(true);
});

it("keeps columns of different width when they are not touched, and evens them with another number", async () => {
  await f.page.evaluate(() => {
    const { h } = window;
    const { finalSectionId: id, sections } = h.parts();
    const columns = { count: 2, space: 400, separator: true, widths: [{ width: 2000, space: 400 }, { width: 6104, space: 0 }] };
    h.core.run(h.editor, (state, dispatch) => { const { tr } = state; h.core.setPart(state, tr, ["sections", id, "columns"], { ...sections[id].columns, ...columns }); dispatch?.(tr); return true; });
  });
  const columns = async () => (await sections())[0].columns;
  await run("page.columns");
  await f.shot("page-uneven");
  await label("Número de columnas").focus();
  await f.page.keyboard.press("Tab");
  await f.page.getByRole("tab", { name: "Papel y márgenes" }).click();
  await label("Superior").fill("2");
  await f.page.keyboard.press("Tab");
  await button("Aplicar").click();
  await expect.poll(async () => (await sections())[0].margins.top).toBe(1134);
  expect((await columns()).widths).toHaveLength(2);
  await run("page.columns");
  await label("Número de columnas").fill("3");
  await f.page.keyboard.press("Tab");
  await button("Aplicar").click();
  await expect.poll(async () => (await columns()).count).toBe(3);
  expect(await columns()).not.toHaveProperty("widths");
  expect(f.errors).toEqual([]);
});
