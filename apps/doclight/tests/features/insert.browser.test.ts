import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => { f = await openFeatures({ width: 1280, height: 860 }); }, 90_000);
afterAll(() => f?.close(), 40_000);
const press = (key: string) => f.page.keyboard.press(key);
const type = (text: string) => f.page.keyboard.type(text);
const run = (id: string) => f.page.evaluate((command) => void window.h.run(command), id);
const button = (name: string) => f.page.getByRole("button", { name, exact: true });
const text = () => f.page.evaluate(() => window.h.editor.state.doc.textContent);
const attrs = (name: string) => f.page.evaluate((type) => {
  const found: Record<string, unknown>[] = [];
  window.h.editor.state.doc.descendants((node) => { if (node.type.name === type) found.push(JSON.parse(JSON.stringify(node.attrs))); });
  return found;
}, name);
const undo = () => f.page.evaluate(() => void window.h.undo());
const json = () => f.page.evaluate(() => JSON.stringify(window.h.json()));

/** A picture with four quarters, so that a wrong crop shows. */
async function insertPicture() {
  await f.page.evaluate(async () => {
    const { h } = window;
    const canvas = new OffscreenCanvas(400, 300);
    const paint = canvas.getContext("2d")!;
    for (const [x, y, color] of [[0, 0, "#7d8b99"], [200, 0, "#c9a227"], [0, 150, "#3d5a5b"], [200, 150, "#b7b1a5"]] as const) {
      paint.fillStyle = color;
      paint.fillRect(x, y, 200, 150);
    }
    const media = await h.host.addMedia(h.editor, await canvas.convertToBlob(), "a.png");
    h.core.run(h.editor, h.core.insertImage({ media }));
    h.selectNode("image"); // the cursor stays after a new object
  });
}
beforeEach(async () => {
  f.errors.length = 0;
  await f.page.evaluate(async () => {
    const { h } = window;
    const { p, doc, table, row } = h.content;
    await h.open(doc(
      p("Informe anual", { styleId: "Heading1" }), p("Las ventas crecen un doce por ciento y el margen se mantiene."),
      p("Resultados", { styleId: "Heading2" }), p("El detalle por zona está en la tabla."),
      table([row(["Zona", "Ventas", "Margen"]), row(["Norte", "1.200", "31"]), row(["Sur", "980", "28"]), row(["Este", "760", "30"])], 3),
      p("Conclusiones", { styleId: "Heading1" }), p("Seguimos con el plan."),
    ));
  });
}, 30_000);

describe("links and references", () => {
  const link = () => f.page.evaluate(() => window.h.core.getContext(window.h.editor.state).link);
  /** Waits for it, because the panel may still be on its way. */
  const linked = (to: "href" | "anchor") => f.page.waitForFunction((key) => window.h.core.getContext(window.h.editor.state).link?.[key], to);

  it("links a word with what is typed right after the shortcut", async () => {
    await f.page.evaluate(() => window.h.select("ventas"));
    await press("Control+Shift+k");
    await type("ejemplo.com/a");
    await press("Enter");
    await linked("href");
    expect(await link()).toMatchObject({ href: "https://ejemplo.com/a" });
    expect(await text()).toContain("Las ventas crecen");
    expect(await f.page.evaluate(() => window.h.editor.view.hasFocus())).toBe(true);
    expect(f.errors).toEqual([]);
  });

  it("points a link to a heading and removes it", async () => {
    await f.page.evaluate(() => { window.h.select("ventas"); window.h.core.run(window.h.editor, window.h.core.setLink({ href: "https://ejemplo.com/a" })); });
    await press("Control+Shift+k");
    await f.page.locator(".fx-link input:focus").waitFor();
    await f.shot("link");
    await press("Control+a");
    await type("concl");
    await press("ArrowDown");
    await press("Enter");
    await button("Guardar").click();
    await linked("anchor");
    expect((await link())?.anchor).toMatch(/^_Ref\d+$/);
    await undo();
    expect((await link())?.href).toBe("https://ejemplo.com/a");
    await f.page.evaluate(() => void window.h.core.run(window.h.editor, window.h.core.removeLink));
    expect(await link()).toBeNull();
    expect(f.errors).toEqual([]);
  });

  it("writes a caption, a reference to it and updates both", async () => {
    await f.page.evaluate(() => window.h.caret("Norte"));
    await run("insert.caption");
    await f.page.locator("dialog input:focus").waitFor();
    await type("Ventas por zona");
    await f.shot("caption");
    await press("Enter");
    await expect.poll(text).toContain("Tabla 1. Ventas por zona");
    await f.page.evaluate(() => window.h.caret("en la tabla", 11));
    await run("insert.crossReference");
    await f.page.getByLabel("Se refiere a").selectOption("caption");
    await f.shot("reference");
    await button("Insertar").click();
    await expect.poll(text).toContain("en la tablaTabla 1.");
    // Another caption before it moves the numbers; the reference follows when fields are updated.
    await f.page.evaluate(() => { window.h.caret("Las ventas"); window.h.core.run(window.h.editor, window.h.core.insertCaption("Tabla", "Otra")); });
    await press("F9");
    await expect.poll(text).toContain("en la tablaTabla 2.");
  });

  it("adds, visits and deletes bookmarks", async () => {
    await f.page.evaluate(() => window.h.select("Seguimos"));
    await run("insert.bookmark");
    await f.page.locator("dialog input:focus").waitFor();
    await type("mi marca");
    await f.shot("bookmark");
    await press("Enter");
    const names = () => f.page.evaluate(() => window.h.core.getBookmarks(window.h.editor.state.doc).map((item) => item.name));
    await expect.poll(names).toEqual(["mi_marca"]);
    await f.page.evaluate(() => window.h.caret("Informe"));
    await run("insert.bookmark");
    await f.page.getByRole("option", { name: "mi_marca" }).dblclick();
    expect(await f.page.evaluate(() => { const { doc, selection } = window.h.editor.state; return doc.textBetween(selection.from, selection.to); })).toBe("Seguimos");
  });

  it("inserts a table of contents with pages, and updates it", async () => {
    await f.page.evaluate(() => window.h.caret("Informe"));
    await run("insert.toc");
    await f.page.locator(".fx-toc").waitFor();
    await f.shot("toc");
    await button("Insertar").click();
    await expect.poll(async () => (await attrs("sdtBlock"))[0]?.instr).toBe('TOC \\o "1-3" \\h \\z \\u');
    expect(await f.page.evaluate(() => window.h.editor.state.doc.firstChild!.textContent)).toMatch(/^ÍndiceInforme anual.*1Resultados.*1Conclusiones.*1$/);
    await run("insert.toc");
    await f.page.getByLabel("Niveles de título").fill("1");
    await f.page.getByLabel("Niveles de título").press("Tab");
    await button("Aplicar").click();
    await expect.poll(() => f.page.evaluate(() => window.h.editor.state.doc.firstChild!.textContent)).not.toContain("Resultados");
    expect((await attrs("sdtBlock"))[0].instr).toContain('"1-1"');
    expect(f.errors).toEqual([]);
  });

  it("updates the contents that Word wrote without a control, instead of adding others", async () => {
    await f.page.evaluate(async () => {
      const { p, doc } = window.h.content;
      const raw = (label: string, xml: string) => ({ type: "rawInline", attrs: { label, text: "", xml } });
      await window.h.open(doc(
        p([raw("fieldStart", '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\o "1-2" \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'), { type: "text", text: "Antiguo" }]),
        p([raw("fieldEnd", '<w:r><w:fldChar w:fldCharType="end"/></w:r>')]),
        p("Informe anual", { styleId: "Heading1" }), p("Resultados", { styleId: "Heading2" }), p("Fin."),
      ));
      window.h.caret("Fin");
    });
    await run("insert.toc");
    await button("Actualizar").click();
    await expect.poll(text).toMatch(/^Informe anual.*1Resultados.*1Informe anualResultadosFin\.$/);
    expect((await attrs("sdtBlock")).map((item) => item.instr)).toEqual(['TOC \\o "1-2" \\h']);
    await run("insert.toc");
    await f.page.getByLabel("Niveles de título").fill("1");
    await f.page.getByLabel("Niveles de título").press("Tab");
    await button("Aplicar").click();
    await expect.poll(text).toMatch(/^Informe anual.*1Informe anualResultadosFin\.$/);
    expect(await attrs("sdtBlock")).toHaveLength(1);
    expect(f.errors).toEqual([]);
  });

  it("inserts dates and symbols", async () => {
    await f.page.evaluate(() => window.h.caret("Seguimos con el plan.", 21));
    await run("insert.date");
    await f.page.getByText("Actualizar automáticamente").click();
    await f.shot("date");
    await button("Insertar").click();
    await expect.poll(async () => (await attrs("field"))[0]?.instr).toBe("DATE \\@ \"d 'de' MMMM 'de' yyyy\"");
    await run("insert.symbol");
    await f.page.getByLabel("Conjunto").selectOption("greek");
    await f.page.getByRole("button", { name: /^β / }).click();
    await f.page.getByLabel("Código Unicode").fill("20ac");
    await f.shot("symbol");
    await button("Insertar").click();
    await expect.poll(text).toMatch(/β€$/);
    expect(f.errors).toEqual([]);
  });
});

describe("images and shapes", () => {
  it("crops on the page and keeps the scale", async () => {
    await f.page.evaluate(() => window.h.caret("Las ventas"));
    await insertPicture();
    // Later than the 500 ms that join two changes in one undo step.
    await f.page.waitForTimeout(550);
    const [before] = await attrs("image");
    await run("image.crop");
    const handle = f.page.getByRole("button", { name: "Borde izquierdo" });
    const box = (await handle.boundingBox())!;
    await f.page.mouse.move(box.x + 11, box.y + 11);
    await f.page.mouse.down();
    await f.page.mouse.move(box.x + 111, box.y + 11, { steps: 4 });
    await f.page.mouse.up();
    await f.shot("crop");
    await press("Enter");
    await expect.poll(async () => (await attrs("image"))[0].crop).toMatchObject({ l: 25000, t: 0, r: 0, b: 0 });
    const [after] = await attrs("image");
    expect(after.width).toBe((before.width as number) * 0.75);
    expect(after.height).toBe(before.height);
    await undo();
    expect((await attrs("image"))[0]).toEqual(before);
    await run("image.crop");
    await f.page.getByLabel("Proporción").selectOption("1:1");
    await button("Recortar").click();
    await expect.poll(async () => { const [{ width, height }] = await attrs("image"); return Math.abs((width as number) - (height as number)) < 200; }).toBe(true);
    await run("image.crop");
    await f.page.locator(".fx-crop-frame:focus").waitFor();
    await press("Escape");
    await expect.poll(() => f.page.locator(".fx-crop").count()).toBe(0);
    expect(f.errors).toEqual([]);
  });

  it("sets size, wrapping and alt text of an image", async () => {
    await f.page.evaluate(() => window.h.caret("Las ventas"));
    await insertPicture();
    await run("image.alt");
    await f.page.locator(".ui-side textarea:focus").waitFor();
    await type("Reparto de ventas");
    await f.page.getByLabel("Ancho").fill("5");
    await press("Tab");
    await f.page.getByLabel("Ajuste del texto").selectOption("square");
    await f.page.getByLabel("Horizontal").selectOption("right");
    await expect.poll(async () => (await attrs("image"))[0]).toMatchObject({ alt: "Reparto de ventas", width: 1800225, height: 1350169, anchor: { wrap: "square", hAlign: "right" } });
    await f.shot("object-image");
    expect(f.errors).toEqual([]);
  });

  it("formats a shape", async () => {
    await f.page.evaluate(() => { window.h.caret("Las ventas"); window.h.core.run(window.h.editor, window.h.core.insertShape({ geometry: "rect" })); window.h.selectNode("shape"); });
    await run("shape.format");
    await f.page.getByRole("combobox", { name: "Forma", exact: true }).selectOption("ellipse");
    await f.page.getByLabel("Relleno", { exact: true }).click();
    await f.shot("object-shape");
    await f.page.getByRole("button", { name: "#D9E2F3" }).click();
    await f.page.getByLabel("Grosor de la línea").fill("2,25");
    await press("Tab");
    await expect.poll(async () => (await attrs("shape"))[0]).toMatchObject({ geometry: "ellipse", fill: "D9E2F3", stroke: { color: "000000", width: 28575 } });
    expect(f.errors).toEqual([]);
  });
});

describe("table properties", () => {
  it("changes style, width, header and borders in one undo step", async () => {
    await f.page.evaluate(() => window.h.caret("Zona"));
    const before = await json();
    await run("table.properties");
    await f.page.locator(".fx-styles button").first().waitFor();
    await f.shot("table-style");
    await f.page.locator(".fx-styles button").nth(1).click();
    await f.page.getByLabel("Ancho").selectOption("dxa");
    await f.page.getByLabel("Exacto").fill("10");
    await f.page.getByRole("tab", { name: "Filas y columnas" }).click();
    await f.page.getByText("Repetir como encabezado").click();
    await f.shot("table-rows");
    await f.page.getByRole("tab", { name: "Celdas" }).click();
    await f.page.getByLabel("Alineación vertical").selectOption("center");
    await f.shot("table-cells");
    await f.page.getByRole("tab", { name: "Bordes y sombreado" }).click();
    await button("Sin bordes").click();
    await f.page.getByLabel("Estilo").selectOption("double");
    await button("Abajo").click();
    await f.shot("table-borders");
    await button("Aplicar").click();
    const [table] = await attrs("table");
    expect(table).toMatchObject({ width: { type: "dxa", value: 5670 } });
    expect(table.styleId).not.toBe("TableGrid");
    expect((await attrs("tableRow")).map((row) => row.header)).toEqual([true, null, null, null]);
    const cells = await attrs("tableCell");
    expect(cells.every((cell) => cell.vAlign === "center")).toBe(true);
    expect(cells[9].borders).toMatchObject({ bottom: { style: "double" }, top: { style: "nil" } });
    await f.shot("table-result");
    await undo();
    expect(await json()).toBe(before);
    expect(f.errors).toEqual([]);
  }, 20_000);
});
