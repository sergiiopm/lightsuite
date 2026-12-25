import { afterAll, beforeAll, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => {
  f = await openFeatures({ width: 1280, height: 860 });
  await f.page.evaluate(async () => {
    const { h } = window;
    const { p, doc, footnote, text } = h.content;
    const parts = h.core.createParts();
    parts.footnotes = { 1: doc(p("Nota de cuatro palabras")) };
    await h.open(doc(p([text("Uno dos tres"), footnote("1")]), p("cuatro cinco")), parts);
    h.select("Uno dos");
  });
}, 90_000);
afterAll(() => f?.close(), 40_000);
const run = (id: string) => f.page.evaluate((command) => void window.h.run(command), id);

it("counts the selection and the document, with and without notes", async () => {
  await run("tools.wordCount");
  const words = f.page.getByRole("row", { name: /^Palabras/ });
  await expect.poll(() => words.getByRole("cell").allInnerTexts()).toEqual(["2", "9"]);
  await f.shot("word-count");
  await f.page.getByText("Contar también notas").click();
  await expect.poll(() => words.getByRole("cell").allInnerTexts()).toEqual(["2", "5"]);
  await f.page.keyboard.press("Escape");
  expect(f.errors).toEqual([]);
});

it("changes settings at once and lists the shortcuts", async () => {
  await run("file.settings");
  await f.page.getByLabel("Tu nombre").fill("Ana Prieto");
  await f.page.getByLabel("Medidas").selectOption("in");
  await f.shot("settings");
  expect(await f.page.evaluate(() => window.h.features.currentAuthor())).toEqual({ name: "Ana Prieto", initials: "AP" });
  await f.page.getByRole("tab", { name: "Escritura" }).click();
  const quotes = f.page.getByLabel("Comillas del idioma");
  await expect.poll(() => quotes.isChecked()).toBe(true);
  expect(await f.page.getByLabel("Mayúscula al empezar").isChecked()).toBe(false);
  await quotes.uncheck();
  await f.shot("settings-writing");
  await f.page.getByRole("tab", { name: "Atajos de teclado" }).click();
  await f.page.getByLabel("Buscar una acción o una tecla").fill("reemplazar");
  await expect.poll(() => f.page.locator(".fx-keys tbody tr").count()).toBe(1);
  await f.page.getByLabel("Buscar una acción o una tecla").fill("");
  await f.shot("settings-keys");
  await f.page.getByRole("tab", { name: "General" }).click();
  await f.page.getByLabel("Idioma de la aplicación").selectOption("en");
  await f.page.getByRole("heading", { name: "Settings" }).waitFor();
  await f.page.getByLabel("Language of the app").selectOption("es");
  expect(f.errors).toEqual([]);
});
