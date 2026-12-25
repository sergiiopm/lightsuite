/**
 * The worst realistic data, to look at the shell with it. Says what leaves the window or is cut.
 *   node tests/app/stress.ts <folder> [part of the name]
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { openApp } from "./driver.ts";
import { startSession } from "./session.ts";

const [folder, only = ""] = process.argv.slice(2);
await mkdir(folder, { recursive: true });

const LONG = "2026-11-03 Informe de seguimiento del convenio marco de colaboración entre el Ayuntamiento de Puertoclaro y la Mancomunidad de Valdoria (revisión jurídica) v12 FINAL definitivo.md";
const UNBROKEN = "contrato_prestacion_servicios_mantenimiento_integral_instalaciones_deportivas_municipales_lote_3_firmado_digitalmente.md";
const FONT = "Fira Sans Extra Condensed SemiBold Italic";
const titles = Array.from({ length: 300 }, (_, index) => {
  if (index === 1) return "## Obligaciones de las partes en materia de protección de datos de carácter personal y confidencialidad durante la vigencia del contrato";
  if (index === 2) return "### Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft";
  if (index === 3) return "## Qué";
  return `${"#".repeat(1 + (index % 4))} Apartado ${index + 1}`;
});
const files: Record<string, string> = {
  [LONG]: titles.map((title) => `${title}\n\nTexto del apartado.\n`).join("\n"),
  [UNBROKEN]: "Texto",
  "J.md": "Texto",
};
for (let index = 1; index <= 27; index += 1) files[`Acta de la reunión del consejo rector número ${index}.md`] = "Texto";

type View = { width: number; height: number; scale: number; lang: string; dark: boolean };
const views: View[] = [
  { width: 1440, height: 900, scale: 1, lang: "es-ES", dark: false },
  { width: 820, height: 900, scale: 1, lang: "es-ES", dark: true },
  { width: 820, height: 700, scale: 1, lang: "en-US", dark: false },
  // A laptop of 1920 by 1080 at 125 and 150 %, with the window on half of the screen.
  { width: 768, height: 824, scale: 1.25, lang: "en-US", dark: true },
  { width: 1280, height: 680, scale: 1.5, lang: "es-ES", dark: false },
  { width: 640, height: 680, scale: 1.5, lang: "es-ES", dark: false },
];

const session = await startSession();
async function check({ width, height, scale, lang, dark }: View) {
  const name = `${width}-${scale * 100}-${lang.slice(0, 2)}`;
  if (!name.includes(only)) return;
  const { page, app, errors } = await openApp(session, [], { viewport: { width, height }, deviceScaleFactor: scale, locale: lang, dark });
  const es = lang.startsWith("es");
  const shoot = async (scene: string) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(folder, `stress-${name}-${scene}.png`) });
    const found = await page.evaluate(() => {
      const problems: string[] = [];
      const shell = document.querySelectorAll<HTMLElement>(".title *, .bar *, .status *, .ui-pop:popover-open *, dialog[open] *, .notice, .notice *, .outline *, .ui-tip:popover-open, .fx-find *, .ui-side *");
      for (const element of shell) {
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height || element.closest("svg")) continue;
        const label = `${element.className || element.tagName} "${(element.textContent ?? "").slice(0, 24)}"`;
        const scrolls = (parent: HTMLElement | null): boolean => parent !== null && (/auto|scroll/.test(getComputedStyle(parent).overflow) || scrolls(parent.parentElement));
        if ((box.right > innerWidth + 1 || box.left < -1 || box.bottom > innerHeight + 1) && !scrolls(element.parentElement)) problems.push(`outside: ${label} ${Math.round(box.left)}-${Math.round(box.right)}`);
        const style = getComputedStyle(element);
        if (element.scrollWidth > element.clientWidth + 1 && element.clientWidth && style.overflowX !== "auto" && style.overflowX !== "scroll" && style.textOverflow !== "ellipsis" && !element.matches("input,select,i,.tools-room")) {
          problems.push(`cut or spilling: ${label} ${element.scrollWidth}/${element.clientWidth}`);
        }
      }
      if (document.documentElement.scrollWidth > innerWidth) problems.push("the window scrolls sideways");
      return [...new Set(problems)].slice(0, 12);
    });
    for (const problem of found) console.log(name, scene, problem);
  };
  try {
    await page.evaluate((all) => {
      for (const [file, text] of Object.entries(all)) window.doclight!.files.set(file, { text, encoding: "utf-8", eol: "lf" });
      window.doclight!.dialogs.push(Object.keys(all));
    }, files);
    await page.keyboard.press("Control+o");
    await page.waitForFunction(() => document.querySelectorAll(".tab").length >= 30, null, { timeout: 15_000 });
    await shoot("last");
    await page.locator(".tab").first().click();
    await page.locator(".pick-font, .bar [aria-haspopup]").first().waitFor();
    await page.keyboard.press("Control+Home");
    const font = page.locator(".pick-font").first();
    if (!(await font.isVisible())) await app.tool(es ? "Más herramientas" : "More tools").click();
    await page.locator(".pick-font:visible").first().click();
    await page.locator(".font-menu input").fill(FONT);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    await page.locator(".pick-font:visible").first().click({ timeout: 800 }).catch(() => undefined);
    await shoot("font");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    if (!(await page.locator(".outline").count())) await page.locator(".bar .ui-tool").first().click();
    await shoot("outline");
    if (width < 1100) await page.locator(".bar .ui-tool").first().click();
    await page.locator(".tabs-all").click();
    await shoot("tabs");
    await page.keyboard.press("Escape");
    await page.locator(".tab").first().hover();
    await page.waitForTimeout(600);
    await shoot("tip");
    await page.locator(".mark").click();
    const recent = app.menu().getByText(es ? "Recientes" : "Recent", { exact: false }).first();
    await recent.click().catch(() => undefined);
    await shoot("recent");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.keyboard.type(es ? "obligaciones" : "obligaciones");
    await shoot("palette");
    await page.keyboard.press("Escape");
    // This name has no place to break a line.
    await page.locator(".tab").nth(1).click();
    await page.keyboard.type("x");
    await page.keyboard.press("Control+w");
    await page.locator("dialog[open]").waitFor();
    await shoot("question");
    await page.keyboard.press("Escape");
    await app.fail("saveText", "accessDenied");
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(300);
    await shoot("error");
  } catch (error) {
    console.log(name, "STOPPED", String(error).split("\n").slice(0, 4).join(" "));
    await page.screenshot({ path: path.join(folder, `stress-${name}-stopped.png`) });
  }
  if (errors.length) console.log(name, "ERRORS", errors.slice(0, 3));
  await page.context().close();
}
try {
  await Promise.all([0, 1, 2].map(async (start) => {
    for (let index = start; index < views.length; index += 3) await check(views[index]);
  }));
} finally {
  await session.close();
}
