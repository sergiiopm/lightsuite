/** Transitions: chosen, stored, played, and those of others kept. `--keep <folder>` leaves what was saved, for PowerPoint. */
import assert from "node:assert/strict";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { decks, hands, parts, place, run, screen, until } from "./harness.mjs";

const option = async (name) => {
  const at = process.argv.indexOf(name);
  if (at < 0) return null;
  const folder = path.resolve(process.argv[at + 1]);
  await mkdir(folder, { recursive: true });
  return folder;
};
const shots = await option("--shots");
const keep = await option("--keep");
const p = await place();
const t = hands(await p.start([]));
await t.page.waitForSelector(".script-page .text");
await t.page.waitForTimeout(300);
const own = p.file("propia.pptx");
const theirs = p.file("ajena.pptx");
await copyFile(path.join(decks, "07-motion.pptx"), theirs);

const choose = async (id) => {
  await t.page.click(".present-more");
  await t.page.click(`.ui-pop [data-command="${id}"]`);
  await t.page.waitForSelector(".ui-pop:popover-open", { state: "detached" });
};
const marked = async () => {
  await t.page.click(".present-more");
  const found = await t.page.evaluate(() => document.querySelector('.ui-pop:popover-open [aria-checked="true"]')?.textContent);
  await t.press("Escape");
  await t.page.waitForSelector(".ui-pop:popover-open", { state: "detached" });
  return found;
};
const markedIs = (text) => until(async () => (await marked()) === text, `the menu does not say ${text}`);
/** Of each slide, in the order of the parts. */
const stored = async (file) => (await parts(file)).filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
  .map(([, xml]) => (/<p:push/.test(xml) ? "push" : /<p:fade/.test(xml) ? "fade" : "none"));
const moving = (page) => page.evaluate(() => {
  const scene = document.querySelector(".scene");
  return {
    slides: [...(scene?.children ?? [])].map(({ shadowRoot }) => shadowRoot.querySelector(".p")?.textContent),
    moves: (scene?.getAnimations({ subtree: true }) ?? []).map(({ effect }) => `${Object.keys(effect.getKeyframes()[0]).find((key) => key === "opacity" || key === "transform")} ${effect.getTiming().duration}`),
  };
});
/** Stopped in the middle, whatever the load of the computer. */
const slow = (page, rate) => page.evaluate((rate) => {
  const real = window.realAnimate ??= Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const move = real.apply(this, args);
    if (rate === 0) { move.pause(); move.currentTime = args[1].duration / 2; }
    return move;
  };
}, rate);
const at = (number) => t.page.waitForSelector(`.present[data-view][data-at="${number}"]`);
const alone = (text) => until(async () => { const { slides, moves } = await moving(t.page); return slides.length === 1 && slides[0] === text && !moves.length; }, `not only ${text}`);

const failed = await run("motion", {
  async "the menu beside Presentar gives a slide its transition"() {
    await t.page.setViewportSize({ width: 1440, height: 900 });
    await t.page.evaluate((plain) => {
      const data = new DataTransfer();
      data.setData("text/plain", plain);
      document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, "Uno\nAlgo de la primera\n\nDos\nAlgo de la segunda\n\nTres\nAlgo de la tercera\n\nCuatro\nAlgo de la cuarta");
    await until(async () => (await t.status()) === "Diapositiva 4 de 4", "not four slides");
    await markedIs("Ninguna");
    await choose("pass.fade");
    await markedIs("Fundido");
    await choose("pass.all");
    await t.press("Alt+F5");
    await t.page.waitForSelector(".desk");
    assert.equal(await t.page.locator(".present-roll p").count(), 4);
    await t.page.click('.present-roll p:has-text("Tres")');
    await at(3);
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
    await markedIs("Fundido");
    await choose("pass.push");
    await markedIs("Empuje");
    await t.press("Control+s");
    await t.answer(own);
    await t.clean();
    assert.deepEqual(await stored(own), ["fade", "fade", "push", "fade"]);
    if (keep) await copyFile(own, path.join(keep, "motion-propia.pptx"));
  },
  async "it can be undone"() {
    await choose("pass.none");
    await markedIs("Ninguna");
    await t.page.click('[data-command="edit.undo"]');
    await markedIs("Empuje");
  },
  async "how the menu looks"() {
    if (!shots) return;
    for (const dark of [false, true]) {
      if (dark) await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
      for (const width of [1440, 820]) {
        await t.page.setViewportSize({ width, height: 900 });
        await t.page.waitForTimeout(300);
        await t.page.click(".present-more");
        await t.page.waitForTimeout(250);
        await t.page.screenshot({ path: path.join(shots, `transicion-${width}${dark ? "-oscuro" : ""}.png`) });
        await t.press("Escape");
      }
    }
    await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
    await t.page.setViewportSize({ width: 1440, height: 900 });
  },
  async "each slide comes in with its own, and only when going on"() {
    await t.press("F5");
    await at(1);
    await alone("Uno");
    await slow(t.page, 0);
    await t.press("ArrowRight");
    await at(2);
    await until(async () => (await moving(t.page)).slides.length === 2, "does not move");
    assert.deepEqual(await moving(t.page), { slides: ["Uno", "Dos"], moves: ["opacity 700"] });
    if (shots) await t.page.screenshot({ path: path.join(shots, "fundido-a-medias.png") });
    // Whoever goes on does not wait.
    await t.press("ArrowRight");
    await at(3);
    await until(async () => (await moving(t.page)).slides.join() === "Dos,Tres", "the one before stays");
    assert.deepEqual((await moving(t.page)).moves, ["transform 700", "transform 700"]);
    const places = await t.page.evaluate(() => [...document.querySelectorAll(".scene > .slide")].map((slide) => slide.getBoundingClientRect().x));
    assert.ok(places[0] < 0 && places[1] > 0 && Math.abs(places[1] - places[0] - 1439) < 1, `the push is at ${places}`);
    if (shots) await t.page.screenshot({ path: path.join(shots, "empuje-a-medias.png") });
    await t.press("ArrowLeft");
    await at(2);
    await alone("Dos");
    await t.press("4", "Enter");
    await at(4);
    await alone("Cuatro");
    await t.press("2", "Enter", "b", "ArrowRight");
    await alone("Dos");
    await slow(t.page, 1);
    await t.press("ArrowRight");
    await at(3);
    await alone("Tres");
    await t.press("ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowRight");
    await alone("Cuatro");
    await t.press("Escape");
  },
  async "with less movement a push is a fade"() {
    await t.page.emulateMedia({ reducedMotion: "reduce" });
    await t.press("F5");
    await at(1);
    await slow(t.page, 0);
    await t.press("ArrowRight", "ArrowRight");
    await at(3);
    await until(async () => (await moving(t.page)).slides.includes("Tres"), "no slide");
    assert.deepEqual((await moving(t.page)).moves, ["opacity 700"]);
    await t.press("Escape");
    await slow(t.page, 1);
    await t.page.emulateMedia({ reducedMotion: null });
  },
  async "the audience sees them too"() {
    await writeFile(path.join(p.data, "screens"), JSON.stringify([screen(1), screen(2, { width: 1280, height: 960 })]));
    await t.press("F5");
    await at(1);
    const audience = () => t.page.context().pages().find((page) => page.url().includes("show.html"));
    await until(async () => (await audience()?.evaluate(() => document.querySelectorAll(".scene > .slide").length).catch(() => 0)) === 1, "no audience");
    await slow(audience(), 0);
    await t.press("PageDown", "PageDown");
    await until(async () => (await moving(audience())).slides.join() === "Dos,Tres", "the audience sees no push");
    assert.deepEqual((await moving(audience())).moves, ["transform 700", "transform 700"]);
    if (shots) await audience().screenshot({ path: path.join(shots, "empuje-publico.png") });
    await t.press("Escape");
    await t.page.waitForSelector(".present", { state: "detached" });
    await writeFile(path.join(p.data, "screens"), JSON.stringify([screen(1)]));
  },
  async "those of others are said, kept and not touched"() {
    await t.press("Control+o");
    await t.answer(theirs);
    await t.page.waitForSelector(".thumbs");
    await t.page.waitForSelector('text=/que aquí no se reproducen/');
    if (shots) await t.page.screenshot({ path: path.join(shots, "ajena-aviso.png") });
    const before = new Map(await parts(theirs));
    const kinds = await t.page.evaluate(() => document.querySelectorAll(".thumbs button").length);
    let touched = 0;
    for (let number = 0; number < kinds; number++) {
      await t.page.locator(".thumbs button").nth(number).click();
      await until(async () => (await t.status()).startsWith(`Diapositiva ${number + 1} `), "not that slide");
      await t.page.click(".present-more");
      const own = await t.page.evaluate(() => [...document.querySelectorAll('.ui-pop:popover-open [data-command^="pass."]')].map(({ disabled }) => disabled));
      const other = await t.page.locator('.ui-pop:popover-open [aria-checked="true"]').textContent();
      if (other === "La suya, de PowerPoint") assert.deepEqual(own, [true, true, true, true]);
      if (shots && other === "La suya, de PowerPoint" && !touched) await t.page.screenshot({ path: path.join(shots, "ajena-menu.png") });
      if (own[1] || touched || other === "Fundido") await t.press("Escape");
      else {
        await t.page.click('.ui-pop [data-command="pass.fade"]');
        touched = number + 1;
      }
      await t.page.waitForSelector(".ui-pop:popover-open", { state: "detached" });
    }
    console.log(`      ${kinds} slides, slide ${touched} changed`);
    assert.ok(touched, "every slide has one of others");
    await t.press("Control+s");
    await t.clean();
    const changed = (await parts(theirs)).filter(([name, content]) => before.get(name) !== content).map(([name]) => name);
    assert.equal(changed.filter((name) => name.startsWith("ppt/slides/")).length, 1, changed.join());
    assert.equal(changed.length, 1, changed.join());
    if (keep) await copyFile(theirs, path.join(keep, "motion-ajena.pptx"));
    await t.press("Alt+F5");
    await t.page.waitForSelector(".desk");
    await t.press("Home");
    await t.page.waitForSelector(".present-alone");
    if (shots) await t.page.screenshot({ path: path.join(shots, "ajena-guion.png") });
    await t.press("Escape");
  },
}, t);
await p.clean();
process.exit(failed ? 1 : 0);
