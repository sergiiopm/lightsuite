/** PDF and paper. `--keep <folder>` leaves the files there, to look at them. */
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { decks, hands, place, run, until } from "./harness.mjs";

const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? path.resolve(process.argv[at + 1]) : null; };
const keep = option("--keep");
const shots = option("--shots");
for (const folder of [keep, shots]) if (folder) await mkdir(folder, { recursive: true });
const p = await place();
const start = async (files, more) => {
  const t = hands(await p.start(files, more));
  await t.page.waitForSelector(".script-page .text, .thumbs");
  await t.page.waitForTimeout(300);
  return t;
};

/** Everything in a PDF that is not a picture, with its streams open. */
const open = (data) => {
  const raw = data.toString("latin1");
  let out = "";
  for (let at = 0; ;) {
    const next = raw.indexOf("stream", at);
    if (next < 0) return out + raw.slice(at);
    out += raw.slice(at, next);
    const from = next + (raw[next + 6] === "\r" ? 8 : 7);
    const end = raw.indexOf("endstream", from);
    const head = raw.slice(raw.lastIndexOf("obj", next), next);
    if (/FlateDecode/.test(head) && !/\/Image/.test(head)) try { out += inflateSync(data.subarray(from, end)).toString("latin1"); } catch { /* Not a stream of ours. */ }
    at = end + 9;
  }
};
const boxes = (pdf) => [...pdf.matchAll(/\/Type \/Page\b[^]*?\/MediaBox \[([^\]]+)\]|\/MediaBox \[([^\]]+)\][^]{0,400}?\/Type \/Page\b/g)].map((m) => (m[1] ?? m[2]).split(" ").slice(2).map(Number).join("x"));
const save = async (t, name, choose = async () => {}) => {
  await t.press("Control+p");
  await t.page.waitForSelector(".print-paper .print-slide");
  await choose();
  await t.choose("Guardar PDF…");
  const file = p.file(name);
  await t.answer(file);
  await t.page.waitForSelector(`.notice:has-text("${name} guardado")`, { timeout: 30_000 });
  const data = await readFile(file);
  if (keep) await copyFile(file, path.join(keep, name));
  return open(data);
};
const kind = (t, value) => t.page.click(`.print-kind:has([value="${value}"])`);
/** What a printer with this paper would get, in inches. */
const onPaper = async (t, width, height) => {
  const session = await t.page.context().newCDPSession(t.page);
  const { data } = await session.send("Page.printToPDF", { preferCSSPageSize: false, printBackground: false, paperWidth: width, paperHeight: height, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 });
  await session.detach();
  return Buffer.from(data, "base64");
};

const tests = {
  "a PDF has one page for each slide, exactly of its size": async (t) => {
    await t.type("Mercado de Abastos\nUna página por diapositiva");
    await t.press("Control+m");
    await t.type("Segunda\nCon su texto");
    await t.press("Control+m");
    await t.type("Tercera");
    const pdf = await save(t, "guion.pdf");
    assert.deepEqual(boxes(pdf), Array(3).fill("960x540"));
    for (const has of ["/FontFile2", "/Outlines", "/StructTreeRoot", "/H1"]) assert.ok(pdf.includes(has), `no ${has}`);
    assert.equal(await t.page.evaluate(() => document.querySelector(".print-root")), null);
  },
  "hidden slides stay out unless they are asked for": async (t) => {
    await t.press("Control+k");
    await t.type("ocultar o mostrar");
    await t.press("Enter");
    await t.page.waitForSelector(".blk.skip");
    assert.equal(boxes(await save(t, "sin.pdf")).length, 2);
    assert.equal(boxes(await save(t, "con.pdf", () => t.page.click(".print-hidden label"))).length, 3);
  },
  "with notes, and several to hand out": async (t) => {
    const notes = await save(t, "notas.pdf", () => kind(t, "notes"));
    assert.deepEqual(boxes(notes), Array(3).fill("594.95996x841.91998"));
    const many = await save(t, "folleto.pdf", () => kind(t, "handout"));
    assert.equal(boxes(many).length, 1);
  },
  "each kind of deck": async (t) => {
    // Without a copy to recover.
    await t.press("Control+w");
    await t.choose("No guardar");
    await until(async () => (await t.script()) === "*" || (await t.script()).replace(/[*\n ]/g, "") === "", "still there");
    await t.stop();
    const names = ["02-shapes", "04-tables", "05-smartart", "06-media"];
    const next = await start(names.map((name) => path.join(decks, `${name}.pptx`)));
    for (const name of names) {
      await next.page.click(`.tab:has-text("${name}")`);
      const total = Number((await next.status()).match(/de (\d+)/)[1]);
      const pdf = await save(next, `${name}.pdf`, () => kind(next, "slides"));
      assert.equal(boxes(pdf).length, total, name);
    }
    return next;
  },
  "on paper it takes the size of the paper": async (t) => {
    await t.page.click('.tab:has-text("02-shapes")');
    const total = Number((await t.status()).match(/de (\d+)/)[1]);
    assert.ok(total > 1);
    // The pages are ready, and the dialog of Windows does not come up.
    await writeFile(path.join(p.data, "trouble"), "paper 1");
    for (const [name, value] of [["diapositivas", "slides"], ["folleto", "handout"], ["notas", "notes"]]) {
      for (const [paper, w, h] of [["a4", 8.27, 11.69], ["a4-apaisado", 11.69, 8.27], ["a5", 5.83, 8.27]]) {
        await t.press("Control+p");
        await t.page.waitForSelector(".print-paper .print-slide");
        await kind(t, value);
        await t.choose("Imprimir…");
        // Only then the pages are laid out and the command is free again.
        await until(() => t.page.evaluate(() => document.title !== "Slidelight" && document.querySelector(".print-root") !== null), "no pages");
        await t.page.waitForTimeout(400);
        const data = await onPaper(t, w, h);
        if (keep) await writeFile(path.join(keep, `papel-${name}-${paper}.pdf`), data);
        if (value !== "notes") assert.equal(boxes(open(data)).length, value === "slides" ? total : Math.ceil(total / 6), `${name} ${paper}`);
        assert.equal(await t.page.evaluate(() => document.querySelector(".print-root")), null);
      }
    }
    await rm(path.join(p.data, "trouble"));
  },
  "printing asks with the dialog of Windows, and nothing is printed when it is left": async (t) => {
    const isOpen = async () => /#32770/.test(await t.ask("windows"));
    await t.press("Control+p");
    await t.page.waitForSelector(".print-paper .print-slide");
    // The page stops while that dialog is open, so the press cannot wait for an answer.
    await t.page.evaluate(() => { setTimeout(() => [...document.querySelectorAll(".ui-dialog .ui-button")].find((button) => button.textContent === "Imprimir…").click(), 50); });
    await until(isOpen, "no print dialog", 15);
    await until(async () => (await t.ask("dismiss")) === "none" && !(await isOpen()), "the dialog stays", 15);
    await until(() => t.page.evaluate(() => document.querySelector(".print-root") === null && document.title === "Slidelight"), "the pages stay after the dialog");
  },
  "how the dialog looks": async (t) => {
    if (!shots) return;
    await t.page.click('.tab:has-text("06-media")');
    for (const dark of [false, true]) {
      if (dark) await t.press("Control+k").then(() => t.type("claro y oscuro")).then(() => t.press("Enter"));
      for (const [width, value] of [[1440, "slides"], [820, "handout"]]) {
        await t.page.setViewportSize({ width, height: 800 });
        await t.press("Control+p");
        await t.page.waitForSelector(".print-paper .print-slide");
        await kind(t, value);
        await t.page.waitForTimeout(500);
        await t.page.screenshot({ path: path.join(shots, `print-${width}${dark ? "-oscuro" : ""}.png`) });
        await t.press("Escape");
      }
    }
  },
};
const failed = await run("print", tests, await start([]));
await p.clean();
process.exit(failed ? 1 : 0);
