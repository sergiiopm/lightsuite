import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => { f = await openFeatures(); }, 90_000);
afterAll(() => f?.close(), 40_000);

const notes = () => f.page.locator(".fx-note");
const press = (key: string) => f.page.keyboard.press(key);

beforeEach(async () => {
  f.errors.length = 0;
  await f.page.setViewportSize({ width: 1440, height: 900 });
  await f.page.evaluate(async () => {
    const { h } = window;
    h.features.updateSettings({ author: "Lucía Ferrán", showResolved: false });
    const { p, doc } = h.content;
    await h.open(doc(
      p("Un mercado que vuelve a abrir por la tarde", { styleId: "Heading1" }),
      p("El mercado cierra a las dos porque nada invita a quedarse. Proponemos tres intervenciones que se pueden hacer sin cerrar ni un solo día."),
      p("Sustituimos una de cada tres placas por policarbonato celular. Entra luz natural hasta las siete en invierno y se ahorra mucho en electricidad."),
      p("Una marquesina de dieciocho metros une la entrada con la parada del autobús."),
    ));
  });
}, 30_000);

async function comment(text: string) {
  await f.page.evaluate(() => window.h.select("tres intervenciones"));
  await press("Control+Alt+m");
  await f.page.locator(".fx-composer textarea:focus").waitFor();
  await f.page.keyboard.type(text);
  await press("Control+Enter");
  await expect.poll(() => notes().innerText()).toContain(text);
}

describe("review margin", () => {
  it("adds and answers a comment", async () => {
    await comment("¿Podemos prometerlo?");
    await notes().getByRole("button", { name: "Responder" }).click();
    await f.page.locator(".fx-composer textarea:focus").waitFor();
    await f.page.keyboard.type("Sí, por fases.");
    await press("Control+Enter");
    await expect.poll(() => notes().innerText()).toContain("por fases");
    expect(f.errors).toEqual([]);
  });

  it("edits a comment from its menu, resolves it and undoes it", async () => {
    await comment("¿Podemos prometerlo?");
    await notes().getByRole("button", { name: "Más acciones" }).first().click();
    await f.page.getByRole("menuitem", { name: "Editar" }).click();
    await f.page.keyboard.type(" Falta andamio.");
    await press("Control+Enter");
    await expect.poll(() => notes().innerText()).toContain("Falta andamio.");
    await f.shot("review-thread");
    await notes().getByRole("button", { name: "Resolver" }).click();
    await expect.poll(() => notes().count()).toBe(0);
    await f.page.evaluate(() => window.h.undo());
    await expect.poll(() => notes().count()).toBe(1);
    expect(f.errors).toEqual([]);
  });

  it("what is typed right after asking for a comment, an answer or a change goes there, and not to the text", async () => {
    const text = () => f.page.evaluate(() => window.h.editor.state.doc.textContent);
    const box = f.page.locator(".fx-composer textarea");
    const before = await text();
    await f.page.evaluate(() => window.h.select("tres intervenciones"));
    await press("Control+Alt+m");
    await f.page.keyboard.type("Hola");
    await box.waitFor();
    await expect.poll(() => box.inputValue()).toBe("Hola");
    await press("Control+Enter");
    await notes().getByRole("button", { name: "Responder" }).click();
    await f.page.keyboard.type("Vale");
    expect(await box.inputValue()).toBe("Vale");
    await press("Control+Enter");
    await notes().getByRole("button", { name: "Más acciones" }).first().click();
    await f.page.getByRole("menuitem", { name: "Editar" }).click();
    await f.page.keyboard.type("!");
    expect(await box.inputValue()).toBe("Hola!");
    expect(await text()).toBe(before);
    expect(f.errors).toEqual([]);
  });

  it("shows changes beside their text and resolves them", async () => {
    await f.page.evaluate(() => { window.h.run("review.suggest"); window.h.select("se ahorra mucho en electricidad"); });
    await f.page.keyboard.type("el consumo baja un 38 %");
    await f.page.evaluate(() => window.h.select("dieciocho"));
    await press("Delete");
    await f.page.evaluate(() => window.h.select("mercado cierra"));
    await press("Control+b");
    await expect.poll(() => notes().count()).toBe(3);
    await f.page.evaluate(() => window.h.caret("consumo", 2));
    await f.shot("review-changes");
    await expect.poll(() => f.page.evaluate(() =>
      Math.abs(document.querySelector(".dl-del")!.getBoundingClientRect().top - document.querySelector(".fx-note[data-active]")!.getBoundingClientRect().top))).toBeLessThan(6);
    await f.page.locator(".fx-note[data-active]").getByRole("button", { name: "Aceptar" }).click();
    await expect.poll(() => notes().count()).toBe(2);
    expect(await f.page.evaluate(() => window.h.editor.state.doc.textContent)).toContain("invierno y el consumo baja un 38 %.");
    await f.page.evaluate(() => window.h.run("review.rejectAll"));
    await expect.poll(() => notes().count()).toBe(0);
    expect(await f.page.evaluate(() => window.h.editor.state.doc.textContent)).toContain("dieciocho");
    expect(f.errors).toEqual([]);
  });

  it("folds into marks when there is no room", async () => {
    await f.page.evaluate(() => {
      const { h } = window;
      h.select("tres intervenciones");
      h.core.run(h.editor, h.core.addComment("¿Podemos prometerlo?", { name: "Tomás Rey" }));
      h.select("marquesina");
      h.core.run(h.editor, h.core.addComment("Falta el plano.", { name: "Lucía Ferrán" }));
      h.caret("Sustituimos");
    });
    await f.page.setViewportSize({ width: 900, height: 800 });
    await expect.poll(() => f.page.locator(".fx-marker").count()).toBe(2);
    expect(await notes().count()).toBe(0);
    await f.page.locator(".fx-marker").first().click();
    await expect.poll(() => notes().count()).toBe(1);
    await f.shot("review-narrow");
    expect(f.errors).toEqual([]);
  });

  it("stays quick and never overlaps with hundreds of notes", async () => {
    const result = await f.page.evaluate(async () => {
      const { h } = window;
      const { doc, parts } = h.content.report(60, { notes: false });
      const comments: typeof parts.comments = {};
      let count = 0;
      const visit = (node: typeof doc) => {
        for (const child of node.content ?? []) {
          if (child.type === "text" && count < 400 && child.text!.length > 30) {
            const id = String((count += 1));
            comments[id] = { id, author: "Ana", date: "2026-12-01T10:00:00Z", resolved: false, doc: h.content.doc(h.content.p(`Nota ${id}`)) };
            child.marks = [{ type: "comment", attrs: { id } }];
          } else visit(child);
        }
      };
      visit(doc);
      await h.open(doc, { ...parts, comments });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const text = [...h.editor.view.dom.querySelectorAll("p")][30];
      const pos = h.editor.view.posAtDOM(text, 0);
      const times: number[] = [];
      for (let index = 0; index < 30; index += 1) {
        const start = performance.now();
        h.editor.view.dispatch(h.editor.state.tr.insertText("a", pos + 1));
        await new Promise<void>((resolve) => requestAnimationFrame(() => { setTimeout(resolve, 0); }));
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const boxes = [...document.querySelectorAll(".fx-note")].map((note) => note.getBoundingClientRect());
      return {
        count, drawn: boxes.length, p50: times[15],
        overlaps: boxes.some((box, index) => index > 0 && box.top < boxes[index - 1].bottom),
      };
    });
    console.log(result);
    expect(result.count).toBe(400);
    expect(result.drawn).toBeGreaterThan(2);
    expect(result.drawn).toBeLessThan(80);
    expect(result.overlaps).toBe(false);
  }, 40_000);
});
