import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => { f = await openFeatures({ width: 1200, height: 760 }); }, 90_000);
afterAll(() => f?.close(), 40_000);
const press = (key: string) => f.page.keyboard.press(key);
const status = () => f.page.locator(".fx-find-box span").innerText();
const selected = () => f.page.evaluate(() => {
  const { doc, selection } = window.h.editor.state;
  return [selection.from, doc.textBetween(selection.from, selection.to)] as const;
});
const text = () => f.page.evaluate(() => window.h.editor.state.doc.textContent);

beforeEach(async () => {
  f.errors.length = 0;
  await f.page.evaluate(async () => {
    const { h } = window;
    const { p, doc } = h.content;
    await h.open(doc(p("Casa grande, casa pequeña y casas nuevas."), p("La casa de 1998 y la de 2004."), p("Nada más.")));
    h.caret("Casa");
  });
}, 30_000);

describe("find and replace", () => {
  it("brings out the match that the panel covers", async () => {
    await f.page.evaluate(async () => {
      const { h } = window;
      const { p, doc } = h.content;
      const wide = "Un texto que llena el ancho de la hoja para que nada quede a un lado del panel. ".repeat(3);
      await h.open(doc(...Array.from({ length: 40 }, (_, index) => p(`${wide}clave${index}`))));
      h.caret("clave20");
    });
    await press("Control+f");
    await f.page.locator(".fx-find input:focus").waitFor();
    // The line of the match goes under the panel, as when one has scrolled before searching.
    await f.page.evaluate(() => {
      const { view } = window.h.editor;
      const panel = document.querySelector(".fx-find")!.getBoundingClientRect();
      const line = view.coordsAtPos(window.h.posOf("clave22"));
      document.querySelector(".scroll")!.scrollTop += (line.top + line.bottom) / 2 - (panel.top + panel.bottom) / 2;
    });
    await f.page.keyboard.type("clave22");
    await expect.poll(status).toBe("1 de 1");
    const gap = () => f.page.evaluate(() => {
      const { view, state } = window.h.editor;
      const panel = document.querySelector(".fx-find")!.getBoundingClientRect();
      const line = view.coordsAtPos(state.selection.head);
      return Math.max(line.top - panel.bottom, panel.top - line.bottom);
    });
    expect((await selected())[1]).toBe("clave22");
    await expect.poll(gap).toBeGreaterThanOrEqual(0);
  });

  it("counts, moves and closes", async () => {
    await press("Control+f");
    await f.page.locator(".fx-find input:focus").waitFor();
    await f.page.keyboard.type("casa");
    await expect.poll(status).toBe("1 de 4");
    await press("Enter");
    await expect.poll(status).toBe("2 de 4");
    expect((await selected())[1]).toBe("casa");
    await press("Shift+Enter");
    await press("Shift+Enter");
    await expect.poll(status).toBe("4 de 4");
    await f.page.getByRole("button", { name: "Distinguir mayúsculas" }).click();
    await f.page.getByRole("button", { name: "Palabra completa" }).click();
    await expect.poll(status).toMatch(/de 2$/);
    await f.shot("find");
    await press("Escape");
    expect(await f.page.locator(".fx-find").count()).toBe(0);
    expect(await f.page.evaluate(() => window.h.editor.view.hasFocus())).toBe(true);
    const [before] = await selected();
    await press("F3");
    expect((await selected())[0]).not.toBe(before);
    expect(f.errors).toEqual([]);
  });

  it("replaces one, then all in one undo step, with groups", async () => {
    await press("Control+h");
    const box = f.page.getByRole("textbox", { name: "Buscar", exact: true });
    await box.fill("(19|20)(\\d\\d)");
    for (const name of ["Distinguir mayúsculas", "Palabra completa"]) {
      const button = f.page.getByRole("button", { name });
      if (await button.getAttribute("aria-pressed") === "true") await button.click();
    }
    await f.page.getByRole("button", { name: "Expresión regular" }).click();
    await expect.poll(status).toBe("1 de 2");
    await f.page.getByRole("textbox", { name: "Reemplazar por" }).fill("$2/$1");
    await press("Control+Enter");
    await expect.poll(status).toBe("2 reemplazos");
    expect(await text()).toContain("La casa de 98/19 y la de 04/20.");
    await f.shot("replace");
    await f.page.evaluate(() => window.h.undo());
    expect(await text()).toContain("La casa de 1998 y la de 2004.");
    await box.fill("(");
    await expect.poll(status).toBe("Expresión no válida");
    await f.page.getByRole("button", { name: "Expresión regular" }).click();
    await box.fill("nada");
    await f.page.getByRole("textbox", { name: "Reemplazar por" }).fill("Todo");
    await press("Enter");
    expect(await text()).toContain("Todo más.");
    expect(f.errors).toEqual([]);
  });
});
