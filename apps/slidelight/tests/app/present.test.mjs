/** Presenting on two screens, one of them made up. See `screens.rs` and `trouble.rs`. */
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { hands, place, run, screen, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const plug = (...list) => writeFile(path.join(p.data, "screens"), JSON.stringify(list));
const t = hands(await p.start([]));
await t.page.waitForSelector(".script-page .text");
await t.page.waitForTimeout(300);
const audience = () => t.page.context().pages().find((page) => page.url().includes("show.html"));
const seen = async (page) => page?.evaluate(() => {
  const surface = document.querySelector(".surface");
  if (!surface) return "nothing";
  if (surface.dataset.blank) return surface.dataset.blank;
  return document.querySelector(".present-end") ? "end" : surface.querySelector(".slide")?.shadowRoot.querySelector(".p")?.textContent ?? "empty";
}).catch(() => "gone");
const audienceSees = (text) => until(async () => (await seen(audience())) === text, `the audience does not see ${text}`).catch(async (error) => { throw new Error(`${error.message} but ${await seen(audience())}`); });
const noAudience = () => until(async () => !audience() || (await seen(audience())) === "gone", "the window of the audience stays");
const said = () => t.page.textContent(".present-roll [aria-current]");
/** Nowhere while the window is being made. */
const place2 = async () => (await audience()?.evaluate(() => [screenX, screenY, innerWidth, innerHeight].map((n) => Math.round(n * devicePixelRatio))).catch(() => null)) ?? [];

const mainAt = () => t.page.evaluate(() => [screenX, screenY].map((n) => Math.round(n * devicePixelRatio)));

const TEXT = `El mercado abre por la tarde
Propuesta de reforma para el mercado de Abastos de Villaluz
> Buenas tardes. En dieciocho minutos os enseño cómo puede abrir el mercado también por la tarde, sin cerrar ni un solo día.

A las dos, la plaza se vacía
31 grados en la plaza a las tres de la tarde, en junio
0 sitios donde sentarse a comer lo que se compra
> No es falta de clientes. Es que nada invita a quedarse.

Siete de cada diez visitas llegan antes de las doce
72 % de las visitas, en un día laborable
> Fijaos en esta cifra. Siete de cada diez. A partir de las doce pagamos luz, limpieza y vigilancia para tres de cada diez visitas.

Qué cambia
- Sombra en la plaza
- Mesas para comer lo que se compra

Gracias`;

const failed = await run("present", {
  async "with one screen, the script can be asked for"() {
    await t.page.setViewportSize({ width: 1440, height: 900 });
    await t.page.evaluate((plain) => {
      const data = new DataTransfer();
      data.setData("text/plain", plain);
      document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, TEXT);
    await until(async () => (await t.status()) === "Diapositiva 5 de 5", "not five slides");
    await t.press("Alt+F5");
    await t.page.waitForSelector('.present[data-view="script"][data-at="1"]');
    assert.match(await said(), /^Buenas tardes/);
    await t.press("v");
    await t.page.waitForSelector('.present[data-view="slide"] .slide');
    await t.press("ArrowRight", "v");
    await t.page.waitForSelector('.present[data-view="script"][data-at="2"]');
    assert.match(await said(), /^No es falta/);
    assert.equal(audience(), undefined);
    // What is said now stays at the same height.
    const height = () => t.page.evaluate(() => { const roll = document.querySelector(".present-roll"); return (document.querySelector(".present-roll [aria-current]").getBoundingClientRect().top - roll.getBoundingClientRect().top) / roll.clientHeight; });
    for (const key of ["PageDown", "PageDown", "PageUp"]) {
      await t.press(key);
      await until(async () => Math.abs(await height() - 0.26) < 0.01, `not at its height: ${await height()}`);
    }
    await t.page.click('.present-roll p:has-text("Gracias")');
    await t.page.waitForSelector('.present[data-at="5"]');
    assert.equal(await t.page.textContent(".desk h2:nth-of-type(2)"), "Es la última");
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
    assert.equal(await t.status(), "Diapositiva 5 de 5");
  },
  async "with two, the slide goes to the other one and the script stays"() {
    await plug(screen(1), screen(2, { width: 1280, height: 720, scale: 1.5 }));
    await t.press("F5");
    await t.page.waitForSelector('.present[data-view="script"][data-at="1"]');
    await audienceSees("El mercado abre por la tarde");
    assert.deepEqual(await place2(), [1600, 0, 1280, 720]);
    await t.press("PageDown");
    await audienceSees("A las dos, la plaza se vacía");
    // The focus stays with the script.
    assert.equal(await t.page.evaluate(() => document.querySelector(".present").contains(document.activeElement)), true);
  },
  async "keys and clicks on the slide of the audience count too"() {
    await audience().keyboard.press("ArrowRight");
    await t.page.waitForSelector('.present[data-at="3"]');
    await audience().mouse.click(200, 200);
    await t.page.waitForSelector('.present[data-at="4"]');
    await audience().mouse.click(200, 200, { button: "right" });
    await t.page.waitForSelector('.present[data-at="3"]');
  },
  async "black, white and a number"() {
    await t.press("b");
    await audienceSees("black");
    await t.press("w");
    await audienceSees("white");
    await t.press("PageDown");
    await audienceSees("Siete de cada diez visitas llegan antes de las doce");
    await t.press("5");
    await t.page.waitForSelector('.present-typed:has-text("Ir a la 5")');
    await t.press("Enter");
    await audienceSees("Gracias");
    await t.press("PageDown");
    await audienceSees("end");
    await t.press("2", "Enter");
    await audienceSees("A las dos, la plaza se vacía");
  },
  async "how it looks"() {
    if (!shots) return;
    await t.press("PageDown");
    await t.page.waitForTimeout(300);
    for (const width of [1440, 820]) {
      await t.page.setViewportSize({ width, height: width === 1440 ? 900 : 1000 });
      await t.page.waitForTimeout(400);
      await t.page.screenshot({ path: path.join(shots, `presentador-${width}.png`) });
    }
    await t.page.setViewportSize({ width: 1440, height: 900 });
    await audience().screenshot({ path: path.join(shots, "publico.png") });
    await t.press("PageUp");
  },
  async "the screens can be swapped"() {
    await t.page.click('.desk .ui-button:has-text("Cambiar pantallas")');
    // Its place comes first and its size after.
    await until(async () => (await place2()).join() === "0,0,1600,900", "the slide does not come here");
    // On a screen that is not there it keeps its frame, which nobody sees, of 8 pixels.
    assert.ok(Math.abs((await mainAt())[0] - 1600) < 9, `the script is at ${await mainAt()}`);
    await audienceSees("A las dos, la plaza se vacía");
    await t.page.click('.desk .ui-button:has-text("Cambiar pantallas")');
    await until(async () => (await place2()).join() === "1600,0,1280,720", `the slide does not go back: ${await place2()}`);
    assert.ok(Math.abs((await mainAt())[0]) < 9, `the script is at ${await mainAt()}`);
  },
  async "a screen that goes leaves the script here, and one that comes takes the slide"() {
    await plug(screen(1));
    await noAudience();
    await t.page.waitForSelector('.present[data-view="script"][data-at="2"] .present-alone');
    await t.press("PageDown");
    await t.page.waitForSelector('.present[data-at="3"]');
    await plug(screen(1), screen(2));
    await audienceSees("Siete de cada diez visitas llegan antes de las doce");
    await until(async () => (await place2()).join() === "1600,0,1600,900", "not all of its screen");
    // Another resolution halfway.
    await plug(screen(1), screen(2, { width: 1024, height: 768 }));
    await until(async () => (await place2()).join() === "1600,0,1024,768", "does not follow its screen");
  },
  async "a slide that loads again asks where it was"() {
    await audience().reload();
    await audienceSees("Siete de cada diez visitas llegan antes de las doce");
  },
  async "Esc leaves from any of the two, and everything is as before"() {
    await audience().keyboard.press("Escape").catch(() => {});
    await t.page.waitForSelector(".present", { state: "detached" });
    await noAudience();
    assert.equal(await t.status(), "Diapositiva 3 de 5");
    const before = async () => (await t.ask("window")).split(" ").slice(0, 4).join(" ");
    await until(async () => (await before()) !== "0 0 1600 900", "still covers the screen");
    const home = await before();
    for (let i = 0; i < 3; i++) {
      await t.press("F5");
      await t.page.waitForSelector(".present[data-at]");
      if (i) await audienceSees("El mercado abre por la tarde");
      await t.press("Escape");
      await t.page.waitForSelector(".present", { state: "detached" });
    }
    await noAudience();
    await until(async () => (await before()) === home, `not in its place: ${await before()} and not ${home}`);
  },
  async "one screen that becomes two while presenting"() {
    await plug(screen(1));
    await t.press("F5");
    await t.page.waitForSelector('.present[data-view="slide"] .slide');
    await plug(screen(1), screen(2));
    await t.page.waitForSelector('.present[data-view="script"]');
    await audienceSees("El mercado abre por la tarde");
    await t.press("Escape");
    await noAudience();
  },
  async "with the screens of this computer"() {
    await rm(path.join(p.data, "screens"));
    await t.press("F5");
    await t.page.waitForSelector(".present[data-at='1']");
    await t.page.waitForTimeout(1500);
    const view = await t.page.getAttribute(".present", "data-view");
    console.log(`      ${view}, main ${await mainAt()}, audience ${audience() ? await place2() : "none"}`);
    if (view === "script") await audienceSees("El mercado abre por la tarde");
    await t.press("Escape");
    await noAudience();
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
