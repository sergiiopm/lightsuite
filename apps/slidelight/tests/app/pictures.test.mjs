/** Pictures, tables, looks and layouts in the real app. `--shots <folder>` also leaves pictures of the window. */
import assert from "node:assert/strict";
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { decks, hands, parts, place, readDeck, run, until } from "./harness.mjs";

const at = process.argv.indexOf("--shots");
const shots = at > 0 ? path.resolve(process.argv[at + 1]) : null;
if (shots) await mkdir(shots, { recursive: true });
const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  t.page.setDefaultTimeout(8000);
  await t.page.setViewportSize({ width: 1440, height: 900 });
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  /** A picture drawn in the page: a sky, houses and a square. */
  t.draw = async (width, height, type = "image/jpeg", clear = false) => Buffer.from(await t.page.evaluate(async ([w, h, kind, empty]) => {
    const canvas = new OffscreenCanvas(w, h);
    const c = canvas.getContext("2d");
    const box = (color, ...at) => { c.fillStyle = color; c.fillRect(...at.map((value, index) => value * (index % 2 ? h : w))); };
    if (!empty) {
      box("#9fc4dc", 0, 0, 1, 1);
      ["#d6b28c", "#e2ceb0", "#be8c6e", "#ebe1cd", "#c98f5f"].forEach((color, index) => {
        box(color, index / 5, 0.2 + (index % 3) / 10, 1 / 5, 0.6);
        for (let row = 0; row < 3; row++) for (let one = 0; one < 3; one++) box("#465058", index / 5 + 0.03 + one * 0.05, 0.42 + row * 0.1, 0.025, 0.06);
      });
      box("#c4b6a0", 0, 0.7, 1, 0.3);
      // Grain, as a photograph has, which is what weighs.
      if (w > 4000) {
        const data = c.getImageData(0, 0, w, h);
        for (let at = 0, seed = 7; at < data.data.length; at += 4) { seed = (seed * 16807) % 2147483647; const by = (seed % 24) - 12; for (let one = 0; one < 3; one++) data.data[at + one] += by; }
        c.putImageData(data, 0, 0);
      }
    } else {
      box("#0f3d33", 0.1, 0.2, 0.8, 0.02); box("#b3123f", 0.2, 0.4, 0.2, 0.5); box("#3f7d69", 0.6, 0.55, 0.2, 0.35);
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: kind, quality: 0.9 })).arrayBuffer());
    let text = "";
    for (let from = 0; from < bytes.length; from += 32768) text += String.fromCharCode(...bytes.subarray(from, from + 32768));
    return btoa(text);
  }, [width, height, type, clear]), "base64");
  t.pick = async (action, ...files) => {
    const [chooser] = await Promise.all([t.page.waitForEvent("filechooser"), action()]);
    await chooser.setFiles(files);
  };
  t.pictures = () => t.page.evaluate(() => [...document.querySelectorAll(".script .pic")].map((pic) => `${pic.textContent}${pic.matches(".ProseMirror-selectednode") ? "*" : ""}`).join("|"));
  t.picturesAre = (expected) => until(async () => (await t.pictures()) === expected, `not ${expected}`).catch(async (error) => { throw new Error(`${error.message} but ${await t.pictures()}`); });
  /** Pictures that the live slide shows, loaded. */
  t.shown = () => t.page.evaluate(() => document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s image").length);
  t.showsPictures = (count) => until(async () => (await t.shown()) === count, `not ${count} pictures`);
  /** At both widths and in both themes, with whatever is open left open. */
  t.shoot = async (name) => {
    if (!shots) return;
    const was = await t.page.evaluate(() => document.documentElement.dataset.theme);
    for (const theme of ["light", "dark"]) for (const width of [820, 1440]) {
      await t.page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await t.page.setViewportSize({ width, height: 900 });
      await t.page.waitForTimeout(300);
      await t.page.screenshot({ path: path.join(shots, `${name}-${width}${theme === "dark" ? "-oscuro" : ""}.png`) });
    }
    await t.page.evaluate((value) => { document.documentElement.dataset.theme = value; }, was);
  };
  return t;
};
const paste = (t, plain, html = "") => t.page.evaluate(([text, rich]) => {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  if (rich) data.setData("text/html", rich);
  document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, [plain, html]);
/** Files given by hand to a paste or a drop, as the system does. */
const give = (t, kind, selector, name, type, bytes, spot = [0.5, 0.5]) => t.page.evaluate(([kind, selector, name, type, base, [x, y]]) => {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(base), (c) => c.charCodeAt(0))], name, { type }));
  const target = document.querySelector(selector);
  const box = target.getBoundingClientRect();
  target.dispatchEvent(kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
    : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: box.x + box.width * x, clientY: box.y + box.height * y }));
}, [kind, selector, name, type, bytes.toString("base64"), spot]);
const file = p.file("plaza.pptx");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><rect x="60" y="60" width="680" height="380" fill="none" stroke="#0f3d33" stroke-width="10"/><circle cx="250" cy="250" r="90" fill="#b3123f"/></svg>');

export const failed = await run("pictures", {
  async "a picture goes in below the caret, and the slide makes room"(t) {
    await t.type("La plaza a las tres");
    await t.press("Enter");
    await t.type("Ni una sombra desde la una");
    await t.press("Enter");
    await t.type("Los puestos cierran");
    await t.press("ArrowUp");
    const photo = await t.draw(1600, 1000);
    await t.pick(() => t.command("picture.insert"), { name: "Plaza.jpg", mimeType: "image/jpeg", buffer: photo });
    await t.picturesAre("Plaza*");
    await t.scriptIs("*La plaza a las tres\nNi una sombra desde la una\nPlaza\nLos puestos cierran");
    await t.showsPictures(1);
    assert.equal(await t.page.isVisible('[data-command="picture.edit"]'), true);
  },
  async "typing on it goes below, and it is never lost by a letter"(t) {
    await t.press("Enter", "Enter");
    await t.press("Control+z");
    await t.scriptIs("*La plaza a las tres\nNi una sombra desde la una\nPlaza\nLos puestos cierran");
    await t.page.click(".pic");
    await t.type("De ocho a dos");
    await t.scriptIs("*La plaza a las tres\nNi una sombra desde la una\nPlaza\nDe ocho a dos\nLos puestos cierran");
    await t.slideIs("La plaza a las tres|Ni una sombra desde la una|De ocho a dos|Los puestos cierran");
    await t.press("Home", "Backspace");
    await t.picturesAre("Plaza*");
    await t.press("Backspace");
    await t.picturesAre("");
    await t.showsPictures(0);
    await t.press("Control+z");
    await t.picturesAre("Plaza*");
    await t.showsPictures(1);
  },
  async "it is cropped and described"(t) {
    await t.command("picture.edit");
    await t.page.waitForSelector(".crop-tools button:not(:disabled)");
    await t.shoot("recorte");
    const box = await t.page.locator(".crop-place").boundingBox();
    await t.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await t.page.mouse.down();
    await t.page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 });
    await t.page.mouse.up();
    await t.page.fill(".ui-dialog textarea", "La plaza vacía a las tres");
    await t.choose("Aplicar");
    await t.picturesAre("La plaza vacía a las tres*");
    await t.showsPictures(1);
  },
  async "one is dropped and one pasted, and four share the slide"(t) {
    await give(t, "drop", ".live .slide", "Plano.svg", "image/svg+xml", SVG);
    await t.showsPictures(2);
    await t.scriptIs("*La plaza a las tres\nNi una sombra desde la una\nLa plaza vacía a las tres\nDe ocho a dos\nLos puestos cierran\nPlano");
    await give(t, "paste", ".ProseMirror", "image.png", "image/png", await t.draw(600, 600, "image/png", true));
    await t.showsPictures(3);
    await t.picturesAre("La plaza vacía a las tres|Plano|Imagen*");
    await t.shoot("tres");
  },
  async "on the slide it is moved and deleted, and the script knows"(t) {
    const all = "La plaza vacía a las tres|Plano|Imagen";
    const spot = await t.page.evaluate(() => {
      const box = document.querySelector(".live .slide").shadowRoot.querySelector(".s image").getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    });
    const ready = () => t.page.waitForTimeout(400);
    await t.page.mouse.click(...spot);
    await t.page.waitForSelector('[data-command="picture.edit"]');
    await t.page.mouse.move(...spot);
    await t.page.mouse.down();
    await t.page.mouse.move(spot[0] - 80, spot[1] + 40, { steps: 6 });
    await t.page.mouse.up();
    await ready();
    assert.equal((await t.pictures()).replace("*", ""), all);
    await t.press("Control+z");
    await ready();
    await t.page.mouse.click(...spot);
    await ready();
    await t.press("Delete");
    await t.picturesAre("Plano|Imagen");
    await t.showsPictures(2);
    await t.press("Control+z");
    await t.showsPictures(3);
    assert.equal((await t.pictures()).replace("*", ""), all);
  },
  async "cut and pasted in another slide it is the same one"(t) {
    await t.page.click(".pic >> nth=0");
    const cut = await t.clip("cut");
    await t.picturesAre("Plano|Imagen");
    await t.press("Control+End", "Control+Enter");
    await t.type("Vista desde la torre");
    await t.clip("paste", cut);
    await t.picturesAre("Plano|Imagen|La plaza vacía a las tres*");
    await t.lookIs("photo");
    await t.showsPictures(1);
    await t.shoot("grande");
  },
  async "a big photograph gets the size of a slide"(t) {
    const steps = [Date.now()];
    const huge = await t.draw(6000, 4000);
    steps.push(Date.now());
    assert.ok(huge.length > 5e6, `the test needs a heavy picture: ${huge.length}`);
    await t.page.click(".pic >> nth=2");
    await t.pick(() => t.command("picture.replace"), { name: "Torre.jpg", mimeType: "image/jpeg", buffer: huge });
    await t.picturesAre("Plano|Imagen|Torre*");
    steps.push(Date.now());
    await t.press("Control+s");
    await t.answer(file);
    await t.clean();
    steps.push(Date.now());
    if (process.argv.includes("--times")) console.log("      drawn, in the script, saved:", steps.slice(1).map((at, index) => at - steps[index]).join(", "));
    const media = (await parts(file)).filter(([name]) => name.startsWith("ppt/media/"));
    assert.deepEqual(media.map(([name]) => path.extname(name)).sort(), [".jpeg", ".png", ".png", ".svg"]);
    const { size } = await stat(file);
    assert.ok(size < huge.length / 2, `${size} of ${huge.length}`);
    assert.match(readDeck(file), /256 Some\(Picture\) auto La plaza a las tres\n.*\n  None 0 De ocho a dos\n  None 0 Los puestos cierran\n  <Plano>\n  <Imagen>\n\d+ Some\(Photo\) auto Vista desde la torre\n  <Torre>/);
  },
  async "tabs make a table, typed or pasted"(t) {
    await t.press("Control+End", "Control+Enter");
    await t.type("Horario");
    await t.press("Enter");
    await t.type("Día");
    await t.press("Tab");
    await t.type("Mañana");
    await t.press("Enter");
    await t.type("Lunes");
    await t.press("Tab");
    await t.type("De siete a dos");
    await t.lookIs("table");
    await t.slideIs("Horario|Día|Mañana|Lunes|De siete a dos");
    await t.press("Control+End", "Control+Enter");
    await t.type("Visitas");
    await t.press("Enter");
    await paste(t, ["Mes\tVisitas", ...["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"].map((month, index) => `${month}\t${1200 + index * 35}`), "Total\t16.710"].join("\r\n"));
    await t.lookIs("table");
    await t.page.waitForTimeout(500);
    const fits = await t.page.evaluate(() => {
      const { shadowRoot } = document.querySelector(".live .slide");
      const table = shadowRoot.querySelector("table");
      return [table.offsetHeight, Number(table.dataset.room), Number(table.style.getPropertyValue("--k"))];
    });
    assert.ok(fits[0] <= fits[1] + 1, `it does not fit: ${fits}`);
    assert.ok(fits[2] >= 0.55, `fourteen rows are too small: ${fits}`);
    await t.shoot("tabla");
    await t.press("Control+s");
    await t.clean();
    assert.match(readDeck(file), /\d+ Some\(Table\) auto Horario\n  None 0 Día\tMañana\n  None 0 Lunes\tDe siete a dos\n\d+ Some\(Table\) auto Visitas/);
  },
  async "a quote is told by its marks"(t) {
    await t.press("Control+End", "Control+Enter");
    await t.type("“Aquí no se queda nadie”");
    await t.press("Enter");
    await t.type("Una vecina");
    await t.lookIs("quote");
    await t.slideIs("“Aquí no se queda nadie”|Una vecina");
  },
  async "the look of the deck changes, by one of the list or by hand, and goes back"(t) {
    const title = () => t.page.evaluate(() => { const span = document.querySelector(".live .slide").shadowRoot.querySelector(".p span"); return `${getComputedStyle(span).color} ${getComputedStyle(span).fontFamily}`; });
    const before = await title();
    await t.command("looks.open");
    await t.page.waitForSelector(".look-grid .slide");
    await t.shoot("aspecto");
    await t.page.click('[data-theme-look="workshop"]');
    await until(async () => (await title()) === 'rgb(255, 210, 31) Bahnschrift' || (await title()).includes("Bahnschrift"), "the look did not change");
    await t.page.waitForSelector('[data-theme-look="workshop"][aria-checked="true"]');
    await t.page.selectOption(".look-fonts select >> nth=0", "Georgia");
    await until(async () => (await title()).includes("Georgia"), "the font did not change");
    await t.press("Escape");
    await t.press("Control+z", "Control+z");
    await until(async () => (await title()) === before, "undo did not bring the look back");
  },
  async "all of it is there in another run"(t) {
    // Only the slides that have been on the stage say that they are too full.
    const before = (await t.script()).replace("*", "").replace(/\nEs demasiado texto.*/g, "");
    await t.press("Control+s");
    await t.clean();
    await t.stop();
    const next = await start([file]);
    await next.scriptIs(`*${before}`);
    await next.picturesAre("Plano|Imagen|Torre");
    await next.showsPictures(2);
    return next;
  },
  async "a deck from elsewhere gets a slide from its own layouts"(t) {
    await t.stop();
    const next = await start([path.join(decks, "01-text.pptx")]);
    const count = await next.page.locator(".thumbs li").count();
    await next.command("slide.new");
    await next.page.waitForSelector(".layout-grid button");
    await next.shoot("disenos");
    await next.page.click(".layout-grid button >> nth=1");
    await until(async () => (await next.page.locator(".thumbs li").count()) === count + 1, "no new slide");
    await next.shoot("diseno-nuevo");
    return next;
  },
  async "its empty places are written in, and another layout keeps the text"(t) {
    await t.page.click(".live .hole >> nth=0");
    await t.page.waitForSelector('.live [contenteditable]');
    await t.type("Un título propio");
    await t.press("Escape");
    await t.slideIs("Un título propio");
    await t.press("Escape");
    await t.command("slide.layout");
    await t.page.waitForSelector('.layout-grid button[aria-checked="true"], .layout-grid button[aria-pressed="true"], .layout-grid button[aria-current="true"]');
    await t.shoot("diseno-cambiar");
    await t.page.click(".layout-grid button >> nth=0");
    await t.slideIs("Un título propio");
    await t.press("Escape");
  },
  async "pictures of every kind go into it, and the rest stays as it was"(t) {
    const seen = () => t.page.evaluate(() => [...document.querySelector(".live .slide").shadowRoot.querySelectorAll(".s image")].length);
    const before = await seen();
    const gif = Buffer.from("R0lGODlhAgACAIAAAP8AAAAA/yH5BAAKAAAALAAAAAACAAIAAAIDRAIFADs=", "base64");
    await t.pick(() => t.command("picture.insert"), { name: "Foto.webp", mimeType: "image/webp", buffer: await t.draw(900, 600, "image/webp") });
    await until(async () => (await seen()) === before + 1, "no picture");
    await t.pick(() => t.command("picture.insert"), { name: "Punto.gif", mimeType: "image/gif", buffer: gif });
    await until(async () => (await seen()) === before + 2, "no second picture");
    await t.shoot("ajena");
    const copy = p.file("ajena.pptx");
    await t.press("Control+Shift+s");
    await t.answer(copy);
    await t.clean();
    const old = new Map(await parts(path.join(decks, "01-text.pptx")));
    const now = await parts(copy);
    const touched = now.filter(([name, content]) => old.has(name) && old.get(name) !== content).map(([name]) => name).sort();
    assert.deepEqual(touched.filter((name) => !/^(\[Content_Types\]\.xml|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels|docProps\/app\.xml)$/.test(name)), []);
    assert.deepEqual([...old.keys()].filter((name) => !now.some(([other]) => other === name)), []);
    assert.deepEqual(now.filter(([name]) => name.startsWith("ppt/media/") && !old.has(name)).map(([name]) => path.extname(name)).sort(), [".gif", ".png"]);
  },
}, await start());
// What the app saved, for PowerPoint to look at.
if (shots) for (const name of ["plaza.pptx", "ajena.pptx"]) await copyFile(p.file(name), path.join(shots, name)).catch(() => {});
await p.clean();
process.exit(failed);
