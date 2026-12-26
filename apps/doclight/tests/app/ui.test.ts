import { afterAll, beforeAll, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright";
import { app, startSession, type Session } from "./session";

let session: Session;
let page: Page;
let errors: string[];
beforeAll(async () => {
  session = await startSession(path.join(app, "tests/app/ui"));
  ({ page, errors } = await session.open({ viewport: { width: 1000, height: 640 } }));
  await page.waitForSelector(".ui-tool");
}, 60_000);
afterAll(() => session.close(), 60_000);

const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent || "");
const menu = () => page.locator(".ui-pop:popover-open[role=menu]");

it("keeps the document focused when a menu opens with the pointer, and closes on a second click", async () => {
  await page.click("#doc");
  await page.click("[aria-label='Abrir menú']");
  expect(await menu().count()).toBe(1);
  expect(await focused()).toBe("doc");
  await page.click("[aria-label='Abrir menú']");
  await expect.poll(() => menu().count()).toBe(0);
  await page.click("[aria-label='Abrir menú']");
  await menu().getByText("Georgia").click();
  expect(await focused()).toBe("doc");
  expect(await page.textContent("[aria-label='Abrir menú']")).toContain("Georgia");
});

it("works with the keyboard, without motion, and returns the focus", async () => {
  await page.focus("[aria-label='Abrir menú']");
  await page.keyboard.press("Enter");
  expect(await menu().evaluate((el) => [el.hasAttribute("data-instant"), getComputedStyle(el).opacity])).toEqual([true, "1"]);
  expect(await focused()).toBe("Georgia");
  await page.keyboard.press("ArrowUp");
  expect(await focused()).toContain("Cambria");
  await page.keyboard.press("Escape");
  await expect.poll(() => menu().count()).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Abrir menú");
});

it("opens a context menu at the pointer and closes outside", async () => {
  await page.click("#doc", { button: "right", position: { x: 100, y: 10 } });
  expect(await menu().getByText("Copiar").count()).toBe(1);
  await page.mouse.click(500, 500);
  await expect.poll(() => menu().count()).toBe(0);
});

it("traps the focus in a dialog, shows tooltips over it and gives the focus back", async () => {
  await page.click("text=Abrir diálogo");
  const dialog = page.locator("dialog[open]");
  expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).value)).toBe("Informe");
  await dialog.getByLabel("Cerrar").hover();
  await page.waitForSelector(".ui-tip:popover-open");
  await page.keyboard.press("Escape");
  expect(await dialog.count()).toBe(0);
  expect(await focused()).toBe("Abrir diálogo");
});

it("commits numbers inside their limits, with comma or point", async () => {
  const field = page.locator(".ui-side").getByLabel("Margen");
  await field.fill("3,25");
  await field.press("Enter");
  expect(await field.inputValue()).toBe("3,25");
  await field.fill("99.5");
  await field.press("Tab");
  expect(await field.inputValue()).toBe("10");
  await field.press("ArrowDown");
  expect(await field.inputValue()).toBe("9,5");
});

it("chooses in a styled select", async () => {
  await page.locator(".ui-side select").click();
  await page.locator(".ui-side option", { hasText: "Cita" }).click();
  expect(await page.locator(".ui-side select").inputValue()).toBe("c");
  expect(errors).toEqual([]);
});

it("opens a popover with a field to write in it, and Enter does not open it again", async () => {
  await page.click("[aria-label='Abrir buscador']");
  expect(await focused()).toBe("search");
  await page.keyboard.type("geo");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  expect(await page.locator(".ui-pop:popover-open").count()).toBe(0);
  expect(await page.textContent("[aria-label='Abrir buscador']")).toContain("geo");
  expect(errors).toEqual([]);
});
