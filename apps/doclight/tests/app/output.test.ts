/** PDF and printing: what is asked before, and that nothing waits for ever or ends in silence. */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, it, vi } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
});
afterAll(() => session.close());

const PROPOSAL = "51-proposal-en.docx";
const REPORT = "52-long-report-es.docx";
const calls = (log: string[], name: string) => log.filter((line) => line.startsWith(name)).length;
const notice = (page: Page, text: string) => page.locator(".notice", { hasText: text });
/** The app answers: a letter goes into the document. */
const isAlive = async (page: Page) => {
  const text = page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror");
  await text.click({ position: { x: 200, y: 150 } });
  await page.keyboard.type("still here");
  await text.getByText("still here").first().waitFor();
  return (await page.locator(".dl-printing").count()) === 0;
};

describe("before the pages leave", () => {
  it("says what is not drawn, once for the PDF and once for the printer", async ({ expect }) => {
    const { page, app, errors } = await openApp(session, [PROPOSAL]);
    await page.evaluate(() => void (window.print = () => {}));
    await app.command("Exportar a PDF");
    await app.dialog().getByText("En el PDF no saldrá 1 gráfico").waitFor();
    expect(await app.dialog().textContent()).toContain("Sigue en el documento y se ve en Word");
    await app.dialog().getByRole("button", { name: "Cancelar" }).click();
    await expect.poll(() => app.dialog().count()).toBe(0);
    expect(calls(await app.log(), "exportPdf") + calls(await app.log(), "pickSave")).toBe(0);

    await app.answer("a.pdf", "a.pdf");
    await app.command("Exportar a PDF");
    await app.dialog().getByRole("button", { name: "Crear el PDF igualmente" }).click();
    await expect.poll(async () => calls(await app.log(), "exportPdf")).toBe(1);
    await notice(page, "Se ha creado a.pdf").waitFor();
    await app.command("Exportar a PDF");
    await expect.poll(async () => calls(await app.log(), "exportPdf")).toBe(2);

    await page.keyboard.press("Control+p");
    await app.dialog().getByText("No se imprimirá 1 gráfico").waitFor();
    await app.dialog().getByRole("button", { name: "Imprimir igualmente" }).click();
    await expect.poll(async () => calls(await app.log(), "print")).toBe(1);
    await page.keyboard.press("Control+p");
    await expect.poll(async () => calls(await app.log(), "print")).toBe(2);
    expect(errors).toEqual([]);
  });

  it("puts the missing font in the same question", async ({ expect }) => {
    const { app } = await openApp(session, [], { path: `?open=${PROPOSAL}&missingFont=Calibri` });
    await app.answer("a.pdf");
    await app.command("Exportar a PDF");
    await app.dialog().getByText("En el PDF no saldrá 1 gráfico").waitFor();
    expect(await app.dialog().textContent()).toContain("Además falta la fuente Calibri");
    await app.dialog().getByRole("button", { name: "Crear el PDF igualmente" }).click();
    await expect.poll(async () => calls(await app.log(), "exportPdf")).toBe(1);
    expect(await app.dialog().count()).toBe(0);
  });

  it("asks about the font also before printing", async () => {
    const { page, app } = await openApp(session, [], { path: `?open=${REPORT}&missingFont=Calibri` });
    await page.keyboard.press("Control+p");
    await app.dialog().getByText("Falta la fuente Calibri").waitFor();
    await app.dialog().getByText("Se imprime con una fuente parecida").waitFor();
  });
});

describe("whatever fails", () => {
  for (const [name, method, use, text] of [
    ["the dialog for the file", "pickSave", "Exportar a PDF", "No se ha creado el PDF"],
    ["the PDF", "exportPdf", "Exportar a PDF", "No se ha creado el PDF"],
    ["the printer", "print", "Imprimir", "No se ha podido imprimir"],
  ]) {
    it(`says that ${name} failed, and the app goes on`, async ({ expect }) => {
      const { page, app, errors } = await openApp(session, [REPORT]);
      await app.answer("a.pdf");
      await app.fail(method, "unknown");
      await app.command(use);
      await notice(page, text).waitFor();
      expect(await isAlive(page)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  it("makes the PDF without a broken picture, and says it", async ({ expect }) => {
    const { page, app } = await openApp(session, [], { path: "" });
    await page.route("**/media/52-long-report-es/**", (route) => route.fulfill({ contentType: "image/png", body: "no" }));
    await page.goto(`${session.url}?open=${REPORT}`);
    await app.text().waitFor();
    await app.answer("a.pdf");
    await app.command("Exportar a PDF");
    await notice(page, "5 imágenes no se han podido leer").waitFor();
    expect(calls(await app.log(), "exportPdf")).toBe(1);
    expect(await isAlive(page)).toBe(true);
  });

  it("brings the pictures that are far from the window", async ({ expect }) => {
    const { page, app } = await openApp(session, [REPORT]);
    const waiting = () => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".dl-stage img[src]")].filter((image) => !image.complete).length);
    expect(await waiting()).toBeGreaterThan(0);
    await app.answer("a.pdf");
    await app.command("Exportar a PDF");
    await notice(page, "Se ha creado a.pdf").waitFor();
    expect(await notice(page, "podido leer").count()).toBe(0);
  });

  it("goes on without a picture that never answers", async ({ expect }) => {
    const { page, app } = await openApp(session, [REPORT]);
    await page.route("**/media/52-long-report-es/**", () => {});
    await page.clock.install();
    await app.answer("a.pdf");
    await app.command("Exportar a PDF");
    await expect.poll(() => page.locator("html.dl-printing").count()).toBe(1);
    await page.clock.runFor(1500);
    await notice(page, "Preparando las páginas").waitFor();
    await page.clock.runFor(15_000);
    await notice(page, "5 imágenes no se han podido leer").waitFor();
    expect(calls(await app.log(), "exportPdf")).toBe(1);
    expect(await notice(page, "Preparando las páginas").count()).toBe(0);
  });

  it("gives up on a PDF that never ends", async ({ expect }) => {
    const { page, app } = await openApp(session, [REPORT]);
    await page.clock.install();
    await app.answer("a.pdf");
    await page.evaluate(() => window.doclight!.silence("exportPdf"));
    await app.command("Exportar a PDF");
    await expect.poll(async () => calls(await app.log(), "exportPdf")).toBe(1);
    // Another one meanwhile does nothing but say so.
    await app.command("Exportar a PDF");
    await notice(page, "Preparando las páginas").waitFor();
    expect(calls(await app.log(), "exportPdf")).toBe(1);
    await page.clock.runFor(291_000);
    await notice(page, "Tarda demasiado").waitFor();
    expect(await page.locator(".dl-printing").count()).toBe(0);
    await page.clock.resume();
    expect(await isAlive(page)).toBe(true);
  });

  it("does not wait for ever for the fonts", async ({ expect }) => {
    const { page, app } = await openApp(session, [], { path: `?open=${REPORT}&silent=findFonts` });
    await page.clock.install();
    await app.answer("a.pdf");
    await app.command("Exportar a PDF");
    await page.waitForTimeout(200);
    await page.clock.runFor(8500);
    await expect.poll(async () => await app.dialog().count() || calls(await app.log(), "exportPdf")).toBe(1);
  });
});
