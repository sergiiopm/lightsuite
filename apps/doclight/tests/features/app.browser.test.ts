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
  // Two clicks in a row on an equation open it.
  await at.page.waitForTimeout(550);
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

it("writes where the cursor is, also in a header", async () => {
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

describe("the palette", () => {
  it.each([
    ["es", { "número de página": "Insertar número de página", plantillas: "Nuevo desde plantilla", "administrar estilos": "Gestionar estilos", hipervínculo: "Insertar enlace", "control de cambios": "Sugerir cambios", márgenes: "Configurar página", cabecera: "Insertar encabezado", imprimir: "Imprimir…", "pie de página": "Insertar pie de página", opciones: "Ajustes" }],
    ["en", { "page number": "Insert page number", templates: "New from template", "modify styles": "Manage styles", hyperlink: "Insert link", "track changes": "Suggest changes", margins: "Page setup", footnote: "Insert footnote", "format painter": "Copy formatting", options: "Settings" }],
  ])("finds by what people call things, in %s", async (language, wanted) => {
    const { page } = await openApp(session, [], { locale: language === "es" ? "es-ES" : "en-US" });
    const first: Record<string, string | null> = {};
    await page.keyboard.press("Control+k");
    for (const query of Object.keys(wanted)) {
      await page.locator("dialog.palette input").fill(query);
      first[query] = await page.locator("#palette-list [aria-selected=true] span").textContent();
    }
    expect(first).toEqual(wanted);
    await page.context().close();
  }, 30_000);
  it("has other names only for actions that exist", async () => {
    const { page } = await openApp(session);
    const missing = await page.evaluate<string[]>('Promise.all([import("/src/features/palette/synonyms.ts"), import("/src/app/commands.ts")]).then(([{ synonymIds }, { getCommand }]) => synonymIds().filter((id) => !getCommand(id)))');
    expect(missing).toEqual([]);
    await page.context().close();
  }, 30_000);
});

it("asks for the name in the first comment or change, without stopping", async () => {
  const { page, app, errors } = await openApp(session);
  const name = page.getByRole("textbox", { name: "Tu nombre" });
  await page.keyboard.type("Hola mundo");
  await app.command("sugerir cambios");
  await page.keyboard.type(" entero");
  await name.waitFor();
  // The keys are still for the text.
  await page.keyboard.type(" y más");
  await until(() => app.text().textContent(), "Hola mundo entero y más");
  await app.command("sugerir cambios");
  await page.locator("dialog.palette").waitFor({ state: "detached" });
  // For 200 ms after it gets the focus, ProseMirror takes a jump to the start for a fault of the browser and undoes it.
  await page.waitForTimeout(250);
  await page.keyboard.press("Control+Home");
  await until(() => name.count(), 0);
  await page.keyboard.press("Control+Alt+m");
  await page.keyboard.type("Un comentario");
  await shot(page, "sign");
  expect(await page.locator(".fx-note[data-active]").evaluate((note) => [...note.querySelectorAll("input, textarea")].filter((field) => field.getBoundingClientRect().right > note.getBoundingClientRect().right + 0.5).length)).toBe(0);
  await name.fill("Ana Ruiz");
  await page.keyboard.press("Enter");
  await until(() => page.evaluate(() => document.activeElement?.tagName ?? null), "TEXTAREA");
  await page.keyboard.press("Control+Enter");
  await until(async () => (await page.locator(".fx-note-head b").allTextContents()).join(), "Ana Ruiz,Ana Ruiz");
  await until(() => name.count(), 0);
  await page.keyboard.press("Control+Home");
  await shot(page, "signed");
  expect(errors).toEqual([]);
  await page.context().close();
}, 30_000);

it.each([["Doclight", "Doclight 1.2.3", 0], ["Doclight Beta", "Doclight Beta 1.2.3", 1]])("%s says its name and its version", async (name, full, marks) => {
  const { page, errors } = await openApp(session, [], { path: `?product=${name}` });
  await until(() => page.title(), `Documento 1 - ${name}`);
  expect(await page.locator(".edition").allTextContents()).toEqual(marks ? ["Beta"] : []);
  await page.keyboard.press("Control+,");
  await until(() => page.locator(".fx-about span").textContent(), full);
  await shot(page, `about-${marks}`);
  expect(errors).toEqual([]);
  await page.context().close();
});

it("says what a document has and what can be done with it", async () => {
  const { page, app } = await openApp(session);
  await page.route("**/fixtures/controls.json", async (route) => {
    const blank = await (await route.fetch({ url: route.request().url().replace("controls", "blank") })).json();
    await route.fulfill({ json: { ...blank, preserved: [{ kind: "contentControl", count: 4 }, { kind: "watermark", count: 3 }, { kind: "columns", count: 2 }, { kind: "pageBorder", count: 1 }] } });
  });
  await app.answer("controls.docx");
  await page.keyboard.press("Control+o");
  await page.locator(".notice").waitFor();
  const notice = () => page.locator(".notice").allTextContents().then((all) => all.join());
  const text = await notice();
  expect(text).toMatch(/^Contiene una marca de agua\. Doclight lo conserva al guardar, pero no lo edita\. Tiene 4 controles de contenido\. Aquí puedes cambiar su texto\./);
  expect(text).toContain("un borde de página hecho con dibujos. Doclight lo conserva al guardar, pero no lo muestra ni lo imprime.");
  // It takes its room from the page and leaves the keys in the text.
  const [page1, strip] = await Promise.all([page.locator(".canvas-documents").boundingBox(), page.locator(".notices").boundingBox()]);
  expect(page1!.y + page1!.height).toBeLessThanOrEqual(strip!.y);
  await app.text().click({ position: { x: 200, y: 200 } });
  await page.locator(".notice p").click();
  expect(await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(true);
  await shot(page, "notice");
  await page.context().close();
});

/** Text on screen with less contrast than 4.5 to 1, over the color that is really behind it. */
const faint = (page: Page) => page.evaluate(() => {
  const paint = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  const read = (color: string, over = [255, 255, 255]) => {
    paint.fillStyle = `rgb(${over.join()})`;
    paint.fillRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (color: number[]) => {
    const [r, g, b] = color.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const found = new Set<string>();
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const element = texts.currentNode.parentElement!;
    if (!texts.currentNode.textContent!.trim() || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || element.closest(".dl-doc, :disabled, [aria-disabled=true], style, script, option")) continue;
    const box = element.getBoundingClientRect();
    if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
    const chain: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) chain.unshift(node);
    let back = [255, 255, 255];
    let opacity = 1;
    for (const node of chain) {
      back = read(getComputedStyle(node).backgroundColor, back);
      opacity *= Number(getComputedStyle(node).opacity);
    }
    const ink = read(getComputedStyle(element).color, back).map((value, index) => value * opacity + back[index] * (1 - opacity));
    const [high, low] = [light(ink), light(back)].sort((a, b) => b - a);
    const ratio = (high + 0.05) / (low + 0.05);
    if (ratio < 4.5) found.add(`${ratio.toFixed(2)} ${element.className || element.tagName} "${texts.currentNode.textContent!.trim().slice(0, 30)}"`);
  }
  return [...found];
});
it.each([false, true])("every text of the window can be read, dark %s", async (dark) => {
  const { page, app } = await openApp(session, ["31-tracked-text-es.docx"], { dark });
  const found: Record<string, string[]> = {};
  const look = async (name: string) => { await page.waitForTimeout(250); found[name] = await faint(page); };
  await look("document");
  await page.keyboard.press("Control+a");
  await look("mixed styles");
  await page.keyboard.press("Control+k");
  await look("palette");
  await page.keyboard.type("zanahoria");
  await look("empty palette");
  await page.keyboard.press("Escape");
  await app.tool("Insertar").click();
  await look("insert menu");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+n");
  await look("empty document");
  for (const [command, name] of [["ajustes", "Ajustes"], ["fuente y efectos", "Fuente"], ["configurar página", "Configurar página"], ["combinar correspondencia", "Combinar correspondencia"], ["buscar y reemplazar", "fx-find"]]) {
    await app.command(command);
    await opens(page, name);
    await look(name);
    await page.keyboard.press("Escape");
    if (name === "Combinar correspondencia") await page.locator(".ui-side").getByRole("button", { name: "Cerrar" }).click();
  }
  expect(Object.fromEntries(Object.entries(found).filter(([, list]) => list.length))).toEqual({});
  await page.context().close();
}, 40_000);
