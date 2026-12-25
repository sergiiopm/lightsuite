/** Everything that leaves the app: files, copies, merged letters and recovered work. Read from what was written, never from the editor. */
import type { Page } from "playwright";
import { afterAll, beforeAll, it, vi, type ExpectStatic } from "vitest";
import { openApp, type driver } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
  await (await openApp(session)).page.context().close();
});
afterAll(() => session.close());

type App = ReturnType<typeof driver>;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const wait = (page: Page, text: string) => page.getByText(text).first().waitFor();
const loseEverything = async (page: Page) => {
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+e");
  await page.keyboard.press("Delete");
  await page.keyboard.type("Limpio");
};
const images = (json: string) => [...json.matchAll(/"type":"image"/g)].length;

async function giveImage(page: Page, app: App, name: string) {
  await page.evaluate(([file, data]) => void window.doclight!.files.set(file, Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))), [name, PNG]);
  await app.answer(name);
  await app.command("Insertar imagen");
}
async function prepareMerge(page: Page) {
  await page.locator('.ui-side input[type="file"]').setInputFiles({ name: "lista.csv", mimeType: "text/csv", buffer: Buffer.from("Nombre\nAna\nLuis\n") });
  await wait(page, "2 filas");
  await page.locator(".fx-fields button").first().click();
}
const manyFiles = async (page: Page, app: App, folder: string) => {
  await page.getByLabel("Resultado").selectOption("many");
  await app.answer(folder);
  await page.getByRole("button", { name: "Guardar archivos" }).click();
};
const names = (page: Page) => page.evaluate(() => [...window.doclight!.files.keys()].filter((name) => /^C:/.test(name)));

it.concurrent("deleted comments and notes are in no file, and undo still brings them back", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["30-comments-threads-en.docx", "52-long-report-es.docx"]);
  const parts = async (name: string) => {
    const { comments, footnotes } = JSON.parse((await app.saved(name))!).parts;
    return Object.keys({ ...comments, ...footnotes }).length;
  };
  for (const name of ["52-long-report-es", "30-comments-threads-en"]) {
    await page.getByRole("tab", { name }).click();
    await loseEverything(page);
    await page.keyboard.press("Control+s");
    await expect.poll(app.dirty).toBe(false);
    expect(await parts(`${name}.docx`)).toBe(0);
    await app.answer(`${name}-copy.docx`);
    await page.keyboard.press("Control+Shift+s");
    await expect.poll(app.activeTab).toBe(`${name}-copy`);
    expect(await parts(`${name}-copy.docx`)).toBe(0);
    // The recovery copy, which only the storage of the page can show.
    await page.keyboard.type("!");
    const copy = () => page.evaluate(() => sessionStorage.getItem("doclight-snapshots") ?? "[]");
    await expect.poll(async () => JSON.parse(await copy()).length, { timeout: 9000 }).toBe(1);
    const { content } = JSON.parse(await copy())[0][1];
    expect(Object.keys({ ...content.parts.comments, ...content.parts.footnotes })).toEqual([]);
    for (let index = 0; index < 6 && (await app.text().textContent())!.length < 200; index += 1) await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+s");
    await expect.poll(() => parts(`${name}-copy.docx`)).toBeGreaterThan(2);
  }
  expect(errors).toEqual([]);
});

it.concurrent("merged letters have the images of the open document, also in the header, and nothing that was deleted", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["30-comments-threads-en.docx"]);
  await loseEverything(page);
  for (const saved of [true, false]) {
    if (!saved) {
      await page.keyboard.press("Control+n");
      await page.locator(".tab").nth(2).waitFor();
    }
    await app.command("Combinar correspondencia");
    await prepareMerge(page);
    await giveImage(page, app, "foto.png");
    await app.text().locator("img:not(.ProseMirror-separator)").first().waitFor();
    await app.command("Encabezado");
    await page.locator(".dl-story-editor .ProseMirror-focused").waitFor();
    await giveImage(page, app, "logo.png");
    await page.locator(".dl-story-editor img:not(.ProseMirror-separator)").waitFor();
    await page.keyboard.press("Escape");
    const folder = saved ? "C:\\con ruta" : "C:\\sin ruta";
    await manyFiles(page, app, folder);
    await wait(page, "Se han guardado 2 archivos");
    for (const name of ["Ana", "Luis"]) {
      const text = (await app.saved(`${folder}\\${name}.docx`))!;
      const { body, parts } = JSON.parse(text);
      expect(JSON.stringify(body)).toContain(name);
      expect(images(JSON.stringify(body))).toBe(1);
      expect(images(JSON.stringify(parts.stories))).toBe(1);
      expect(parts.comments).toEqual({});
    }
    await page.getByLabel("Resultado").selectOption("one");
    await page.getByRole("button", { name: "Crear documento" }).click();
    await expect.poll(app.activeTab).toContain("combinado");
    await expect.poll(() => app.text().locator("img:not(.ProseMirror-separator)").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).src.startsWith("blob:")))).toEqual([true, true]);
    // It has a recovery copy before anyone edits it.
    await expect.poll(async () => (await app.log()).some((line) => /^saveSnapshot .*combinado/.test(line)), { timeout: 9000 }).toBe(true);
  }
  expect(errors).toEqual([]);
});

it.concurrent("one file per row asks once before replacing, and each answer does what it says", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.evaluate(() => {
    for (const name of ["Ana", "Ana (2)"]) window.doclight!.files.set(`C:\\cartas\\${name}.docx`, { text: "a mano", encoding: "utf-8", eol: "lf" });
  });
  await app.command("Combinar correspondencia");
  await prepareMerge(page);
  await manyFiles(page, app, "C:\\cartas");
  await app.dialog().waitFor();
  expect(await app.dialog().innerText()).toMatch(/Ana\.docx/);
  expect(await app.dialog().innerText()).not.toMatch(/Luis/);
  await page.keyboard.press("Escape");
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await names(page)).toHaveLength(2);
  await manyFiles(page, app, "C:\\cartas");
  await app.dialog().getByRole("button", { name: "Conservar y numerar" }).click();
  await wait(page, "Se han guardado 2 archivos");
  expect((await names(page)).sort()).toEqual(["Ana (2)", "Ana (3)", "Ana", "Luis"].map((name) => `C:\\cartas\\${name}.docx`).sort());
  expect(await app.saved("C:\\cartas\\Ana.docx")).toContain("a mano");
  await manyFiles(page, app, "C:\\cartas");
  await app.dialog().getByRole("button", { name: "Reemplazar" }).click();
  await expect.poll(() => app.saved("C:\\cartas\\Ana.docx")).not.toContain("a mano");
  expect(await names(page)).toHaveLength(4);
  // A failure in the middle says how many there are, and why.
  await app.fail("saveDocx", "missingImage");
  await manyFiles(page, app, "C:\\otra");
  await wait(page, "Falta una de las imágenes");
  await wait(page, "Se han guardado 0 archivos");
});

it.concurrent("an image that a text file cannot read leaves its text in the Word copy, and says so", async ({ expect }) => {
  const { page, app } = await openApp(session);
  await page.evaluate(() => window.doclight!.files.set("nota.md", { text: "Hola\n\n![Un mapa](https://example.com/mapa.png)\n", encoding: "utf-8", eol: "lf" }));
  await page.evaluate(() => window.doclight!.openFiles(["nota.md"]));
  await expect.poll(app.activeTab).toBe("nota.md");
  await app.answer("nota.docx");
  await page.keyboard.press("Control+Shift+s");
  await expect.poll(app.activeTab).toBe("nota");
  await page.locator(".notice", { hasText: "Una imagen no se ha podido leer" }).waitFor();
  const saved = (await app.saved("nota.docx"))!;
  expect(images(saved)).toBe(0);
  expect(saved).toContain("Un mapa");
});

const recovering = async (page: Page, app: App, expect: ExpectStatic, files: string[]) => {
  for (const name of files) {
    await page.getByRole("tab", { name }).click();
    await page.keyboard.type("Perdido ");
    await expect.poll(async () => (await app.log()).filter((line) => line.startsWith("saveSnapshot") && line.includes(name)).length, { timeout: 9000 }).toBeGreaterThan(0);
  }
};

it.concurrent("recovers the documents one chooses, and nothing is lost with one click", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx"]);
  await recovering(page, app, expect, ["50-contract-es", "51-proposal-en"]);
  await page.goto(session.url);
  await app.dialog().waitFor();
  expect(await app.dialog().innerText()).toMatch(/50-contract-es[\s\S]*\d:\d\d/);
  await page.keyboard.press("Escape");
  await expect.poll(app.tabs).toEqual(["Documento 1"]);
  await page.reload();
  await app.dialog().getByRole("checkbox", { name: "50-contract-es" }).uncheck();
  await app.dialog().getByRole("button", { name: "Recuperar" }).click();
  await expect.poll(app.tabs).toEqual(["51-proposal-en (recuperado)"]);
  expect(await app.text().textContent()).toContain("Perdido ");
  expect(await app.dirty()).toBe(true);
  // Saved, it is the file again.
  await page.keyboard.press("Control+s");
  await expect.poll(app.tabs).toEqual(["51-proposal-en"]);
  await page.reload();
  await app.dialog().getByRole("button", { name: "Descartar" }).click();
  await wait(page, "¿Descartar esta copia?");
  await page.keyboard.press("Enter");
  await app.dialog().getByRole("checkbox", { name: "50-contract-es" }).uncheck();
  expect(await app.dialog().getByRole("button", { name: "Descartar" }).isDisabled()).toBe(true);
  await app.dialog().getByRole("checkbox", { name: "50-contract-es" }).check();
  await app.dialog().getByRole("button", { name: "Descartar" }).click();
  await wait(page, "¿Descartar esta copia?");
  await app.dialog().getByRole("button", { name: "Descartar" }).click();
  await expect.poll(() => app.dialog().count()).toBe(0);
  expect(await page.evaluate(() => sessionStorage.getItem("doclight-snapshots"))).toBe("[]");
});

it.concurrent("a recovered file that is already open says which tab it is", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx"]);
  await recovering(page, app, expect, ["50-contract-es"]);
  await page.reload();
  await app.dialog().getByRole("button", { name: "Recuperar" }).click();
  await expect.poll(app.tabs).toEqual(["50-contract-es", "50-contract-es (recuperado)"]);
  await page.locator(".notice", { hasText: "50-contract-es.docx está abierto en otra pestaña" }).waitFor();
});
