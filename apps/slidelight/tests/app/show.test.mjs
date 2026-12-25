/** Presenting, the palette, the theme and the areas. `--shots <folder>` also leaves pictures of the window. */
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { decks, hands, place, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true }).then(() => rm(path.join(shots, "guion.pptx"), { force: true }));
const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  return t;
};
const TEXT = `El mercado abre por la tarde
Propuesta de reforma para el mercado de Abastos de Villaluz
> Buenas tardes. En dieciocho minutos os enseño cómo puede abrir el mercado también por la tarde, sin cerrar ni un solo día.

A las dos, la plaza se vacía
31 grados en la plaza a las tres de la tarde, en junio
0 sitios donde sentarse a comer lo que se compra
9 de los 42 puestos quieren abrir después de comer
> No es falta de clientes. Es que nada invita a quedarse.

Siete de cada diez visitas llegan antes de las doce
72 % de las visitas, en un día laborable
Recuento propio en octubre de 2026

Qué cambia
- Sombra en la plaza
  - Toldos que se recogen con viento
  - Doce plátanos en el lado sur
- Mesas para comer lo que se compra
- Persianas que se abren por separado
- Un horario de tarde que cada puesto elige

Gracias`;
const paste = (t, text) => t.page.evaluate((plain) => {
  const data = new DataTransfer();
  data.setData("text/plain", plain);
  document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
const shoot = async (t, name) => {
  if (!shots) return;
  await t.page.mouse.move(0, 0);
  for (const dark of [false, true]) {
    if (dark) await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
    for (const [width, height] of [[1440, 900], [820, 900]]) {
      await t.page.setViewportSize({ width, height });
      await t.page.waitForTimeout(450);
      await t.page.screenshot({ path: path.join(shots, `${name}-${width}${dark ? "-oscuro" : ""}.png`) });
    }
  }
  await t.press("Control+k");
  await t.type("claro y oscuro");
  await t.press("Enter");
  await t.page.setViewportSize({ width: 1440, height: 900 });
};
/** Slide on the screen while presenting. */
const shown = async (t) => {
  // On a busy PC the slide comes a little after its number.
  await t.page.waitForFunction(() => document.querySelector(".present .slide")?.shadowRoot?.querySelector(".p"));
  return t.page.evaluate(() => [...document.querySelector(".present .slide").shadowRoot.querySelectorAll(".p")][0]?.textContent);
};

export const failed = await run("show", {
  async "a whole text is a deck"(t) {
    await t.page.setViewportSize({ width: 1440, height: 900 });
    await paste(t, TEXT);
    await until(async () => (await t.status()) === "Diapositiva 5 de 5", "not five slides");
    for (const [index, look] of ["cover", "columns", "figure", "text"].entries()) {
      await t.page.click(`.blk:nth-child(${index + 1}) .ti`);
      await t.lookIs(look);
    }
    await shoot(t, "lista");
    await t.page.click(".blk:nth-child(2) .ti");
    await t.lookIs("columns");
    await shoot(t, "guion");
  },
  async "is saved for PowerPoint to look at"(t) {
    await t.press("Control+s");
    await t.answer(shots ? path.join(shots, "guion.pptx") : p.file("guion.pptx"));
    await t.clean();
  },
  async "presents from the start, there and back, and leaves where it was"(t) {
    await t.press("F5");
    await t.page.waitForSelector(".present[open][data-at='1']");
    assert.equal(await shown(t), "El mercado abre por la tarde");
    await t.press("ArrowRight", "Space");
    await t.page.waitForSelector(".present[data-at='3']");
    await t.press("PageUp");
    await t.page.waitForSelector(".present[data-at='2']");
    assert.equal(await shown(t), "A las dos, la plaza se vacía");
    if (shots) await t.page.screenshot({ path: path.join(shots, "presentar.png") });
    await t.press("End");
    await t.page.waitForSelector(".present[data-at='5']");
    await t.press("ArrowRight");
    await t.page.waitForSelector(".present-end");
    await t.press("ArrowLeft", "ArrowLeft");
    await t.page.waitForSelector(".present[data-at='4']");
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
    assert.equal(await t.status(), "Diapositiva 4 de 5");
    assert.equal(await t.page.evaluate(() => document.activeElement.classList.contains("ProseMirror")), true);
    await t.press("Shift+F5");
    await t.page.waitForSelector(".present[data-at='4']");
    await t.press("Escape");
  },
  async "hidden slides are passed over, unless one starts there"(t) {
    await t.page.click(".blk:nth-child(3) .ti");
    await t.press("Control+k");
    await t.type("ocultar");
    await t.press("Enter");
    await t.page.waitForSelector(".status-hidden");
    assert.equal(await t.page.evaluate(() => document.querySelectorAll(".blk.skip").length), 1);
    await t.press("F5");
    await t.page.waitForSelector(".present[data-at='1']");
    await t.press("ArrowRight", "ArrowRight");
    await t.page.waitForSelector(".present[data-at='4']");
    assert.equal(await shown(t), "Qué cambia");
    await t.press("End");
    await t.page.waitForSelector(".present[data-at='5']");
    await t.press("Escape");
    await t.page.click(".blk:nth-child(3) .ti");
    await t.press("Shift+F5");
    await t.page.waitForSelector(".present[data-at='3']");
    assert.equal(await shown(t), "Siete de cada diez visitas llegan antes de las doce");
    await t.press("Escape");
    await t.press("Control+z");
    await t.page.waitForSelector(".status-hidden", { state: "detached" });
  },
  async "Ctrl+K finds actions and slides"(t) {
    await t.press("Control+k");
    await t.type("dos plaza");
    await t.press("Enter");
    await until(async () => (await t.status()) === "Diapositiva 2 de 5", "did not go");
    await t.press("Control+k");
    await t.type("titulo y texto");
    await t.press("Enter");
    await t.lookIs("text");
    await t.press("Control+z");
    await t.lookIs("columns");
    await t.press("Control+k");
    if (shots) await t.page.waitForTimeout(200).then(() => t.page.screenshot({ path: path.join(shots, "paleta.png") }));
    await t.press("Escape");
  },
  async "F6 goes around, and every button has a name"(t) {
    const seen = [];
    for (let times = 0; times < 4; times++) {
      await t.press("F6");
      seen.push(await t.page.evaluate(() => ["live", "looks", "bar", "text"].find((name) => document.activeElement.closest(`.${name}`))));
    }
    assert.deepEqual(seen, ["live", "looks", "bar", "text"]);
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll("button")].filter((button) => !(button.ariaLabel || button.innerText.trim())).map((button) => button.outerHTML)), []);
  },
  async "a text that does not fit says so"(t) {
    await t.page.click(".blk:nth-child(4) .li >> nth=0");
    await t.press("End");
    await t.type(` ${"una sombra muy larga ".repeat(110)}`);
    await t.page.waitForSelector(".blk.over", { timeout: 5000 });
    await shoot(t, "lleno");
    await t.press("Control+z");
    await t.page.waitForSelector(".blk.over", { state: "detached" });
  },
  async "a deck of others, in pictures"(t) {
    await t.press("Control+o");
    await t.answer(path.join(decks, "01-text.pptx"));
    await t.page.waitForSelector(".thumbs [aria-current]");
    await t.page.click(".thumbs li:nth-child(2) button");
    await shoot(t, "importada");
  },
}, await start());
await p.clean();
process.exit(failed);
