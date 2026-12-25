/**
 * What the person reads and where the keys go when a file cannot be used as usual, in the real app.
 *
 *   npx tauri build --debug --no-bundle, or `DOCLIGHT_EXE` for another build
 *   node src-tauri/tests/app/messages.mjs [screenshots folder]     from apps/doclight
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { corpus, place, run, tauri, until } from "./harness.mjs";

const exe = process.env.DOCLIGHT_EXE ?? path.join(tauri, "target/debug/doclight.exe");
const shots = process.argv[2];
const document = (name) => path.join(corpus, name);

const SHEET = ".scroll:not(.is-hidden) .dl-sheet";
/** The interface in Spanish from the first moment, whatever this Windows speaks. */
async function speak(at) {
  const { page, stop } = await at.start();
  await page.waitForSelector(SHEET, { timeout: 20_000 });
  await page.evaluate(() => localStorage.setItem("doclight.language", "es"));
  // The storage reaches the disk a moment later.
  await page.waitForTimeout(1500);
  await stop();
  return at;
}

async function open(at, files) {
  const app = await at.start(files);
  (at.apps ??= []).push(app);
  const { page, ask } = app;
  page.setDefaultTimeout(6000);
  await page.waitForSelector(SHEET, { timeout: 20_000 });
  const text = page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror");
  let shot = 0;
  const t = {
    ...app, text,
    notice: page.locator(".notice"),
    dialog: page.locator("dialog[open]"),
    /** Everything the person can read, and who has the focus. */
    async look(name) {
      await page.waitForTimeout(150);
      const seen = await page.evaluate(() => {
        const read = (selector) => [...document.querySelectorAll(selector)].map((node) => node.innerText.replace(/\s+/g, " ").trim());
        const focus = document.activeElement;
        return { dialog: read("dialog[open]"), notices: read(".notice"), focus: focus?.closest(".ProseMirror") ? "text" : (focus === document.body ? "nothing" : focus?.innerText?.trim() || focus?.tagName) };
      });
      seen.window = (await ask("windows")).split("|").filter((item) => item.includes("Doclight"));
      console.log(`  ${name}`, JSON.stringify(seen));
      if (shots) await page.screenshot({ path: path.join(shots, `${process.pid}-${name.replace(/\W+/g, "-")}-${shot++}.png`) });
      return seen;
    },
    async title(expected) {
      await until(async () => (await ask("windows")).includes(expected), `the window is not called ${expected}`);
    },
    launch: (file) => ask(`run ${file}`),
    typesInText: async () => {
      await page.keyboard.type("Qz ");
      await until(async () => (await text.textContent()).includes("Qz "), "the keys do not reach the text");
    },
    answer: (file) => until(async () => (await ask(`answer ${file}`)) === "ok", "no file dialog"),
  };
  return t;
}

/** Holds a file as Word does: others can read it and not write it. */
async function hold(file, share = "Read") {
  const script = `$f=[IO.File]::Open($env:HELD,'Open','ReadWrite','${share}');[Console]::Out.WriteLine('held');[void][Console]::In.ReadLine();$f.Close()`;
  const child = spawn("powershell", ["-NoProfile", "-Command", script], { env: { ...process.env, HELD: file }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  await once(child.stdout, "data");
  return async () => {
    child.stdin.end("\n");
    await once(child, "exit");
  };
}

async function unreadable() {
  const at = await speak(await place(exe));
  const encrypted = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.from("EncryptedPackage", "utf16le")]);
  await writeFile(at.file("contraseña.docx"), encrypted);
  await writeFile(at.file("antiguo.doc"), Buffer.from("d0cf11e0a1b11ae1", "hex"));
  await writeFile(at.file("hoja.xlsx"), "hello");
  await writeFile(at.file("viejo.doc"), Buffer.from("d0cf11e0a1b11ae1", "hex"));
  await writeFile(at.file("texto.docx"), "hello");
  await writeFile(at.file("roto.docx"), (await readFile(document("01-runs-es.docx"))).subarray(0, 4000));
  await cp(document("50-contract-es.docx"), at.file("contrato.docx"));
  await cp(document("50-contract-es.docx"), at.file("cerrado.docx"));
  let release = await hold(at.file("cerrado.docx"), "None");
  const failed = await run("unreadable", {
    async "starts with a protected file"(t) {
      await t.notice.first().waitFor();
      const seen = await t.look("password at start");
      assert.match(seen.notices[0], /contraseña\.docx.*contraseña.*Word/);
      assert.equal(seen.focus, "text");
      await t.title("Documento 1 - Doclight");
      await t.typesInText();
    },
    async "tells why each of the others does not open"(t) {
      for (const [name, reason] of [["antiguo.doc", /97-2003/], ["hoja.xlsx", /guárdalo en uno de esos formatos/], ["texto.docx", /no es un documento de Word/], ["roto.docx", /dañado/], ["cerrado.docx", /no deja leerlo/]]) {
        await t.launch(at.file(name));
        const found = t.notice.filter({ hasText: name });
        await found.waitFor();
        assert.match(await found.innerText(), reason);
      }
      const seen = await t.look("the rest");
      assert.equal(seen.focus, "text");
    },
    async "tells the same about a dropped file"(t) {
      const devtools = await t.page.context().newCDPSession(t.page);
      const data = { items: [], files: [at.file("viejo.doc")], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) await devtools.send("Input.dispatchDragEvent", { type, x: 500, y: 400, data });
      await t.notice.filter({ hasText: "viejo.doc" }).waitFor();
    },
    async "the title follows the tab"(t) {
      await release();
      release = null;
      await t.launch(at.file("contrato.docx"));
      await t.title("contrato - Doclight");
      await t.typesInText();
      await t.page.keyboard.press("Control+Tab");
      await t.title("Documento 1 - Doclight");
      await t.look("title");
    },
    async "suggests words from Windows in the menu"(t) {
      await t.page.keyboard.press("Control+n");
      await t.title("Documento 2 - Doclight");
      await t.page.keyboard.type("documentt ");
      const box = await t.text.locator("p").first().boundingBox();
      await t.page.mouse.click(box.x + 15, box.y + box.height / 2, { button: "right" });
      await t.page.locator(".suggestion").first().waitFor();
      const times = await t.page.evaluate(async () => {
        const found = [];
        for (const word of ["documentt", "casaa", "arbol"]) {
          const start = performance.now();
          await window.__TAURI_INTERNALS__.invoke("check_word", { word, language: "es-ES" });
          found.push(Math.round(performance.now() - start));
        }
        return found;
      });
      console.log("  check_word", times.join(", "), "ms");
      const words = await t.page.locator(".suggestion").allTextContents();
      console.log("  suggestions", words.join(", "));
      await t.page.locator(".suggestion").first().click();
      await until(async () => (await t.text.textContent()).startsWith(`${words[0]} `), "not corrected");
    },
  }, await open(at, [at.file("contraseña.docx")]));
  await release?.();
  for (const app of at.apps) await app.stop().catch(() => {});
  await at.clean();
  return failed;
}

async function unwritable() {
  const at = await speak(await place(exe));
  await cp(document("50-contract-es.docx"), at.file("lectura.docx"));
  await chmod(at.file("lectura.docx"), 0o444);
  await cp(document("50-contract-es.docx"), at.file("word.docx"));
  await cp(document("50-contract-es.docx"), at.file("luego.docx"));
  let release = await hold(at.file("word.docx"));
  const saves = async (t, name, reason, copy) => {
    await t.typesInText();
    await t.page.keyboard.press("Control+s");
    await t.dialog.waitFor();
    const seen = await t.look(name);
    assert.match(seen.dialog[0], reason);
    assert.match(seen.focus, /Guardar como/);
    await t.page.keyboard.press("Escape");
    await t.dialog.waitFor({ state: "detached" });
    await t.page.keyboard.type("Sigo ");
    await until(async () => (await t.text.textContent()).includes("Sigo "), "the focus did not go back");
    await t.page.keyboard.press("Control+s");
    await t.dialog.waitFor();
    await t.page.keyboard.press("Enter");
    await t.answer(at.file(copy));
    await t.title(`${copy.replace(".docx", "")} - Doclight`);
    await until(async () => (await t.page.locator(".tab[aria-selected=true] .tab-dot").count()) === 0, "not saved");
    const after = await t.look(`${name}, saved`);
    assert.equal(after.focus, "text");
    assert(!after.notices.some((text) => /solo lectura|otro programa/i.test(text)));
  };
  const failed = await run("unwritable", {
    async "a read-only file"(t) {
      const seen = await t.look("read-only");
      assert(seen.notices.some((text) => /solo lectura/.test(text)));
      assert.equal(seen.focus, "text");
      await saves(t, "saving read-only", /solo lectura/, "copia1.docx");
    },
    async "a file open in Word"(t) {
      await t.launch(at.file("word.docx"));
      await t.title("word - Doclight");
      const seen = await t.look("in use");
      assert(seen.notices.some((text) => /otro programa/i.test(text)));
      await saves(t, "saving in use", /Otro programa/, "copia2.docx");
      await release();
      release = null;
    },
    async "a file that Word opens later"(t) {
      await t.launch(at.file("luego.docx"));
      await t.title("luego - Doclight");
      release = await hold(at.file("luego.docx"));
      await saves(t, "saving when it was taken later", /Otro programa/, "copia3.docx");
    },
  }, await open(at, [at.file("lectura.docx")]));
  await release?.();
  await chmod(at.file("lectura.docx"), 0o666);
  for (const app of at.apps) await app.stop().catch(() => {});
  await at.clean();
  return failed;
}

async function outside() {
  const at = await speak(await place(exe));
  await cp(document("50-contract-es.docx"), at.file("informe.docx"));
  let release;
  const failed = await run("outside", {
    async "loads a changed file again, or says why not"(t) {
      const before = await t.text.textContent();
      await cp(document("01-runs-es.docx"), at.file("informe.docx"));
      await t.notice.filter({ hasText: "cambiado" }).waitFor();
      release = await hold(at.file("informe.docx"), "None");
      await t.page.getByRole("button", { name: "Volver a cargar" }).click();
      await t.notice.filter({ hasText: "No se ha vuelto a cargar" }).waitFor();
      await t.look("reload while it is taken");
      assert.equal(await t.text.textContent(), before);
      await t.typesInText();
      await t.page.keyboard.press("Control+z");
      await release();
      release = null;
      await t.page.getByRole("button", { name: "Volver a cargar" }).click();
      await until(async () => (await t.text.textContent()) !== before, "not read again");
      const seen = await t.look("reloaded");
      assert.equal(seen.focus, "text");
      assert(!seen.notices.some((text) => /cambiado|vuelto a cargar/.test(text)));
      await t.title("informe - Doclight");
    },
    async "asks before losing changes"(t) {
      await t.typesInText();
      await cp(document("50-contract-es.docx"), at.file("informe.docx"));
      await t.notice.filter({ hasText: "cambiado" }).waitFor();
      await t.page.getByRole("button", { name: "Volver a cargar" }).click();
      await t.dialog.waitFor();
      const seen = await t.look("reload with changes");
      assert.match(seen.focus, /Cancelar/);
      await t.page.keyboard.press("Escape");
      await t.dialog.waitFor({ state: "detached" });
      const after = await t.look("reload cancelled");
      assert.equal(after.focus, "text");
      assert(after.notices.some((text) => /cambiado/.test(text)), "the notice went away without an answer");
    },
    async "keeps a file that was removed"(t) {
      await rm(at.file("informe.docx"));
      await t.notice.filter({ hasText: "ya no está" }).waitFor();
      await t.look("removed");
      await t.notice.getByRole("button").last().click();
      assert.equal((await t.look("notice closed")).focus, "text");
    },
    async "recovers after a crash, also without a name"(t) {
      await t.page.keyboard.press("Control+n");
      await t.title("Documento 1 - Doclight");
      await t.page.keyboard.type("Sin nombre ");
      const copies = async () => (await readdir(path.join(at.data, "recovery")).catch(() => [])).filter((name) => name.endsWith(".json")).length;
      await until(async () => (await copies()) >= 2, "no snapshots");
      await t.stop();
      const next = await open(at);
      await next.dialog.waitFor();
      const seen = await next.look("recovery");
      assert.match(seen.dialog[0], /informe/);
      assert.match(seen.dialog[0], /Documento 1/);
      assert.match(seen.focus, /Recuperar/);
      await next.page.keyboard.press("Enter");
      await next.dialog.waitFor({ state: "detached" });
      await until(async () => (await next.page.locator(".tab").count()) === 2, "both documents, and no empty one");
      const after = await next.look("recovered");
      assert.equal(after.focus, "text");
      await next.typesInText();
      return next;
    },
  }, await open(at, [at.file("informe.docx")]));
  await release?.();
  for (const app of at.apps) await app.stop().catch(() => {});
  await at.clean();
  return failed;
}

const failed = (await Promise.all([unreadable(), unwritable(), outside()])).reduce((sum, value) => sum + value);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
