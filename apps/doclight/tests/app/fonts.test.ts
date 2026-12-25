/** What the app says when a font of a document is not on this PC. */
import { afterAll, beforeAll, it, vi } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
});
afterAll(() => session.close());

const exported = (log: string[]) => log.filter((line) => line.startsWith("exportPdf")).length;

it("names a missing font, and asks before the page numbers and the PDF", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, [], { path: "?open=52-long-report-es.docx&missingFont=Calibri" });
  await page.locator(".notice", { hasText: "Este PC no tiene la fuente Calibri" }).waitFor();

  await page.keyboard.press("F9");
  await app.dialog().getByText("Falta la fuente Calibri").waitFor();
  expect(await app.dialog().textContent()).toContain("Los números de página se calculan con una fuente parecida");
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await app.dirty()).toBe(false);

  await app.answer("informe.pdf");
  await app.command("Exportar a PDF");
  await app.dialog().getByRole("button", { name: "Cancelar" }).click();
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(exported(await app.log())).toBe(0);

  await app.command("Exportar a PDF");
  await app.dialog().getByRole("button", { name: "Crear el PDF igualmente" }).click();
  await expect.poll(async () => exported(await app.log())).toBe(1);
  // Said once for each use.
  await app.answer("informe.pdf");
  await app.command("Exportar a PDF");
  await expect.poll(async () => exported(await app.log())).toBe(2);
  expect(errors).toEqual([]);
});

it("a font that the browser refuses counts as missing, also in a document without a file", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, [], { path: "?open=52-long-report-es.docx&brokenFont=Calibri" });
  await page.locator(".notice", { hasText: "Este PC no tiene la fuente Calibri" }).waitFor();
  await page.keyboard.press("F9");
  await app.dialog().getByText("Falta la fuente Calibri").waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await app.dirty()).toBe(false);
  await app.command("Exportar a PDF");
  await app.dialog().getByText("Falta la fuente Calibri").waitFor();
  await app.dialog().getByRole("button", { name: "Cancelar" }).click();

  // The numbers written in one that was never saved stay in it too.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+n");
  await expect.poll(app.tabs).toHaveLength(2);
  await page.keyboard.press("Control+v");
  await expect.poll(async () => (await app.text().textContent())!.length).toBeGreaterThan(1000);
  await page.keyboard.press("F9");
  await app.dialog().getByText("Falta la fuente Calibri").waitFor();
  expect(errors).toEqual([]);
});

it("says nothing when the fonts are there or the document is new", async ({ expect }) => {
  const { page, app } = await openApp(session, [], { path: "?open=52-long-report-es.docx&missingFont=Aptos" });
  await page.keyboard.press("Control+n");
  await expect.poll(app.tabs).toHaveLength(2);
  await page.waitForTimeout(600);
  expect(await page.locator(".notice", { hasText: "fuente" }).count()).toBe(0);
  await app.answer("informe.pdf");
  await app.command("Exportar a PDF");
  await expect.poll(async () => exported(await app.log())).toBe(1);
});
