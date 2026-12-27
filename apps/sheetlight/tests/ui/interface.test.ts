import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ViteDevServer } from "vite";
import { chromiumPath } from "../grid/browser/browser-env";

/**
 * The whole interface in a browser, with the engine of the tests, used with the
 * mouse and with the keyboard. It needs a Chromium, as the tests of the grid
 * (`SHEETLIGHT_CHROMIUM`, which can be the Edge of the PC).
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe.skipIf(!chromiumPath)("interface", { timeout: 60_000 }, () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let errors: string[];

  beforeAll(async () => {
    const { createServer } = await import("vite");
    const { chromium } = await import("playwright");
    server = await createServer({ root, configFile: path.join(root, "vite.config.ts"), cacheDir: path.join(root, "node_modules/.vite/test-ui"), logLevel: "error", server: { port: 0, strictPort: false, hmr: false, watch: null } });
    await server.listen();
    browser = await chromium.launch({ executablePath: chromiumPath!, headless: true });
    // The first load compiles everything.
    await open();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  }, 60_000);

  async function open(locale = "es-ES", width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, locale });
    page = await context.newPage();
    errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`http://localhost:${(server.httpServer!.address() as { port: number }).port}/`);
    await page.waitForSelector(".sl-grid-scroller", { timeout: 60_000 });
  }

  beforeEach(async () => {
    await page.context().close();
    await open();
    return () => expect(errors).toEqual([]);
  });

  const cell = async (row: number, col: number, options?: Parameters<Page["mouse"]["click"]>[2]) => {
    const box = (await page.locator(".grid-host").boundingBox())!;
    await page.mouse.click(box.x + 33 + 64 * col + 20, box.y + 20 + 20 * row + 10, options);
  };
  const type = async (...keys: string[]) => {
    for (const key of keys) await (key.length > 1 && /^[A-Z]/.test(key) ? page.keyboard.press(key) : page.keyboard.type(key));
  };
  const place = () => page.locator(".name-box input");
  const content = () => page.locator(".formula textarea");
  const button = (name: string) => page.locator(".bar").getByRole("button", { name, exact: true });
  const until = (check: () => Promise<unknown>) => expect.poll(check, { timeout: 5000 });

  it("writes in the cells and says what is being done", async () => {
    await cell(1, 1);
    await until(() => place().inputValue()).toBe("B2");
    await type("12");
    await until(() => page.locator(".mode").innerText()).toBe("Introducir");
    await type("Enter", "30", "Enter");
    await until(() => place().inputValue()).toBe("B4");
    await type("ArrowUp");
    await until(() => content().inputValue()).toBe("30");
    await type("Shift+ArrowUp");
    await until(() => page.locator("[data-figure=sum]").innerText()).toContain("42");
  });

  it("formats with the mouse, with the keyboard and from the palette", async () => {
    await cell(0, 0);
    await type("x", "Enter", "ArrowUp");
    await button("Negrita").click();
    await until(() => button("Negrita").getAttribute("aria-pressed")).toBe("true");
    await type("Control+b");
    await until(() => button("Negrita").getAttribute("aria-pressed")).toBe("false");
    await type("Control+k", "cursiva", "Enter");
    await until(() => button("Cursiva").getAttribute("aria-pressed")).toBe("true");
    // The cells have the keyboard again.
    await type("ArrowDown");
    await until(() => place().inputValue()).toBe("A2");
  });

  it("chooses a font with the keyboard alone", async () => {
    await cell(0, 0);
    await type("F6");
    const focused = () => page.evaluate(() => document.activeElement?.closest(".bar,.formula,.status,.title")?.classList[0] ?? "cells");
    await until(focused).toBe("bar");
    await button("Fuente, Calibri").focus();
    await type("Enter", "georg", "Enter");
    await until(() => page.locator(".bar .pick-font").innerText()).toBe("Georgia");
    // The cells have the keyboard again, and F6 goes round the areas and back.
    await until(focused).toBe("cells");
    for (const area of ["bar", "formula", "status", "title", "cells"]) {
      await type("F6");
      await until(focused).toBe(area);
    }
  });

  it("makes, changes, orders and deletes conditional formats, with the keyboard too", async () => {
    await cell(0, 0);
    await type("5", "Enter", "ArrowUp");
    const side = page.locator(".ui-side");
    const press = (name: string) => side.getByRole("button", { name, exact: true }).click();
    const list = () => side.locator(".format-list .ui-item-text").allInnerTexts().then((texts) => texts.map((text) => text.split("\n")[0]));
    const chosen = () => side.locator(".format-list [aria-selected=true]").innerText();
    await type("Control+k", "resaltar", "Enter");
    // Without a value it says so, where it is missing.
    await until(() => side.innerText()).toContain("Ninguna regla");
    await type("Enter");
    await until(() => page.evaluate(() => document.activeElement?.tagName)).toBe("SELECT");
    await press("Aceptar");
    await until(() => side.locator(".ui-note[data-error]").innerText()).toBe("Falta el valor.");
    await side.getByLabel("Valor", { exact: true }).fill("=SUMA(2;1)");
    await type("Enter");
    await until(list).toEqual(["Mayor que =SUMA(2;1)"]);
    await press("Nueva regla");
    await side.getByLabel("Tipo de regla").selectOption("scale");
    await press("Aceptar");
    await until(list).toEqual(["Escala de color", "Mayor que =SUMA(2;1)"]);
    // One step to undo for each thing, and the list follows.
    await type("Alt+ArrowDown");
    await until(list).toEqual(["Mayor que =SUMA(2;1)", "Escala de color"]);
    await until(chosen).toContain("Escala de color");
    await type("ArrowUp");
    await until(chosen).toContain("Mayor que");
    await type("Enter");
    await until(() => side.locator("h2").innerText()).toBe("Cambiar regla");
    await side.getByLabel("Condición").selectOption("between");
    await side.getByLabel("Máximo").fill("1");
    await side.getByLabel("Mínimo").fill("9");
    await until(() => side.locator(".ui-note[data-error]").innerText()).toBe("El mínimo es mayor que el máximo.");
    // Escape leaves it as it was, and then closes the panel.
    await type("Escape");
    await until(list).toEqual(["Mayor que =SUMA(2;1)", "Escala de color"]);
    await type("Delete");
    await until(list).toEqual(["Escala de color"]);
    await cell(5, 5);
    await until(list).toEqual([]);
    await type("Control+z");
    await side.getByLabel("Reglas que se muestran").selectOption("sheet");
    await until(list).toEqual(["Mayor que =SUMA(2;1)", "Escala de color"]);
    await press("Cerrar");
    await until(() => side.count()).toBe(0);
    await type("9");
    await until(() => content().inputValue()).toBe("9");
  });

  it("prints the sheet, with what is chosen only for the paper", async () => {
    await cell(0, 0);
    await type("uno", "Tab", "12,5", "Enter");
    await place().fill("J60");
    await type("Enter", "lejos", "Enter");
    await page.evaluate(() => {
      window.print = () => {
        const pages = [...document.querySelectorAll<HTMLElement>("#sl-print > div")];
        Object.assign(window, { printed: pages.map((one) => [one.style.width, one.style.height, one.textContent]) });
      };
    });
    await type("Control+p");
    const dialog = page.getByRole("dialog");
    const label = () => dialog.locator(".print-pages span").innerText();
    await until(label).toBe("Página 1 de 4");
    await until(() => dialog.locator(".print-paper svg text").allTextContents()).toEqual(["uno", "12,5"]);
    await dialog.getByRole("button", { name: "Página siguiente" }).click();
    await until(label).toBe("Página 2 de 4");
    await dialog.getByLabel("Tamaño").selectOption("fitPage");
    await until(label).toBe("Página 1 de 1");
    await dialog.getByLabel("Orientación").selectOption("landscape");
    await dialog.getByLabel("Letras y números").check();
    await until(() => dialog.locator(".print-paper svg text").allTextContents()).toContain("J");
    await dialog.getByRole("button", { name: "Imprimir" }).click();
    await until(() => dialog.count()).toBe(0);
    const printed = await page.evaluate(() => (window as unknown as { printed: string[][] }).printed);
    expect(printed.map(([width, height]) => [width, height])).toEqual([["297mm", "210mm"]]);
    expect(printed[0][2]).toContain("lejos");
    expect(await page.locator("#sl-print").count()).toBe(0);
  });

  it("goes to a cell from the name box and from the palette", async () => {
    await place().click();
    await place().fill("C7");
    await type("Enter");
    await until(() => page.evaluate(() => document.activeElement?.className)).toBe("sl-grid-scroller");
    await type("5", "Enter");
    await until(() => place().inputValue()).toBe("C8");
    await type("Control+k", "d12", "Enter");
    await until(() => place().inputValue()).toBe("D12");
  });

  it("renames, adds, moves and deletes sheets", async () => {
    const names = () => page.locator(".sheet").allInnerTexts();
    await page.locator(".new-sheet").click();
    await until(async () => (await names()).length).toBe(2);
    await page.locator(".sheet").nth(1).dblclick();
    await page.keyboard.type("Datos");
    await type("Enter");
    await until(names).toEqual(["Hoja1", "Datos"]);
    const [a, b] = [await page.locator(".sheet").nth(0).boundingBox(), await page.locator(".sheet").nth(1).boundingBox()];
    await page.mouse.move(b!.x + 10, b!.y + 10);
    await page.mouse.down();
    await page.mouse.move(a!.x + 4, a!.y + 10, { steps: 6 });
    await page.mouse.up();
    await until(names).toEqual(["Datos", "Hoja1"]);
    await page.locator(".sheet").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Eliminar" }).click();
    const accept = page.locator("dialog[open] button[type=submit]");
    await accept.click({ timeout: 2000 }).catch(() => undefined);
    await until(names).toEqual(["Hoja1"]);
  });

  it("asks before losing a workbook, and without workbooks offers to open one", async () => {
    await cell(0, 0);
    await type("x", "Control+w");
    const dialog = page.locator("dialog[open]");
    await until(() => dialog.count()).toBe(1);
    await type("Escape");
    await until(() => dialog.count()).toBe(0);
    await until(() => content().inputValue()).toBe("x");
    await type("Control+w");
    await dialog.getByRole("button", { name: "No guardar" }).click();
    await until(() => page.locator(".empty h1").count()).toBe(1);
    await type("Control+n");
    await until(() => page.locator(".sl-grid-scroller").count()).toBe(1);
  });

  it("opens every menu of the bar, and Escape gives the cells back", async () => {
    await cell(2, 2);
    const menus = page.locator(".bar button[aria-haspopup]");
    for (let index = 0; index < await menus.count(); index += 1) {
      await menus.nth(index).click();
      await until(() => page.locator("[popover]:popover-open").count()).toBeGreaterThan(0);
      await type("Escape");
      await until(() => page.locator("[popover]:popover-open").count()).toBe(0);
    }
    await cell(3, 2);
    await type("ArrowDown");
    await until(() => place().inputValue()).toBe("C5");
  });

  it("formats cells in the dialog", async () => {
    await cell(0, 0);
    await type("0.5", "Enter", "ArrowUp", "Control+1");
    const dialog = page.locator("dialog[open]");
    await dialog.getByRole("option", { name: "Porcentaje" }).click();
    await dialog.getByRole("tab", { name: "Fuente" }).click();
    await dialog.getByRole("button", { name: "Aceptar" }).click();
    await until(() => dialog.count()).toBe(0);
    await until(() => page.locator(".bar .pick-number").innerText()).toBe("Porcentaje");
  });

  it("helps with the functions while a formula is written", async () => {
    await cell(4, 4);
    await type("=SUM");
    await until(() => page.locator(".functions li").count()).toBeGreaterThan(0);
    await type("Tab");
    await until(() => page.locator(".signature").count()).toBe(1);
    await type("1)", "Enter", "ArrowUp");
    await until(() => content().inputValue()).toMatch(/^=SUMA?\(1\)$/);
  });

  it("follows the language of the system and loses no tool in a narrow window", async () => {
    await page.context().close();
    await open("en-GB", 820);
    await until(() => page.locator(".sheet").first().innerText()).toBeTruthy();
    expect(await button("Bold").isVisible()).toBe(true);
    await button("More tools").click();
    await until(() => page.locator("[popover]:popover-open button").count()).toBeGreaterThan(3);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    expect(wide).toBe(true);
  });
});
