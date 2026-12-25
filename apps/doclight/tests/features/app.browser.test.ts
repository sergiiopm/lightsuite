/** Every panel inside the real application, reached as a person would. */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { openApp } from "../app/driver";
import { startSession, type Session } from "../app/session";

let session: Session;
beforeAll(async () => {
  session = await startSession();
  // The first load compiles everything.
  const { page } = await session.open();
  await page.waitForSelector(".dl-sheet", { timeout: 50_000 });
  await page.context().close();
}, 60_000);
afterAll(() => session?.close(), 40_000);

type Opened = Awaited<ReturnType<typeof openApp>>;
type Step = (at: Opened) => Promise<unknown>;
const shots = process.env.DOCLIGHT_SHOTS;
const shot = (page: Page, name: string) => (shots ? page.waitForTimeout(150).then(() => page.screenshot({ path: path.join(shots, `app-${name}.png`) })) : null);

/** What is open, whatever its kind. */
const title = (page: Page) => page.evaluate(() => {
  const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((node) => node.getClientRects().length);
  return visible("dialog[open]:not(.palette) h2")?.textContent ?? visible(".fx-link, .fx-find, .fx-crop")?.className.match(/fx-\w+/)![0] ?? visible(".ui-side h2")?.textContent ?? null;
});
/** `expect.poll` does not work in tests that run at the same time. */
async function until<T>(read: () => Promise<T>, wanted: T) {
  for (const end = Date.now() + 4000; ;) {
    const value = await read();
    if (value === wanted) return;
    if (Date.now() > end) throw new Error(`${JSON.stringify(value)} instead of ${JSON.stringify(wanted)}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}
/** As text, because the import has to run in the page and not here. */
const selection = (page: Page) => page.evaluate<string>('import("/src/app/session.ts").then(({ activeEditor }) => JSON.stringify(activeEditor().state.selection))');
const opens = (page: Page, name: string | null) => until(() => title(page), name);
const close: Step = async ({ page }) => {
  await page.keyboard.press("Escape");
  if (await title(page)) await page.locator(".ui-side").getByRole("button", { name: "Cerrar" }).click();
  await opens(page, null);
  // The keys go back to the text.
  await until(() => page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false), true);
};
const SHOWN = ".scroll:not(.is-hidden) .dl-doc";
const text: Step = ({ page }) => page.locator(`${SHOWN} p`).filter({ hasText: /.{90}/ }).first().click();
const inTable: Step = ({ page }) => page.locator(`${SHOWN} td`).nth(4).click();
const onImage: Step = ({ page }) => page.locator(`${SHOWN} .dl-image-box`).first().click();
/** Selected with the pointer, as after writing one. */
const onMath: Step = async (at) => {
  if (!(await at.page.locator(`${SHOWN} math`).count())) {
    await text(at);
    await at.page.keyboard.press("Control+Alt+q");
    await at.page.getByLabel("Fórmula en LaTeX").fill("x^2");
    await at.page.locator("dialog[open]").getByRole("button", { name: "Insertar", exact: true }).click();
    await opens(at.page, null);
    // The page is laid out again.
    await at.page.waitForTimeout(300);
  }
  await at.page.locator(`${SHOWN} math`).first().click();
};

const palette = (name: string): Step => ({ app }) => app.command(name);
const key = (keys: string): Step => ({ page }) => page.keyboard.press(keys);
const menu = (trigger: string, ...items: string[]): Step => async ({ page, app }) => {
  await page.locator(trigger).first().click();
  for (const item of items) await app.menu().getByRole("menuitem").filter({ hasText: item }).first().click();
};
const tool = (name: string): Step => ({ app }) => app.tool(name).click();
const right = (item: string): Step => async (at) => {
  const box = await at.page.evaluate(() => {
    const range = getSelection()!.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const node = document.querySelector(".ProseMirror-selectednode") ?? null;
    const from = node ? node.getBoundingClientRect() : rect;
    return { x: from.x + Math.min(10, from.width / 2), y: from.y + from.height / 2 };
  });
  await at.page.mouse.click(box.x, box.y, { button: "right" });
  await at.app.menu().getByRole("menuitem").filter({ hasText: item }).first().click();
};
const insert = (...items: string[]) => menu("[aria-label='Insertar']", ...items);
const main = (item: string) => menu(".mark", item);

const REPORT = "52-long-report-es.docx";
const walks: { file: string; at: Step; panels: Record<string, Step[]> }[] = [
  {
    file: REPORT, at: text, panels: {
      "fx-find": [key("Control+f"), key("Control+h"), palette("Buscar y reemplazar")],
      "fx-link": [key("Control+Shift+K"), palette("Insertar enlace"), insert("Enlace"), right("Enlace")],
      "Tabla de contenido": [palette("Insertar tabla de contenido"), insert("Tabla de contenido")],
      "Título de figura o tabla": [palette("título de figura"), insert("Más", "Título de figura")],
      "Marcadores": [palette("Insertar marcador"), insert("Más", "Marcador")],
      "Referencia cruzada": [palette("referencia cruzada"), insert("Más", "Referencia cruzada")],
      "Símbolos": [palette("Insertar símbolo"), insert("Más", "Símbolo")],
      "Fecha y hora": [palette("fecha y hora"), insert("Más", "Fecha y hora")],
    },
  },
  {
    file: REPORT, at: text, panels: {
      "Fuente": [key("Control+Alt+f"), palette("Fuente y efectos"), menu("[aria-label='Más formato']", "Fuente y efectos"), right("Fuente")],
      "Párrafo": [palette("Párrafo"), palette("Tabulaciones"), palette("Bordes y sombreado"), menu("[aria-label='Espaciado']", "Párrafo"), right("Párrafo")],
      "Estilos": [palette("Gestionar estilos"), palette("Crear estilo"), menu(".pick-style", "Gestionar estilos"), menu(".pick-style", "Crear estilo")],
      "Lista multinivel": [palette("Lista multinivel")],
    },
  },
  {
    file: REPORT, at: text, panels: {
      "Configurar página": [palette("Configurar página"), palette("Columnas"), palette("Sección y números"), main("Configurar página")],
      "Ecuación": [key("Control+Alt+q"), palette("Insertar ecuación"), insert("Ecuación")],
      "Combinar correspondencia": [palette("Combinar"), main("Combinar correspondencia")],
      "Nuevo desde plantilla": [palette("plantilla"), main("Nuevo desde plantilla")],
      "Ajustes": [key("Control+,"), palette("Ajustes"), main("Ajustes")],
      "Recuento de palabras": [palette("Recuento"), main("Recuento de palabras")],
    },
  },
  { file: "12-tables-basic-en.docx", at: inTable, panels: { "Propiedades de la tabla": [palette("Propiedades de la tabla"), menu("[aria-label='Opciones de tabla']", "Propiedades"), menu("[aria-label='Bordes']", "Bordes y sombreado"), right("Propiedades")] } },
  {
    file: "17-images-inline-es.docx", at: onImage, panels: {
      "fx-crop": [palette("Recortar"), tool("Recortar"), right("Recortar")],
      "Imagen": [palette("Tamaño y posición"), tool("Texto alternativo"), tool("Tamaño y posición"), right("Tamaño")],
      "Título de figura o tabla": [tool("Pie de foto")],
    },
  },
  { file: "51-proposal-en.docx", at: onMath, panels: { "Editar ecuación": [palette("Editar ecuación"), ({ page }) => page.locator(".bar button", { hasText: "Editar" }).click(), right("Editar ecuación")] } },
];

describe("opens every panel from the bar, the menus, the palette and the keys", () => {
  for (const { file, at, panels } of walks) {
    it.concurrent(`${file}, ${Object.keys(panels)[0]}`, async () => {
      const opened = await openApp(session, ["50-contract-es.docx", file]);
      const failed: string[] = [];
      for (const [name, ways] of Object.entries(panels)) {
        for (const [index, way] of ways.entries()) {
          try {
            await at(opened);
            const before = await selection(opened.page);
            await way(opened);
            await opens(opened.page, name);
            if (index === 0) await shot(opened.page, name.replace(/\W+/g, "-"));
            await close(opened);
            if (/node/.test(before)) {
              await opened.page.waitForTimeout(80);
              await until(() => selection(opened.page), before);
            }
          } catch (error) {
            failed.push(`${name} ${index}: ${String(error).split("\n").slice(0, 3).join(" ")}`);
            await shot(opened.page, `failed-${name.replace(/\W+/g, "-")}-${index}`);
            for (let press = 0; press < 3; press += 1) await opened.page.keyboard.press("Escape");
          }
        }
      }
      expect(failed).toEqual([]);
      expect(opened.errors).toEqual([]);
      await opened.page.context().close();
    }, 120_000);
  }
});

describe("keeps working when the document changes", () => {
  const side: { name: string; file: string; at: Step; open: Step }[] = [
    { name: "Símbolos", file: REPORT, at: text, open: palette("Insertar símbolo") },
    { name: "Combinar correspondencia", file: REPORT, at: text, open: palette("Combinar") },
    { name: "Imagen", file: "17-images-inline-es.docx", at: onImage, open: palette("Tamaño y posición") },
    { name: "fx-find", file: REPORT, at: text, open: key("Control+f") },
    { name: "fx-crop", file: "17-images-inline-es.docx", at: onImage, open: palette("Recortar") },
  ];
  it.concurrent.each(side)("$name", async ({ name, file, at, open }) => {
    const opened = await openApp(session, ["50-contract-es.docx", "51-proposal-en.docx", file]);
    const { page, app, errors } = opened;
    await at(opened);
    await open(opened);
    await opens(page, name);
    // To another document and back.
    await page.locator(".tab").first().click();
    await page.waitForTimeout(200);
    await shot(page, `switch-${name.replace(/\W+/g, "-")}`);
    expect([name, name === "fx-crop" ? null : ""]).toContain(await title(page));
    // What is typed after changing tab goes to the text, not to the panel.
    expect(await page.evaluate(() => document.activeElement?.className)).toContain("ProseMirror");
    await page.locator(".tab").nth(2).click();
    await page.waitForTimeout(200);
    expect([name, null]).toContain(await title(page));
    // Closing the document of the panel, and then all of them.
    for (let left = 2; left >= 0; left -= 1) {
      await page.locator(".tab[aria-selected=true] .tab-close").click();
      await until(() => page.locator(".tab").count(), Math.max(1, left));
      await page.waitForTimeout(150);
    }
    await shot(page, `closed-${name.replace(/\W+/g, "-")}`);
    await page.locator(".scroll:not(.is-hidden) .dl-doc p").first().click();
    await page.keyboard.type("Sigue vivo");
    expect(await app.text().textContent()).toContain("Sigue vivo");
    expect(errors).toEqual([]);
    await page.context().close();
  }, 60_000);
});

/** Waits for the shell: `PanelOf` gives the panels the body, not the open header. See the handoff. */
it.fails("writes where the cursor is, also in a header", async () => {
  const opened = await openApp(session, ["50-contract-es.docx"]);
  const { page, errors } = opened;
  await page.locator(".dl-story-hit").first().dblclick();
  await page.waitForSelector("[aria-label='Numeración']");
  const body = await opened.app.text().textContent();
  await opened.app.command("fecha y hora");
  await opens(page, "Fecha y hora");
  await page.locator("dialog[open]").getByRole("button", { name: "Insertar" }).click();
  await opens(page, null);
  await shot(page, "header-date");
  expect(await opened.app.text().textContent() === body).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
}, 30_000);
