import { afterAll, beforeAll, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => {
  f = await openFeatures({ width: 1280, height: 860 });
  await f.page.evaluate(async () => { const { p, doc } = window.h.content; await window.h.open(doc(p("Hola "), p("Gracias por tu compra."))); window.h.caret("Hola ", 5); });
}, 90_000);
afterAll(() => f?.close(), 40_000);
const button = (name: string) => f.page.getByRole("button", { name, exact: true });
const text = () => f.page.evaluate(() => window.h.editor.state.doc.textContent);

it("inserts fields, shows records and makes one document or many", async () => {
  await f.page.evaluate(() => void window.h.run("file.merge"));
  await button("Elegir lista").waitFor();
  await f.shot("merge-empty");
  await f.page.locator('input[type="file"]').setInputFiles({ name: "clientes.csv", mimeType: "text/csv", buffer: Buffer.from("Nombre;Ciudad;Importe\nAna;León;12,5\nLuis;Vigo;8\nEva;Lugo;31\n") });
  await f.page.getByText("3 filas").waitFor();
  await f.page.getByRole("button", { name: /^Nombre/ }).click();
  await expect.poll(text).toBe("Hola «Nombre»Gracias por tu compra.");
  await f.page.getByText("Ver con datos").click();
  await expect.poll(text).toBe("Hola AnaGracias por tu compra.");
  await button("Fila siguiente").click();
  await expect.poll(text).toBe("Hola LuisGracias por tu compra.");
  await f.shot("merge");
  await button("Crear documento").click();
  await expect.poll(() => f.page.evaluate(() => window.h.host.opened.length)).toBe(1);
  const pages = await f.page.evaluate(() => {
    const { body, parts } = window.h.host.opened[0];
    return { sections: Object.keys(parts.sections).length, texts: body.content!.map((node) => (node.content ?? []).map((child) => child.text).join("")) };
  });
  expect(pages).toEqual({ sections: 3, texts: ["Hola Ana", "Gracias por tu compra.", "Hola Luis", "Gracias por tu compra.", "Hola Eva", "Gracias por tu compra."] });
  await f.page.getByLabel("Resultado").selectOption("many");
  await f.page.getByLabel("Nombre de los archivos").fill("Carta {Ciudad}");
  await f.page.getByLabel("Desde la fila").fill("2");
  await f.page.keyboard.press("Tab");
  await f.shot("merge-files");
  await button("Guardar archivos").click();
  await f.page.getByText("Se han guardado 2 archivos").waitFor();
  expect(await f.page.evaluate(() => window.h.host.saved.map((item) => item.title))).toEqual(["Carta Vigo", "Carta Lugo"]);
  await button("Cerrar").click();
  await expect.poll(text).toBe("Hola «Nombre»Gracias por tu compra.");
  await f.page.evaluate(() => void window.h.undo());
  expect(await text()).toBe("Hola Gracias por tu compra.");
  await f.page.evaluate(async () => { const { body, parts } = window.h.host.opened[0]; await window.h.open(body, parts); });
  await f.shot("merge-result");
  expect(f.errors).toEqual([]);
}, 20_000);
