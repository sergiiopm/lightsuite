/** The bar, the menus, the keys and the small editors, over real documents. */
import type { Editor } from "@tiptap/core";
import type { Page } from "playwright";
import { afterAll, beforeAll, it, vi } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
  // The first page compiles the modules for the rest.
  await (await openApp(session)).page.context().close();
});
afterAll(() => session.close());

it.concurrent("formats the selection and shows mixed states", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("uno dos");
  await app.selectBack(3);
  await app.tool("Negrita").click();
  await expect.poll(() => app.tool("Negrita").getAttribute("aria-pressed")).toBe("true");
  await app.selectBack(2);
  await expect.poll(() => app.tool("Negrita").getAttribute("aria-pressed")).toBe("mixed");
  // The text keeps the focus all the time.
  await page.keyboard.press("End");
  await page.keyboard.type(" tres");
  expect(await app.text().textContent()).toBe("uno dos tres");
  await page.keyboard.press("Control+a");
  // The browser tells the editor a moment later.
  await page.locator(".status", { hasText: "3 de 3" }).waitFor();
  await page.locator(".size input").fill("20");
  await page.keyboard.press("Enter");
  await expect.poll(() => app.text().locator("p").first().evaluate((element) => {
    while (element.firstElementChild) element = element.firstElementChild as HTMLElement;
    return getComputedStyle(element).fontSize;
  })).toMatch(/^26\.6/);
  expect(await app.text().textContent()).toBe("uno dos tres");
  await app.tool("Color de texto").click();
  await app.menu().getByRole("menuitemradio", { name: "#B3261E" }).click();
  await expect.poll(() => app.text().innerHTML()).toMatch(/color/);
  expect(errors).toEqual([]);
});

it.concurrent("applies styles by their localized name, from the menu and from the palette", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.keyboard.type("Capítulo");
  await page.locator(".pick-style").click();
  await app.menu().getByText("Título 1", { exact: true }).click();
  await expect.poll(() => page.locator(".pick-style").textContent()).toBe("Título 1");
  await expect.poll(() => page.locator(".outline button").allTextContents()).toEqual(["Capítulo"]);
  await app.command("estilo titulo 2");
  await expect.poll(() => page.locator(".pick-style").textContent()).toBe("Título 2");
});

it.concurrent("Spanish shortcuts align, and the palette opens and closes with Ctrl+K", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.keyboard.type("Texto");
  await page.keyboard.press("Control+t");
  await expect.poll(() => app.text().locator("p").first().evaluate((element) => getComputedStyle(element).textAlign)).toBe("center");
  await page.keyboard.press("Control+q");
  await expect.poll(() => app.text().locator("p").first().evaluate((element) => getComputedStyle(element).textAlign)).toMatch(/left|start/);
  await page.keyboard.press("Control+k");
  expect(await page.locator("dialog.palette[open]").count()).toBe(1);
  await page.keyboard.press("Control+k");
  expect(await page.locator("dialog.palette[open]").count()).toBe(0);
  await page.keyboard.type("!");
  expect(await app.text().textContent()).toBe("Texto!");
});

it.concurrent("inserts a table of the size chosen and changes the bar", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await app.tool("Insertar").click();
  await app.menu().getByText("Tabla", { exact: true }).click();
  const grid = page.locator(".table-size-grid");
  const box = (await grid.boundingBox())!;
  await grid.click({ position: { x: (box.width / 10) * 3.5, y: (box.height / 8) * 1.5 } });
  await expect.poll(() => app.text().locator("td").count()).toBe(8);
  await page.locator(".tools[data-context=table]").waitFor();
  await app.tool("Fila debajo").click();
  expect(await app.text().locator("tr").count()).toBe(3);
  await page.keyboard.type("celda");
  // The bar puts the cursor in the row it adds.
  expect(await app.text().locator("tr").nth(1).locator("td").first().textContent()).toBe("celda");
  await app.tool("Eliminar").click();
  await app.menu().getByText("Eliminar tabla").click();
  expect(await app.text().locator("table").count()).toBe(0);
  await page.locator(".tools[data-context=text]").waitFor();
  expect(errors).toEqual([]);
});

it.concurrent("edits a header in place, and one undo takes it all back", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx"]);
  await page.locator(".dl-story-hit").first().dblclick();
  await page.locator(".tools[data-context=header]").waitFor();
  await page.keyboard.press("End");
  await page.keyboard.type(" final");
  await page.waitForTimeout(700);
  await page.keyboard.type(" dos");
  await page.keyboard.press("Escape");
  await page.locator(".tools:not([data-context=header])").waitFor();
  const headers = () => page.locator(".dl-story[data-kind=header]").first().textContent();
  await expect.poll(headers).toContain("final dos");
  expect(await app.dirty()).toBe(true);
  await page.keyboard.press("Control+z");
  await expect.poll(headers).not.toContain("final");
  expect(await app.dirty()).toBe(false);
  expect(errors).toEqual([]);
});

it.concurrent("saving while a header is open saves what is in it", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.locator(".dl-story-hit").first().dblclick();
  await page.locator(".tools[data-context=header]").waitFor();
  await page.keyboard.type("ZZ");
  await page.keyboard.press("Control+s");
  await expect.poll(() => app.saved("50-contract-es.docx")).toContain("ZZ");
  expect(await page.locator(".tools[data-context=header]").count()).toBe(1);
});

it.concurrent("creates a footer with a page number in a document without one", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Cuerpo");
  await app.command("numero de pagina");
  await page.locator(".tools[data-context=footer]").waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.locator(".dl-story[data-kind=footer]").first().textContent()).toBe("1");
  await page.keyboard.type("!");
  expect(await app.text().textContent()).toBe("Cuerpo!");
  expect(errors).toEqual([]);
});

it.concurrent("inserts a footnote and writes in it", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Dato");
  await page.keyboard.press("Control+Alt+o");
  await page.locator(".tools[data-context=footnote]").waitFor();
  await page.keyboard.type("Fuente propia");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.locator(".dl-note-slice").first().textContent()).toContain("Fuente propia");
  await page.keyboard.type(" final");
  expect(await app.text().textContent()).toContain(" final");
  expect(errors).toEqual([]);
});

it.concurrent("the outline goes to a heading and follows the page", async ({ expect }) => {
  const { page } = await openApp(session, ["52-long-report-es.docx"]);
  const current = () => page.locator(".outline [aria-current]").textContent();
  await page.locator(".outline button").getByText("Apartado 4.2").click();
  await expect.poll(current).toBe("Apartado 4.2");
  await page.locator(".scroll").evaluate((element) => { element.scrollTop = 0; });
  await expect.poll(current).toBe("Capítulo 1");
  await page.locator(".scroll").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(current).toBe("Apartado 6.3");
});

it.concurrent("moves, closes and lists tabs", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx", "12-tables-basic-en.docx"]);
  const order = ["50-contract-es", "51-proposal-en", "12-tables-basic-en"];
  expect(await app.tabs()).toEqual(order);
  const box = async (index: number) => (await page.locator(".tab").nth(index).boundingBox())!;
  const [first, last] = [await box(0), await box(2)];
  await page.mouse.move(first.x + 30, first.y + 20);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 10, last.y + 20, { steps: 8 });
  await page.mouse.up();
  expect(await app.tabs()).toEqual(["51-proposal-en", "12-tables-basic-en", "50-contract-es"]);
  await page.keyboard.press("Control+Tab");
  await page.locator(".tab").nth(1).click({ button: "middle" });
  await expect.poll(app.tabs).toEqual(["51-proposal-en", "50-contract-es"]);
});

it.concurrent("takes a tab past the one at each end, whatever their widths", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx"]);
  const tab = (index: number) => page.locator(".tab").nth(index);
  const drag = async (from: number, by: number) => {
    const { x, y } = (await tab(from).boundingBox())!;
    await page.mouse.move(x + 30, y + 20);
    await page.mouse.down();
    await page.mouse.move(x + 30 + by, y + 20, { steps: 8 });
    await page.mouse.up();
    return app.tabs();
  };
  const [one, two] = ["50-contract-es", "51-proposal-en"];
  for (const [first, second] of [[90, 220], [160, 160]]) {
    await tab(0).evaluate((element, width) => { element.style.cssText = `flex: none; width: ${width}px`; }, first);
    await tab(1).evaluate((element, width) => { element.style.cssText = `flex: none; width: ${width}px`; }, second);
    // Less than half of the other one leaves it where it was.
    expect(await drag(1, 10 - first / 2)).toEqual([one, two]);
    expect(await drag(1, -first)).toEqual([two, one]);
    expect(await drag(0, first)).toEqual([one, two]);
    expect(await drag(0, second)).toEqual([two, one]);
    expect(await drag(1, -second)).toEqual([one, two]);
  }
});

it.concurrent("everything in the bar is still at hand in a narrow window", async ({ expect }) => {
  const { page, app } = await openApp(session, [], { viewport: { width: 800, height: 700 } });
  const overflow = await page.evaluate(() => {
    const bar = document.querySelector(".bar")!;
    return bar.scrollWidth - bar.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
  await page.keyboard.type("Texto");
  await app.tool("Más herramientas").click();
  await page.locator(".more-tools").getByRole("button", { name: "Espaciado" }).click();
  await app.menu().getByText("Doble").click();
  await expect.poll(() => app.text().locator("p").first().evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(30);
  expect(await page.locator(".more-tools").getByRole("button", { name: "Deshacer" }).count()).toBe(1);
});

it.concurrent.for(["es-ES", "en-US"])("the words of the bar go before its tools, and nothing moves in a list (%s)", async (locale, { expect }) => {
  const { page, errors } = await openApp(session, [], { viewport: { width: 1180, height: 700 }, locale });
  const look = () => page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".bar")!;
    const tools = bar.querySelector<HTMLElement>(".tools")!;
    const at = (item: Element) => `${item.getAttribute("data-group") ?? item.getAttribute("aria-label")} ${Math.round(item.getBoundingClientRect().left)}`;
    return {
      look: tools.dataset.look, font: Boolean(bar.querySelector(".pick-font")), more: Boolean(tools.querySelector(":scope > button")),
      fits: bar.scrollWidth <= bar.clientWidth && tools.scrollWidth <= tools.clientWidth,
      words: bar.querySelectorAll(".ui-tool-text").length, places: [...tools.children, ...bar.children].map(at).filter((place) => !/^(levels|null|M)/.test(place)),
    };
  });
  // The size of the window when it opens for the first time.
  expect(await look()).toMatchObject({ font: true, more: false, fits: true });
  const widths = Array.from({ length: 33 }, (_, index) => 700 + index * 25);
  const seen = async (order: number[]) => {
    const all = new Map<number, Awaited<ReturnType<typeof look>>>();
    for (const width of order) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      all.set(width, await look());
    }
    return all;
  };
  const text = await seen(widths);
  for (const [width, { fits, more, words }] of text) expect([width, fits, more && words > 0]).toEqual([width, true, false]);
  expect([text.get(700)!.look, text.get(1500)!.look]).toEqual(["icons", "words"]);
  // The same on the way back: what it shows depends on the width alone.
  const back = await seen([...widths].reverse());
  for (const width of widths) expect(back.get(width)).toEqual(text.get(width));
  await page.keyboard.type("- uno");
  await page.locator(".tools[data-context=list]").waitFor();
  const list = await seen(widths);
  for (const width of widths) expect(list.get(width)!.places).toEqual(text.get(width)!.places);
  expect(errors).toEqual([]);
});

it.concurrent("what is beside the tools stays in its place when a picture is selected", async ({ expect }) => {
  const { page, app } = await openApp(session, ["17-images-inline-es.docx"], { viewport: { width: 1440, height: 700 } });
  const places = () => page.evaluate(() => [...document.querySelectorAll(".bar > button")].map((button) => Math.round(button.getBoundingClientRect().left)));
  const widths = [1440, 1280, 1180, 1000, 900];
  const text: number[][] = [];
  for (const width of widths) { await page.setViewportSize({ width, height: 700 }); await page.waitForTimeout(50); text.push(await places()); }
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.text().locator(".dl-image-box").first().click();
  await page.locator(".tools[data-context=image]").waitFor();
  for (const [index, width] of widths.entries()) { await page.setViewportSize({ width, height: 700 }); await page.waitForTimeout(50); expect([width, await places()]).toEqual([width, text[index]]); }
});

it.concurrent("the context menu works on what is under the pointer", async ({ expect }) => {
  const { page, app } = await openApp(session, ["12-tables-basic-en.docx"]);
  await app.text().locator("td").nth(5).click({ button: "right" });
  await app.menu().getByText("Fila encima").click();
  await expect.poll(() => app.text().locator("table").first().locator("tr").count()).toBe(5);
});

it.concurrent("changes theme, zoom, view and language", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.getByRole("button", { name: "Oscuro" }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.getByRole("button", { name: "Acercar" }).click();
  await expect.poll(() => page.locator(".status-zoom").textContent()).toBe("110 %");
  await page.getByRole("button", { name: "Vista web" }).click();
  await page.locator(".dl-web").waitFor();
  await page.getByRole("button", { name: "Vista de páginas" }).click();
  await app.command("interfaz en ingles");
  await expect.poll(() => page.locator(".pick-style").textContent()).toMatch(/Title|Body/);
  await page.keyboard.press("Control+l");
  expect(await app.dirty()).toBe(true);
});

it.concurrent("the page stays still when the first change appears and the last one goes", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  const place = async () => Math.round((await page.locator(".dl-sheet").first().boundingBox())!.x);
  const before = await place();
  await app.tool("Sugerir cambios").click();
  await page.locator(".scroll .ProseMirror").first().focus();
  await page.keyboard.type("Nuevo");
  await page.locator(".fx-note").first().waitFor();
  expect(await place()).toBe(before);
  // And the note fits beside it.
  const note = (await page.locator(".fx-note").first().boundingBox())!;
  expect(note.x + note.width).toBeLessThanOrEqual(1440);
  await page.keyboard.press("Control+z");
  await expect.poll(() => page.locator(".fx-note").count()).toBe(0);
  expect(await place()).toBe(before);
  expect(errors).toEqual([]);
});

it.concurrent("Escape closes a menu opened with the pointer, one at a time, and then types on", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Hola");
  await app.tool("Insertar").click();
  await app.menu().waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.locator(".ui-pop:popover-open").count()).toBe(0);
  await page.keyboard.type("!");
  expect(await app.text().textContent()).toBe("Hola!");
  expect(errors).toEqual([]);
});

it.concurrent("Shift+F3 changes case, and goes to the previous match while the search is open", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("uno dos uno");
  await app.selectBack(3);
  await page.keyboard.press("Shift+F3");
  expect((await app.text().textContent())!.toLowerCase()).toBe("uno dos uno");
  expect(await app.text().textContent()).not.toBe("uno dos uno");
  const changed = await app.text().textContent();
  await page.keyboard.press("Control+f");
  await page.locator("input:focus").waitFor();
  await page.keyboard.type("uno");
  await page.waitForTimeout(300);
  await page.keyboard.press("Shift+F3");
  await page.keyboard.press("Shift+F3");
  expect(await app.text().textContent()).toBe(changed);
  expect(errors).toEqual([]);
});

it.concurrent("copies without the colors of the text and of its style", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Rojo");
  await page.keyboard.press("Control+a");
  await app.command("estilo titulo 1");
  await page.keyboard.press("Control+a");
  await app.tool("Color de texto").click();
  await app.menu().getByRole("menuitemradio", { name: "#B3261E" }).click();
  await app.tool("Negrita").click();
  await page.keyboard.press("Control+a");
  await page.evaluate(() => {
    const copied: Record<string, string>[] = [];
    Object.assign(window, { copied });
    // After every other listener, so it sees what was written. Copying stops the event, so it asks on the way in.
    const set = DataTransfer.prototype.setData;
    DataTransfer.prototype.setData = function (type, value) {
      copied.push({ type, value });
      set.call(this, type, value);
    };
  });
  const copied = () => page.evaluate(() => (window as unknown as { copied: { type: string; value: string }[] }).copied.splice(0));
  await page.keyboard.press("Control+c");
  const usual = await copied();
  expect(usual.find(({ type }) => type === "text/html")!.value).toMatch(/color:/);
  await page.keyboard.press("Control+Shift+c");
  const plain = await copied();
  expect(plain.map(({ type }) => type)).toEqual(["text/html", "text/plain", "application/x-doclight+json"]);
  expect(plain[0].value).not.toMatch(/color/);
  expect(plain[0].value).toContain("Rojo");
  expect(plain[1].value).toBe("Rojo");
  expect(JSON.parse(plain[2].value).content[0].content[0].marks?.map((mark: { type: string }) => mark.type) ?? []).not.toContain("color");
  // The document keeps them, and the usual copy goes on as before.
  await page.keyboard.press("Control+c");
  expect((await copied()).find(({ type }) => type === "text/html")!.value).toMatch(/color:/);
  expect(errors).toEqual([]);
});

it.concurrent("the page number in an open footer is the one of its page, and saving keeps the field", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["52-long-report-es.docx"]);
  await app.command("apartado 1.2");
  const sheet = page.locator(".dl-page[data-page='3'] .dl-story[data-kind=footer]");
  await sheet.waitFor();
  const shown = await sheet.textContent();
  expect(shown).toMatch(/^3 \/ 20/);
  await sheet.scrollIntoViewIfNeeded();
  await page.locator(".dl-page[data-page='3'] .dl-story-hit").last().dblclick();
  await page.locator(".tools[data-context=footer]").waitFor();
  const editor = page.locator(".dl-story-editor .ProseMirror");
  expect(await editor.textContent()).toBe(shown);
  await page.keyboard.press("End");
  await page.keyboard.type(" fin");
  await page.keyboard.press("Escape");
  await expect.poll(() => sheet.textContent()).toBe(`${shown} fin`);
  await page.keyboard.press("Control+s");
  await expect.poll(() => app.saved("52-long-report-es.docx")).toContain(" fin");
  const saved = JSON.parse((await app.saved("52-long-report-es.docx"))!);
  const footer = Object.values(saved.parts.stories).map((story) => JSON.stringify(story)).find((story) => story.includes(" fin"))!;
  expect(footer).toContain('"kind":"page"');
  expect(footer).toContain('"kind":"numPages"');
  expect(errors).toEqual([]);
});

/** Puts these blocks in the document that is open, as if they had come in the file. */
const fill = (page: Page, content: unknown[]) => page.evaluate((blocks) => {
  const { editor } = document.querySelector(".scroll:not(.is-hidden) .dl-stage > .ProseMirror") as HTMLElement & { editor: Editor };
  editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, blocks.map((block) => editor.schema.nodeFromJSON(block))));
}, content);
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const t = (text: string) => ({ type: "text", text });
const math = { type: "math", attrs: { omml: '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x</m:t></m:r></m:oMath>', display: false } };
const locked = (...content: unknown[]) => ({ type: "sdtBlock", attrs: { rawSdtPr: '<w:sdtPr><w:lock w:val="contentLocked"/></w:sdtPr>' }, content });

it.concurrent("tells once why a locked part does not change, until the caret leaves it", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await fill(page, [p(t("Antes")), locked(p(t("Fijo uno")), p(t("Fijo dos"))), p(t("Entre")), locked(p(t("Otro"), math))]);
  const notice = page.locator(".notice");
  await app.caret("Fijo uno");
  await page.keyboard.type("abc");
  await expect.poll(() => notice.allTextContents()).toEqual([expect.stringContaining("ha bloqueado esta parte")]);
  const close = () => notice.getByRole("button").last().click();
  await close();
  // Closed, and still in the same control.
  await app.caret("Fijo dos");
  await page.keyboard.type("abc");
  await page.waitForTimeout(150);
  expect(await notice.count()).toBe(0);
  // Straight to another control, and back after typing outside.
  await app.caret("Otro");
  await page.keyboard.press("Home");
  await page.keyboard.type("abc");
  await notice.waitFor();
  await close();
  await app.caret("Entre");
  await page.keyboard.type("!");
  expect(await notice.count()).toBe(0);
  await app.caret("Fijo uno");
  await page.keyboard.press("Backspace");
  await notice.waitFor();
  await close();
  // An equation in there does not open its panel either.
  await app.caret("Entre");
  await app.text().locator("math").dblclick();
  await notice.waitFor();
  expect(await app.dialog().count()).toBe(0);
  expect(await app.text().textContent()).toMatch(/^AntesFijo unoFijo dosEntre!Otro/);
  expect(errors).toEqual([]);
});

it.concurrent("a double click or Enter on an equation opens it, in the text and in a header", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await fill(page, [p(t("Sea "), math, t(" un número"))]);
  const source = page.getByLabel("Fórmula en LaTeX");
  await app.text().locator("math").dblclick();
  await source.waitFor();
  expect(await source.inputValue()).toBe("x");
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  await app.text().locator("math").click();
  await page.keyboard.press("Enter");
  await source.waitFor();
  expect(await source.inputValue()).toBe("x");
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);

  await app.command("encabezado");
  const header = page.locator(".dl-stage .ProseMirror .ProseMirror, .dl-story-editor .ProseMirror, .dl-sheet .ProseMirror").first();
  await header.waitFor();
  await header.evaluate((element, block) => {
    const { editor } = element as HTMLElement & { editor: Editor };
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, editor.schema.nodeFromJSON(block)));
  }, p(t("Y "), math));
  await header.locator("math").dblclick();
  await source.waitFor();
  expect(await source.inputValue()).toBe("x");
  await source.fill("y^2");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => app.dialog().count()).toBe(0);
  await expect.poll(() => header.locator("msup").count()).toBe(1);
  expect(await app.text().locator("p").filter({ hasText: "Sea" }).locator("msup").count()).toBe(0);
  expect(errors).toEqual([]);
});

it.concurrent("a side panel writes where the cursor is after opening and leaving a header", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Cuerpo");
  await app.command("insertar simbolo");
  const symbol = page.locator(".fx-symbols button").first();
  await symbol.click();
  await expect.poll(() => app.text().textContent()).toMatch(/^Cuerpo.$/);
  const body = await app.text().textContent();
  await page.locator(".dl-story-hit").first().dblclick();
  const story = page.locator(".ProseMirror-focused");
  await page.locator("[aria-label='Numeración']").waitFor();
  await symbol.click();
  await expect.poll(() => story.textContent()).toMatch(/^.$/);
  expect(await app.text().textContent()).toBe(body);
  await page.keyboard.press("Escape");
  await symbol.click();
  await expect.poll(() => app.text().textContent()).toHaveLength(body!.length + 1);
  expect(errors).toEqual([]);
});

it.concurrent("menus and dialogs keep an equation selected, and the word count gives the keys back", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await fill(page, [p(t("Sea "), math, t(" un número")), p(t("Fin"))]);
  const selected = () => page.locator(".ProseMirror-selectednode").count();
  await app.text().locator("math").click();
  await page.locator(".mark").click();
  await app.menu().waitFor();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  expect(await selected()).toBe(1);
  // The question of the shell about a document with changes.
  await page.keyboard.press("Control+w");
  await app.dialog().waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  await page.waitForTimeout(80);
  expect(await selected()).toBe(1);
  await app.caret("Fin");
  await page.locator(".status button", { hasText: "palabras" }).click();
  await app.dialog().waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  await page.keyboard.type("al");
  await expect.poll(() => app.text().textContent()).toContain("Final");
  expect(errors).toEqual([]);
});

it.concurrent("corrects a word from the menu, keeps its format and adds words to the dictionary", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.evaluate(() => { window.doclight!.misspelled.set("arbol", ["árbol", "arlo"]); window.doclight!.misspelled.set("zzyx", []); });
  await fill(page, [p(t("El "), { type: "text", text: "arbol", marks: [{ type: "bold" }] }, t(", y zzyx."))]);
  const suggestions = () => app.menu().locator(".suggestion").allTextContents();
  const right = async (word: string) => {
    const at = await page.evaluate((text) => {
      const { editor } = document.querySelector(".scroll:not(.is-hidden) .dl-stage > .ProseMirror") as HTMLElement & { editor: Editor };
      const box = editor.view.coordsAtPos(editor.state.doc.textBetween(1, editor.state.doc.content.size - 1).indexOf(text) + 3);
      return { x: box.left, y: (box.top + box.bottom) / 2 };
    }, word);
    await page.mouse.click(at.x, at.y, { button: "right" });
    await app.menu().getByRole("menuitem", { name: "Pegar", exact: false }).first().waitFor();
  };
  await right("arbol");
  expect(await suggestions()).toEqual(["árbol", "arlo"]);
  await app.menu().getByText("árbol", { exact: true }).click();
  await page.keyboard.type("!");
  expect(await app.text().textContent()).toMatch(/^El árbol!, y zzyx\./);
  expect(await app.text().locator("p").first().innerHTML()).toMatch(/font-weight: bold[^>]*>árbol/);
  await right("zzyx");
  expect(await suggestions()).toEqual([]);
  await app.menu().getByText("Sin sugerencias").waitFor();
  await app.menu().getByText("Añadir al diccionario").click();
  await page.locator(".notice", { hasText: '"zzyx" ya está en el diccionario' }).waitFor();
  expect((await app.log()).some((line) => line.startsWith("addToDictionary zzyx"))).toBe(true);
  // Well written, and with the check turned off.
  await right("El");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.body.spellcheck).then((on) => expect(on).toBe(true));
  await page.keyboard.press("Control+,");
  await app.dialog().getByRole("tab", { name: "Escritura" }).click();
  await app.dialog().getByLabel("Revisar la ortografía").click();
  expect(await page.evaluate(() => document.body.spellcheck)).toBe(false);
  expect(errors).toEqual([]);
});

it.concurrent("the paste of the menu brings what only this app writes in the clipboard", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["30-comments-threads-en.docx"]);
  const marks = () => page.locator(".scroll:not(.is-hidden) [data-comment]").count();
  // The page gets a clipboard of its own, with the two formats that a browser gives to a menu.
  await app.text().locator("p").first().click();
  await page.keyboard.press("Control+a");
  await page.evaluate(() => {
    const data = new DataTransfer();
    document.querySelector(".scroll:not(.is-hidden) .dl-stage > .ProseMirror")!.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    const items = [new ClipboardItem(Object.fromEntries(["text/html", "text/plain"].map((type) => [type, new Blob([data.getData(type)], { type })])))];
    Object.defineProperty(navigator, "clipboard", { value: { read: async () => items } });
  });
  const source = await marks();
  expect(source).toBeGreaterThan(0);
  await page.keyboard.press("Control+n");
  await expect.poll(() => app.tabs().then((all) => all.length)).toBe(2);
  expect(await marks()).toBe(0);
  await app.text().locator("p").first().click({ button: "right" });
  await app.menu().getByRole("menuitem", { name: "Pegar", exact: false }).first().click();
  await expect.poll(marks).toBe(source);
  expect(errors).toEqual([]);
});

it.concurrent("suggestions that arrive late move nothing in the menu, also at the edges of the window", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  // Answers when the test says.
  // As text, so the import is the one of the page.
  await page.evaluate(`import("/src/app/backend.ts").then(({ backend }) => {
    const now = backend.checkWord;
    backend.checkWord = (word) => new Promise((resolve) => { window.answer = () => resolve(now(word)); });
  })`);
  for (const [word, y] of [["arbol", 235], ["arbolx", 480], ["arboly", 790]] as const) {
    await page.evaluate((text) => window.doclight!.misspelled.set(text, ["árbol", "arlo", "abro"]), word);
    await fill(page, Array.from({ length: 40 }, () => p(t(word))));
    const box = (await app.text().locator("p").first().boundingBox())!;
    await page.mouse.click(box.x + 15, y, { button: "right" });
    const item = app.menu().getByRole("menuitem").filter({ hasText: "Pegar solo el texto" });
    await item.waitFor();
    const before = (await item.boundingBox())!;
    expect(await app.menu().locator(".suggestion").count()).toBe(0);
    await page.evaluate(() => (window as unknown as { answer(): void }).answer());
    await app.menu().locator(".suggestion").first().waitFor({ state: "attached" });
    expect(Math.abs((await item.boundingBox())!.y - before.y)).toBeLessThan(1);
    const menu = (await app.menu().boundingBox())!;
    expect(menu.y).toBeGreaterThanOrEqual(8);
    expect(menu.y + menu.height).toBeLessThanOrEqual(900);
    await app.menu().locator(".suggestion").first().click();
    await expect.poll(() => app.text().textContent()).toContain("árbol");
  }
  expect(errors).toEqual([]);
});

it.concurrent("the line of the cursor stays in sight when something opens under the page", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["52-long-report-es.docx"], { viewport: { width: 1000, height: 700 } });
  await app.text().locator("p").nth(30).click();
  /** How much of the page is left under the line, in pixels. */
  const room = () => page.evaluate(() => {
    const line = getSelection()!.getRangeAt(0).getBoundingClientRect();
    return document.querySelector(".canvas-documents")!.getBoundingClientRect().bottom - line.bottom;
  });
  await page.evaluate(() => {
    const line = getSelection()!.getRangeAt(0).getBoundingClientRect();
    const scroller = document.querySelector(".scroll:not(.is-hidden)")!;
    scroller.scrollTop -= document.querySelector(".canvas-documents")!.getBoundingClientRect().bottom - line.bottom - 12;
  });
  await expect.poll(room).toBeLessThan(20);
  await page.evaluate(() => { for (let id = 1; id < 6; id += 1) window.doclight!.changeOnDisk({ id: `browser-${id}`, kind: "changed" }); });
  await page.locator(".notice", { hasText: "Volver a cargar" }).waitFor();
  await expect.poll(room).toBeGreaterThan(8);
  await page.waitForTimeout(200);
  expect(await room()).toBeGreaterThan(8);
  expect(errors).toEqual([]);
});

it.concurrent("what is typed while a new document or a panel is on its way goes there, and not to the text", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.keyboard.type("Viejo");
  // The one that was ready goes with the first, and the next ones take their time.
  await page.evaluate(`import("/src/app/backend.ts").then(({ backend }) => {
    const now = backend.newDocx;
    backend.newDocx = () => new Promise((resolve) => setTimeout(resolve, 400)).then(now);
  })`);
  for (const text of ["uno", "dos", "tres"]) {
    await page.keyboard.press("Control+n");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await page.keyboard.type("fin");
  }
  await page.locator(".tab").nth(3).waitFor();
  await expect.poll(() => app.text().locator("p").allTextContents()).toEqual(["tres", "fin"]);
  const texts = () => page.locator(".dl-stage > .ProseMirror").evaluateAll((all) => all.map((one) => [...one.querySelectorAll("p")].map((line) => line.textContent).join("/")));
  expect((await texts()).sort()).toEqual(["Viejo", "dos/fin", "tres/fin", "uno/fin"]);
  expect(errors).toEqual([]);
});

it.concurrent("a panel whose code is still loading gets the keys that opened it and the next ones", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, [], { slow: "**/EquationDialog.tsx*" });
  await fill(page, [p(t("Sea "), math, t(" un número"))]);
  await app.text().locator("math").click();
  await page.keyboard.press("Enter");
  // The equation is selected in the text, so these would replace it.
  await page.keyboard.type("+1");
  const source = page.getByLabel("Fórmula en LaTeX");
  await source.waitFor();
  await expect.poll(() => source.inputValue()).toBe("+1x");
  await page.keyboard.press("Enter");
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await app.text().textContent()).toMatch(/^Sea .*\+.* un número$/);
  expect(errors).toEqual([]);
});

it.concurrent("F6 goes from the text to the bar and round the window, and Escape comes back", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx"]);
  const area = () => page.evaluate(() => [".bar", ".outline", ".status", ".title", ".ProseMirror"].find((name) => document.activeElement?.closest(name)));
  const seen: (string | undefined)[] = [];
  for (let index = 0; index < 5; index += 1) {
    await page.keyboard.press("F6");
    seen.push(await area());
  }
  expect(seen).toEqual([".bar", ".outline", ".status", ".title", ".ProseMirror"]);
  await page.keyboard.press("Shift+F6");
  expect(await area()).toBe(".title");
  await page.keyboard.press("Escape");
  expect(await area()).toBe(".ProseMirror");
  await page.keyboard.press("F6");
  await page.keyboard.press("Escape");
  await page.keyboard.type("Sigo ");
  expect(await app.text().textContent()).toContain("Sigo ");
  expect(errors).toEqual([]);
});
