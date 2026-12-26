/** What decks made by others bring: charts, fonts of Office and what is told when something is missing. `--shots <folder>` leaves pictures. */
import assert from "node:assert/strict";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DISK, decks, hands, parts, place, run, screen, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
await copyFile(path.join(decks, "12-foreign.pptx"), p.file("ajena.pptx"));
await copyFile(path.join(decks, "01-text.pptx"), p.file("propia.pptx"));
const t = hands(await p.start([p.file("ajena.pptx")]));
const notices = () => t.page.evaluate(() => [...document.querySelectorAll(".notice")].map((one) => one.innerText));
const go = async (index) => {
  await t.page.waitForSelector(`.thumbs li:nth-child(${index + 1}) button`);
  await t.page.evaluate((nth) => document.querySelectorAll(".thumbs button")[nth].click(), index);
  await until(() => t.page.evaluate((nth) => document.querySelectorAll(".thumbs button")[nth].ariaCurrent && document.querySelector(".live .slide")?.shadowRoot.querySelector("section"), index), "not drawn");
};
/** In the live slide and in its thumbnail. */
const count = (index, selector) => t.page.evaluate(([nth, what]) => [".live .slide", `.thumbs li:nth-child(${nth + 1}) .slide`].map((host) => document.querySelector(host).shadowRoot.querySelectorAll(what).length), [index, selector]);
await t.page.waitForSelector(".live .slide");

export const failed = await run("foreign", {
  "charts are drawn, on the slide and in the thumbnail": async () => {
    for (const [index, drawn] of [[0, 4], [1, 3]]) {
      await go(index);
      await until(async () => (await count(index, "svg text")).every((n) => n > 10), "no letters of charts");
      await until(async () => (await count(index, ".x0")).every((n) => n === 4 - drawn), "boxes instead of charts");
    }
  },
  "what is missing is told once, and with names": async () => {
    await until(async () => (await notices()).length >= 2, "nothing told");
    const said = (await notices()).join("\n");
    assert.match(said, /no tiene (la fuente|las fuentes) .*Slidelight Unknown/);
    assert.match(said, /Un gráfico u objeto no se dibuja aquí/);
    if (shots) for (const dark of [false, true]) {
      if (dark) await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
      for (const [width, height] of [[1440, 900], [820, 900]]) for (const index of [0, 2]) {
        await t.page.setViewportSize({ width, height });
        await go(index);
        await t.page.waitForTimeout(400);
        await t.page.screenshot({ path: path.join(shots, `foreign-${index + 1}-${width}-${dark ? "dark" : "light"}.png`) });
      }
    }
  },
  "the box of what is not drawn says what it is, and the PDF warns of it": async () => {
    await go(1);
    const word = (host) => t.page.evaluate((selector) => {
      const box = document.querySelector(selector)?.shadowRoot.querySelector(".x0");
      return box && [getComputedStyle(box, "::before").content, getComputedStyle(box).borderTopColor];
    }, host);
    assert.equal((await word(".live .slide"))[0], '"Gráfico radial"');
    assert.equal((await word(".thumbs li:nth-child(2) .slide"))[0], "none");
    await t.press("Control+p");
    await t.page.waitForSelector(".print-gaps");
    assert.match(await t.page.innerText(".print-gaps"), /Una diapositiva no sale completa\s+Diapositiva 2\s+Gráfico radial/);
    if (shots) for (const dark of [false, true]) {
      await t.page.evaluate((value) => { document.documentElement.dataset.theme = value ? "dark" : "light"; }, dark);
      await t.page.waitForTimeout(300);
      await t.page.screenshot({ path: path.join(shots, `aviso-pdf-${dark ? "dark" : "light"}.png`) });
    }
    // On paper nothing is written in its place.
    await writeFile(path.join(p.data, "trouble"), "paper 1");
    await t.choose("Imprimir…");
    await until(() => t.page.evaluate(() => document.querySelectorAll(".print-root .print-slide").length === 4), "no pages");
    assert.deepEqual(await word(".print-root > :nth-child(3) .print-slide"), ["none", "rgba(0, 0, 0, 0)"]);
    // Again and again: the app may not be waiting for it when the pages are there.
    await until(() => t.page.evaluate(() => { window.dispatchEvent(new Event("afterprint")); return !document.querySelector(".print-root"); }), "the pages stay");
    await rm(path.join(p.data, "trouble"));
  },
  "a font of Office is read where it is, and only when a slide asks for it": async () => {
    await go(2);
    const faces = () => t.page.evaluate(() => [...document.fonts].filter((face) => /aptos display/i.test(face.family)).map((face) => face.status));
    const all = await faces();
    // A PC without Office has none, and says so.
    if (!all.length) return assert.match((await notices()).join("\n"), /Aptos Display/);
    await until(async () => (await faces()).includes("loaded"), `not loaded: ${await faces()}`);
    assert.doesNotMatch((await notices()).join("\n"), /Aptos Display/);
    const unused = await t.page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length / document.fonts.size);
    assert.ok(unused < 0.5, `most fonts were loaded: ${unused}`);
  },
  "saved without changes, everything in it is the same": async () => {
    await t.press("Control+Shift+s");
    await t.answer(p.file("copia.pptx"));
    await until(async () => (await parts(p.file("copia.pptx")).catch(() => [])).length > 0, "not written", DISK);
    assert.deepEqual(await parts(p.file("copia.pptx")), await parts(path.join(decks, "12-foreign.pptx")));
  },
  "charts are on paper too": async () => {
    await t.press("Control+p");
    await t.page.waitForSelector(".print-paper .print-slide");
    const letters = () => t.page.evaluate(() => [...document.querySelectorAll(".print-paper *")].reduce((sum, host) => sum + (host.shadowRoot?.querySelectorAll("svg text").length ?? 0), 0));
    await until(async () => (await letters()) > 10, "no charts on paper");
    await t.press("Escape");
  },
  "the audience sees them, in a window of its own": async () => {
    await writeFile(path.join(p.data, "screens"), JSON.stringify([screen(1), screen(2)]));
    await go(1);
    await t.press("Shift+F5");
    const audience = () => t.page.context().pages().find((page) => page.url().includes("show.html"));
    const letters = () => audience()?.evaluate(() => document.querySelector(".surface .slide")?.shadowRoot.querySelectorAll("svg text").length ?? 0).catch(() => 0);
    await until(async () => (await letters()) > 10, "no charts for the audience");
    await t.press("ArrowRight");
    const ready = () => audience().evaluate(() => {
      const office = [...document.fonts].filter((face) => /aptos display/i.test(face.family));
      return !!document.querySelector(".surface .slide")?.shadowRoot.querySelector("table") && (!office.length || office.some((face) => face.status === "loaded"));
    });
    await until(ready, "the audience does not have the font");
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
  },
  "a deck that has everything tells nothing": async () => {
    await t.press("Control+o");
    await t.answer(p.file("propia.pptx"));
    await until(async () => (await t.tabs()).includes("*propia"), "not open");
    await t.page.waitForTimeout(1500);
    assert.doesNotMatch((await notices()).join("\n"), /propia.*fuente/);
  },
}, t);
await p.clean();
process.exit(failed);
