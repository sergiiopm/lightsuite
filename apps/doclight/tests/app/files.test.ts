/** Opening, saving and closing, with everything that can go wrong. Work must never be lost. */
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

it.concurrent("starts with an empty document and saves it with a name", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  expect(await app.tabs()).toEqual(["Documento 1"]);
  await page.keyboard.type("Hola mundo");
  expect(await app.dirty()).toBe(true);
  await app.answer("carta.docx");
  await page.keyboard.press("Control+s");
  await expect.poll(app.activeTab).toBe("carta");
  expect(await app.dirty()).toBe(false);
  expect(await app.saved("carta.docx")).toContain("Hola mundo");
  // Undoing back past the saved point is a change, and coming back to it is not.
  await page.keyboard.press("Control+z");
  expect(await app.dirty()).toBe(true);
  await page.keyboard.press("Control+y");
  expect(await app.dirty()).toBe(false);
  expect(errors).toEqual([]);
});

it.concurrent("an opened file takes the place of the untouched document", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await app.answer("51-proposal-en.docx");
  await page.keyboard.press("Control+o");
  await page.locator(".tab", { hasText: "51-proposal-en" }).waitFor();
  expect(await app.tabs()).toEqual(["51-proposal-en"]);
  // The same file twice goes to its tab.
  await page.keyboard.press("Control+n");
  await page.locator(".tab").nth(1).waitFor();
  await app.answer("51-proposal-en.docx");
  await page.keyboard.press("Control+o");
  await expect.poll(app.activeTab).toBe("51-proposal-en");
  expect(await app.tabs()).toHaveLength(2);
});

it.concurrent("keeps the document when saving fails, and offers another name", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("Nuevo ");
  await app.fail("saveDocx", "inUse");
  await page.keyboard.press("Control+s");
  await app.dialog().waitFor();
  expect(await app.dialog().textContent()).toContain("No se ha guardado 50-contract-es.docx");
  await app.answer("copia.docx");
  await app.dialog().getByRole("button", { name: "Guardar como…" }).click();
  await expect.poll(app.activeTab).toBe("copia");
  expect(await app.dirty()).toBe(false);
  expect(await app.saved("copia.docx")).toContain("Nuevo ");
});

it.concurrent("asks before overwriting what another program changed", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("Mio ");
  await app.fail("saveDocx", "changedOnDisk");
  await page.keyboard.press("Control+s");
  await app.dialog().waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await app.dirty()).toBe(true);
  expect(await app.saved("50-contract-es.docx")).toBeNull();
  await app.fail("saveDocx", "changedOnDisk");
  await page.keyboard.press("Control+s");
  await app.dialog().getByRole("button", { name: "Sobrescribir" }).click();
  await expect.poll(app.dirty).toBe(false);
  expect(await app.saved("50-contract-es.docx")).toContain("Mio ");
});

it.concurrent("an unknown failure says so and leaves the work unsaved", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("Texto ");
  await app.fail("saveDocx", "unknown");
  await page.keyboard.press("Control+s");
  await page.locator(".notice[data-tone=error]").waitFor();
  expect(await app.dirty()).toBe(true);
});

it.concurrent("asks before closing, and each answer does what it says", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx"]);
  await page.keyboard.type("Uno ");
  await page.keyboard.press("Control+w");
  await app.dialog().waitFor();
  await page.keyboard.press("Escape");
  expect(await app.tabs()).toHaveLength(2);
  await page.keyboard.press("Control+w");
  await app.dialog().getByRole("button", { name: "No guardar" }).click();
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);
  await page.keyboard.type("Dos ");
  // A save that fails while closing keeps the tab.
  await app.fail("saveDocx", "unknown");
  await page.keyboard.press("Control+w");
  await app.dialog().getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".notice[data-tone=error]").waitFor();
  expect(await app.tabs()).toEqual(["50-contract-es"]);
  await page.keyboard.press("Control+w");
  await app.dialog().getByRole("button", { name: "Guardar", exact: true }).click();
  await expect.poll(app.tabs).toEqual(["Documento 1"]);
  expect(await app.saved("50-contract-es.docx")).toContain("Dos ");
});

it.concurrent("closing the window goes through every document with changes", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx"]);
  await page.keyboard.type("A ");
  const close = page.evaluate(() => window.doclight!.requestClose());
  await app.dialog().getByRole("button", { name: "Cancelar" }).click();
  expect(await close).toBe(false);
  const again = page.evaluate(() => window.doclight!.requestClose());
  await app.dialog().getByRole("button", { name: "No guardar" }).click();
  expect(await again).toBe(true);
});

it.concurrent("tells when the file changed outside, and loads it again", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("Cambio ");
  await page.evaluate(() => window.doclight!.changeOnDisk({ id: "browser-1", kind: "changed" }));
  await page.evaluate(() => { for (let id = 2; id < 6; id += 1) window.doclight!.changeOnDisk({ id: `browser-${id}`, kind: "changed" }); });
  await page.locator(".notice").getByRole("button", { name: "Volver a cargar" }).click();
  await app.dialog().getByRole("button", { name: "Volver a cargar" }).click();
  await expect.poll(() => app.text().textContent()).not.toContain("Cambio ");
  expect(await app.dirty()).toBe(false);
  expect(await app.tabs()).toEqual(["50-contract-es"]);
});

it.concurrent("what is typed while the file is read again goes to it", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.evaluate(() => {
    window.doclight!.files.set("notas.md", { text: "Web nueva", encoding: "utf-8", eol: "lf" });
    window.doclight!.openFiles(["notas.md"]);
  });
  await expect.poll(() => app.text().textContent()).toBe("Web nueva");
  await page.evaluate(`import("/src/app/backend.ts").then(({ backend }) => {
    const now = backend.reload;
    backend.reload = (id) => new Promise((resolve) => setTimeout(resolve, 600)).then(() => now(id));
  })`);
  const first = () => app.text().locator("p").first().textContent();
  // Just after the focus the editor does not follow the selection yet.
  await page.waitForTimeout(250);
  for (let index = 0; index < 3; index += 1) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("ArrowLeft");
  await page.evaluate(() => { for (let id = 1; id < 6; id += 1) window.doclight!.changeOnDisk({ id: `browser-${id}`, kind: "changed" }); });
  const shown = () => page.locator(".scroll:not(.is-hidden)").getAttribute("data-document");
  const old = await shown();
  await page.locator(".notice").getByRole("button", { name: "Volver a cargar" }).click();
  await page.keyboard.type("Hola");
  for (const key of ["Backspace", "ArrowLeft", "X", "Control+v", "Delete", "!"]) await page.keyboard.press(key);
  // The one that was open gets the same text if nothing holds the keys, so the new one has to be there first.
  await expect.poll(shown).not.toBe(old);
  await expect.poll(first).toBe("HoXWeb!Web nueva");
  expect(errors).toEqual([]);
});

it.concurrent("the cursor follows its text when something was added before it", async ({ expect }) => {
  const { page, app } = await openApp(session);
  const write = (text: string) => page.evaluate((value) => window.doclight!.files.set("notas.md", { text: value, encoding: "utf-8", eol: "lf" }), text);
  await write("Uno\n\nDel puerto al fin");
  await page.evaluate(() => window.doclight!.openFiles(["notas.md"]));
  await expect.poll(() => app.text().textContent()).toContain("Del puerto");
  await page.waitForTimeout(250);
  await page.keyboard.press("Control+End");
  for (let index = 0; index < 7; index += 1) await page.keyboard.press("ArrowLeft");
  await write("Algo nuevo\n\nUno\n\nAbc Del puerto al fin");
  await page.evaluate(() => { for (let id = 1; id < 6; id += 1) window.doclight!.changeOnDisk({ id: `browser-${id}`, kind: "changed" }); });
  await page.locator(".notice").getByRole("button", { name: "Volver a cargar" }).click();
  await expect.poll(() => app.text().textContent()).toContain("Algo nuevo");
  await page.keyboard.type("X");
  await expect.poll(() => app.text().locator("p").last().textContent()).toBe("Abc Del puertoX al fin");
});

it.concurrent("a file that cannot be read again leaves the text open, with what was typed", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.evaluate(() => { for (let id = 1; id < 6; id += 1) window.doclight!.changeOnDisk({ id: `browser-${id}`, kind: "changed" }); });
  await app.fail("reload", "inUse");
  await page.locator(".notice").getByRole("button", { name: "Volver a cargar" }).click();
  await page.keyboard.type("Sigo ");
  await expect.poll(() => app.text().textContent()).toMatch(/^Sigo /);
});

it.concurrent("a key that moves the cursor just as the text gets the focus is not undone", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.keyboard.type("Uno dos");
  await page.keyboard.press("Home");
  await page.waitForTimeout(300);
  await app.text().evaluate(async (dom: HTMLElement & { editor?: { view: { focus(): void } } }) => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    dom.blur();
    await wait(50);
    // The browser says that the cursor moved when it has time for it.
    const late = (event: Event) => event.isTrusted && event.stopImmediatePropagation();
    window.addEventListener("selectionchange", late, true);
    dom.editor!.view.focus();
    getSelection()!.modify("move", "forward", "lineboundary");
    await wait(60);
    window.removeEventListener("selectionchange", late, true);
  });
  await page.keyboard.type(" tres");
  await expect.poll(() => app.text().textContent()).toBe("Uno dos tres");
});

it.concurrent("what is typed while a text file becomes a .docx goes to it", async ({ expect }) => {
  const { page, app, errors } = await openApp(session);
  await page.evaluate(() => {
    window.doclight!.files.set("notas.md", { text: "Uno dos", encoding: "utf-8", eol: "lf" });
    window.doclight!.openFiles(["notas.md"]);
  });
  await expect.poll(() => app.text().textContent()).toBe("Uno dos");
  await page.evaluate(`import("/src/app/backend.ts").then(({ backend }) => {
    const now = backend.open;
    backend.open = (...all) => new Promise((resolve) => setTimeout(resolve, 600)).then(() => now(...all));
  })`);
  await page.keyboard.press("End");
  await app.answer("notas.docx");
  await page.keyboard.press("Control+Shift+s");
  await page.waitForTimeout(150);
  await page.keyboard.type(" tres");
  await expect.poll(app.tabs).toEqual(["notas"]);
  await expect.poll(() => app.text().textContent()).toBe("Uno dos tres");
  expect(errors).toEqual([]);
});

it.concurrent("a file that cannot be read gives a clear message", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await app.fail("open", "passwordProtected");
  await page.evaluate(() => window.doclight!.openFiles(["51-proposal-en.docx"]));
  const notice = page.locator(".notice[data-tone=error]");
  await notice.waitFor();
  expect(await notice.textContent()).toContain("protegido con contraseña");
  expect(await app.tabs()).toEqual(["Documento 1"]);
});

it.concurrent("keeps recovery copies while typing and drops them when nothing is left to save", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("Copia ");
  await expect.poll(async () => (await app.log()).some((line) => line.startsWith("saveSnapshot")), { timeout: 9000 }).toBe(true);
  for (let index = 0; index < 3 && await app.dirty(); index += 1) await page.keyboard.press("Control+z");
  expect(await app.dirty()).toBe(false);
  await expect.poll(async () => (await app.log()).some((line) => line.startsWith("discardSnapshot")), { timeout: 9000 }).toBe(true);
});

it.concurrent("saves Word documents as Markdown copies, and text documents as Word ones", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await app.answer("contrato.md");
  await page.keyboard.press("Control+Shift+s");
  await page.locator(".notice").getByText("contrato.md").waitFor();
  expect(await app.activeTab()).toBe("50-contract-es");
  expect(await app.saved("contrato.md")).toContain("REUNIDOS");
  await page.evaluate(() => window.doclight!.openFiles(["contrato.md"]));
  await expect.poll(app.activeTab).toBe("contrato.md");
  await app.answer("contrato.docx");
  await page.keyboard.press("Control+Shift+s");
  await expect.poll(app.activeTab).toBe("contrato");
  expect(await app.saved("contrato.docx")).toContain("REUNIDOS");
});

it.concurrent("makes a PDF without a print dialog", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await app.answer("contrato.pdf");
  await app.command("Exportar a PDF");
  await page.locator(".notice").getByText("contrato.pdf").waitFor();
  expect((await app.log()).filter((line) => /^(print|exportPdf)/.test(line))).toEqual(["exportPdf contrato.pdf"]);
  expect(await page.locator(".dl-print-root").count()).toBe(0);
});

it.concurrent("closing the window again while it asks adds no more questions", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await page.keyboard.type("A ");
  const first = page.evaluate(() => window.doclight!.requestClose());
  await app.dialog().waitFor();
  expect(await page.evaluate(() => Promise.all([window.doclight!.requestClose(), window.doclight!.requestClose()]))).toEqual([false, false]);
  await page.keyboard.press("Escape");
  expect(await first).toBe(false);
  await page.waitForTimeout(200);
  expect(await app.dialog().count()).toBe(0);
  const last = page.evaluate(() => window.doclight!.requestClose());
  await app.dialog().getByRole("button", { name: "No guardar" }).click();
  expect(await last).toBe(true);
});

it.concurrent("Ctrl+G saves in Spanish, and Ctrl+S too", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  for (const [key, text] of [["Control+g", "Uno "], ["Control+s", "Dos "]]) {
    await page.keyboard.type(text);
    await page.keyboard.press(key);
    await expect.poll(app.dirty).toBe(false);
    expect(await app.saved("50-contract-es.docx")).toContain(text);
  }
});
