import { afterAll, beforeAll, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => {
  f = await openFeatures({ width: 1000, height: 1240 });
  await f.page.evaluate(async () => { const { p, doc } = window.h.content; await window.h.open(doc(p("Hola"))); });
}, 90_000);
afterAll(() => f?.close(), 40_000);
const gallery = () => f.page.evaluate(() => void window.h.run("file.templates"));
const opened = () => f.page.evaluate(() => window.h.host.opened.map((item) => item.title));

it("creates from the keyboard, with the button and with a double click", async () => {
  await gallery();
  const blank = f.page.getByRole("radio", { name: "En blanco" });
  await expect.poll(() => blank.evaluate((node) => node === document.activeElement)).toBe(true);
  await f.page.keyboard.press("ArrowRight");
  await f.shot("templates");
  await f.page.keyboard.press("Enter");
  await expect.poll(opened).toEqual(["Carta"]);
  await gallery();
  await f.page.getByRole("radio", { name: "Contrato" }).click();
  await f.page.getByLabel("Idioma del documento").selectOption("en");
  await f.shot("templates-en");
  await f.page.getByRole("button", { name: "Crear documento" }).click();
  await expect.poll(opened).toEqual(["Carta", "Contrato"]);
  await gallery();
  await f.page.getByRole("radio", { name: "Informe" }).dblclick();
  await expect.poll(opened).toEqual(["Carta", "Contrato", "Informe"]);
  await expect.poll(() => f.page.getByRole("dialog").count()).toBe(0);
  expect(f.errors).toEqual([]);
}, 20_000);

it.each(["letter", "report", "proposal", "contract", "minutes"] as const)("lays out %s", async (id) => {
  for (const [language, paper] of [["es", "a4"], ["en", "a4"], ["en", "letter"]] as const) {
    const pages = await f.page.evaluate(async ([name, lang, size]) => {
      const { buildTemplate } = await window.h.templates();
      const { body, parts } = buildTemplate(name, lang, { paper: size });
      await window.h.open(body, parts);
      const layout = window.h.layout();
      await layout.whenComplete();
      const headings = window.h.core.getOutline(window.h.editor.state).filter((item) => item.level < 2).map((item) => layout.pageInfo(layout.pageAt(item.pos))!.label);
      const toc = window.h.core.findToc(window.h.editor.state.doc);
      const written: string[] = [];
      toc?.node.descendants((node) => { if (node.type.name === "field") written.push(node.textContent); });
      return { count: layout.info.pageCount, headings, written };
    }, [id, language, paper] as const);
    expect(pages.count).toBe({ letter: 1, minutes: 1, report: 2, proposal: 2, contract: 2 }[id]);
    if (id === "report") expect(pages.written).toEqual(pages.headings);
    for (let page = 0; page < pages.count; page += 1) {
      await f.page.evaluate((index) => window.h.showPage(index), page + 1);
      await f.shot(`template-${id}-${language}-${paper}-${page + 1}`);
    }
  }
  expect(f.errors).toEqual([]);
}, 40_000);
