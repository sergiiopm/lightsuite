/** Charts and diagrams that the backend draws: which ones first, how many times, and what is said of what is missing. */
import type { Page } from "playwright";
import { afterAll, beforeAll, it, vi } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
});
afterAll(() => session.close());

const TEXT = ".scroll:not(.is-hidden) .dl-stage > .ProseMirror";
const drawn = (page: Page, where = TEXT) => page.locator(`${where} .dl-drawn`).count();
const batches = async (log: Promise<string[]>) => (await log).filter((line) => line.startsWith("drawObjects")).length;

/** A document of objects, each in a page of its own, whose drawings are a box with the number of the object. */
async function openObjects(page: Page, objects: { label?: string; about?: string; text?: string; inside?: string; isLeft?: boolean; lacks?: string; simpler?: string[]; font?: string; found?: string }[], name = "objects.docx") {
  await page.evaluate(async ({ objects, name }) => {
    const { parts } = await (await fetch("/src-tauri/fixtures/blank.json")).json();
    const box = (index: number, about = "", inside = "") =>
      `<w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><wp:docPr id="1" name="n${index}"${about}/><c:chart r:id="rId1"/>${inside}</wp:inline></w:drawing></w:r>`;
    window.drawnNames = [];
    window.doclight!.draw ??= ({ xml, name }) => {
      const index = Number(/name="n(\d+)"/.exec(xml)![1]);
      window.drawnNames.push(`${index} ${name}`);
      const { lacks, simpler, font, found, isLeft } = objects[index];
      if (isLeft) return null;
      return {
        html: `<svg width="200" height="100"><text y="20" style="font:400 10px '${font ?? found ?? "Calibri"}'">object ${index}</text></svg>${lacks ? `<div data-lacks="${lacks}"></div>` : ""}`,
        width: 200, height: 100, lacks: lacks ? [lacks] : [], simpler, fonts: font ? [font] : [],
      };
    };
    const content = objects.map(({ label = "chart", about, text = "", inside }, index) => ({
      type: "paragraph", attrs: { pageBreakBefore: index > 0 },
      content: [{ type: "text", text: `Page ${index} ` }, { type: "rawInline", attrs: { xml: box(index, about, inside), label, text, links: { rId1: `word/charts/chart${index}.xml` } } }],
    }));
    window.doclight!.files.set(name, { body: { type: "doc", content }, parts });
    window.doclight!.openFiles([name]);
  }, { objects, name });
  await page.waitForFunction((title) => document.querySelector(".tab[aria-selected=true] .tab-name")?.textContent === title, name.replace(".docx", ""));
}
declare global {
  interface Window { drawnNames: string[] }
}

it("draws in batches, first what is near, and each object once", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.evaluate(() => {
    // The last page is the one on screen, once the document is there.
    const observe = IntersectionObserver.prototype.observe;
    IntersectionObserver.prototype.observe = function (host) {
      const scroller = document.querySelector(".scroll:not(.is-hidden)")!;
      if (host.classList.contains("dl-raw-inline")) scroller.scrollTop = scroller.scrollHeight;
      observe.call(this, host);
    };
  });
  await openObjects(page, Array.from({ length: 12 }, () => ({})));
  await expect.poll(() => drawn(page)).toBe(12);
  const names = await page.evaluate(() => window.drawnNames);
  expect(names.map((name) => Number(name.split(" ")[0])).slice(0, 4)).toContain(11);
  expect(new Set(names.map((name) => name.split(" ")[1])).size).toBe(12);
  expect(await batches(app.log())).toBe(3);

  // Writing, deleting and undoing draw nothing again.
  await page.locator(`${TEXT} .dl-drawn`).last().click();
  await page.keyboard.press("Delete");
  await expect.poll(() => drawn(page)).toBe(11);
  await page.keyboard.press("Control+z");
  await expect.poll(() => drawn(page)).toBe(12);
  await app.text().getByText("Page 11").click();
  await page.keyboard.type("more");
  expect(await batches(app.log())).toBe(3);
  expect(errors).toEqual([]);
});

it("names before a PDF only what is still not drawn, also a part of a drawing", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await openObjects(page, [{}, { lacks: "radar" }, { label: "smartArt" }, { label: "group" }, { label: "ole", isLeft: true }]);
  await expect.poll(() => drawn(page)).toBe(4);
  expect(await page.locator(`${TEXT} .dl-drawn`).nth(1).evaluate((host) => host.shadowRoot!.querySelector("[data-lacks]")!.textContent)).toBe("Gráfico");
  await app.command("Exportar a PDF");
  await app.dialog().getByText("En el PDF no saldrán 1 gráfico y 1 objeto incrustado").waitFor();
});

it("says apart before a PDF what is drawn simpler than in Word", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await openObjects(page, [{ simpler: ["trendline", "3d"] }, { simpler: ["3d"] }]);
  await expect.poll(() => drawn(page)).toBe(2);
  await app.command("Exportar a PDF");
  await app.dialog().getByText("En el PDF algún dibujo se verá más sencillo que en Word").waitFor();
  expect(await app.dialog().textContent()).toContain("sin el efecto 3D y la línea de tendencia. En el documento no cambia nada.");
});

it("leaves the box of a group with a result that depends on the page and was last saved", async ({ expect }) => {
  const { page } = await openApp(session);
  const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const field = (code: string, result = "") => `${mark("begin")}${code}${mark("separate")}${result}${mark("end")}`;
  const code = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
  const simple = '<w:fldSimple w:instr=" page \\* MERGEFORMAT "><w:r><w:t>2</w:t></w:r></w:fldSimple>';
  const inside = [
    field(code("IF ") + field(code(" NUM") + code("PAGES ")) + code(" = 1 a b")), field(code("IF ") + simple),
    field(code("PAGE")), simple, field(code("HYPERLINK a"), field(code("PAGE"))), field(code("IF ") + field(code("PAGEREF b"))),
  ];
  await openObjects(page, inside.map((inside) => ({ label: "group", inside })));
  await expect.poll(() => drawn(page)).toBe(4);
  expect(await page.evaluate(() => window.drawnNames.map((name) => name.split(" ")[0]).sort())).toEqual(["2", "3", "4", "5"]);
});

it("says the page in a header, open and closed", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.evaluate(() => {
    window.doclight!.draw = () => ({ html: '<p data-field="PAGE">9</p><p data-field="NUMPAGES">9</p>', width: 200, height: 100, lacks: [], fonts: [] });
  });
  await openObjects(page, [{}, {}]);
  await expect.poll(() => drawn(page)).toBe(2);
  await page.locator(`${TEXT} .dl-drawn`).first().click();
  const clipboard = (type: string, where: string) => page.evaluate(([name, selector]) => {
    const view = window as unknown as { copied: DataTransfer };
    if (name === "copy") view.copied = new DataTransfer();
    document.querySelector(selector)!.dispatchEvent(new ClipboardEvent(name, { clipboardData: view.copied, bubbles: true, cancelable: true }));
  }, [type, where]);
  await clipboard("copy", TEXT);
  await page.keyboard.press("ArrowLeft");
  await app.command("Insertar encabezado");
  const open = ".dl-story-editor .ProseMirror";
  await page.locator(open).waitFor();
  await clipboard("paste", open);
  const said = (where: string) => page.evaluate((where) => [...document.querySelectorAll(`${where} .dl-drawn`)].map((host) => host.shadowRoot!.querySelector(".dl-in")!.textContent), where);
  await expect.poll(() => said(open)).toEqual(["12"]);
  await page.keyboard.press("Escape");
  await expect.poll(() => said(".scroll:not(.is-hidden) .dl-page .dl-story")).toEqual(["12", "22"]);
});

it("asks nothing when everything is drawn, and waits for what is on its way", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.evaluate(() => {
    const later = window.requestIdleCallback;
    // The second batch takes a while.
    window.requestIdleCallback = (callback, options) => (options?.timeout === 100 ? window.setTimeout(() => callback({} as IdleDeadline), 800) : later(callback, options));
  });
  await openObjects(page, Array.from({ length: 6 }, () => ({})));
  await app.answer("a.pdf");
  await app.command("Exportar a PDF");
  await page.locator(".notice", { hasText: "Se ha creado a.pdf" }).waitFor({ timeout: 10_000 });
  expect(await drawn(page)).toBe(6);
});

it("says to a screen reader what the object is", async ({ expect }) => {
  const { page } = await openApp(session);
  await openObjects(page, [{ about: ' descr="Sales &amp;&#10;costs" title="Not this"' }, { about: ' title="By zone"' }, {}, { label: "group" }, { label: "ole", isLeft: true }, { label: "group", text: "In it" }]);
  await expect.poll(() => drawn(page)).toBe(5);
  for (const name of ["Sales & costs", "By zone", "Gráfico", "Grupo de formas", "Objeto incrustado", "Grupo de formas, In it"]) expect(await page.locator(TEXT).getByRole("img", { name, exact: true }).count(), name).toBe(1);
});

it("says which font of a drawing is missing", async () => {
  const { page } = await openApp(session);
  await openObjects(page, [{ font: "Nowhere Sans" }]);
  await page.locator(".notice", { hasText: "Nowhere Sans" }).waitFor();
});

it("waits for the fonts that only a drawing has, and names one that the browser refuses", async ({ expect }) => {
  const { page, app } = await openApp(session, [], { path: "?brokenFont=Broken+Sans" });
  await openObjects(page, [{ found: "Broken Sans" }]);
  await page.locator(".notice", { hasText: "Broken Sans" }).waitFor();
  await app.command("Exportar a PDF");
  expect(await app.dialog().textContent()).toContain("Broken Sans");
});

it("draws what is pasted in another document, and a failure leaves the box", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await openObjects(page, [{}]);
  await expect.poll(() => drawn(page)).toBe(1);
  const clipboard = (type: string) => page.evaluate(([name, selector]) => {
    const view = window as unknown as { copied: DataTransfer };
    if (name === "copy") view.copied = new DataTransfer();
    document.querySelector(selector)!.dispatchEvent(new ClipboardEvent(name, { clipboardData: view.copied, bubbles: true, cancelable: true }));
  }, [type, TEXT]);
  await app.text().click({ position: { x: 200, y: 150 } });
  await page.keyboard.press("Control+a");
  await clipboard("copy");
  await page.keyboard.press("Control+n");
  await expect.poll(() => drawn(page)).toBe(0);
  await clipboard("paste");
  await expect.poll(() => drawn(page)).toBe(1);
  await app.fail("drawObjects", "unknown");
  await openObjects(page, [{}], "other.docx");
  await expect.poll(async () => batches(app.log())).toBe(3);
  await page.waitForTimeout(200);
  expect(await page.locator(`${TEXT} .dl-raw-object`).count()).toBe(1);
});

it("finds and counts the text in a drawing", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await openObjects(page, [{ label: "textBox", text: "hidden words" }, { label: "group", text: "hidden" }]);
  await expect.poll(() => drawn(page)).toBe(2);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("hidden");
  await page.getByText(/1 (?:de|\/) 2/).first().waitFor();
  await expect.poll(() => page.locator(`${TEXT} .dl-drawn.dl-find, ${TEXT} .dl-find .dl-drawn`).count()).toBe(2);
  await page.keyboard.press("Escape");
  await app.command("Recuento de palabras");
  // "Page 0", "Page 1" and what is inside.
  await expect.poll(() => app.dialog().textContent()).toMatch(/Palabras07/);
});

it("says that an embedded file is only seen here", async () => {
  const { page } = await openApp(session);
  await openObjects(page, [{ label: "ole" }]);
  await page.locator(`${TEXT} .dl-drawn`).dblclick();
  await page.locator(".notice", { hasText: "se ve aquí como una imagen" }).waitFor();
});

it("puts a drawing on white paper when the page is dark", async ({ expect }) => {
  const { page } = await openApp(session, [], { dark: true });
  await page.evaluate(() => {
    window.doclight!.draw = () => ({ html: '<svg width="200" height="100"><path d="M0 0H9V9Z" fill="#ffffff" stroke="#000000"/></svg>', width: 200, height: 100, lacks: [], fonts: [] });
  });
  await openObjects(page, [{}, { label: "textBox" }]);
  await expect.poll(() => drawn(page)).toBe(2);
  const look = () => page.locator(`${TEXT} .dl-drawn`).evaluateAll((hosts) => hosts.map((host) => {
    const { fill, stroke } = getComputedStyle(host.shadowRoot!.querySelector("path")!);
    return [getComputedStyle(host).backgroundColor, fill, stroke];
  }));
  const [chart, box] = await look();
  expect(chart).toEqual(["rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
  // What goes with the text has the page behind, and colors for it.
  expect(box[0]).toBe("rgba(0, 0, 0, 0)");
  expect(Number(/\d+/.exec(box[1])![0])).toBeLessThan(80);
  expect(Number(/\d+/.exec(box[2])![0])).toBeGreaterThan(200);
});
