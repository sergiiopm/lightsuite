/**
 * The launcher itself, on a hidden desktop with false installers. Six at once, each in its place.
 *
 *   node src-tauri/apps.mjs && npx tauri build --no-bundle      or LIGHTSUITE_EXE
 *   cargo build --examples                                      from src-tauri
 *   npm run test:app
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { alive, app, OFFERED, productOf, test, until, VERSION } from "./harness.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** `hidden` says whether the window is shown and whether it is maximized, last. */
const seen = async (t) => (await t.ask("window")).split(" ").at(-2) === "true";
/** What the native side answers, whatever the window lets do. */
const invoke = (t, command, given) => t.page.evaluate(([command, given]) => window.__TAURI_INTERNALS__.invoke(command, given).then(() => "done", (why) => String(why)), [command, given]);
const uninstall = async (t, app) => {
  await t.press(`Más de ${app}`);
  await t.page.locator("[role=menuitem]").getByText("Desinstalar", { exact: true }).click();
  await t.page.locator("dialog[open] button").getByText("Desinstalar", { exact: true }).click();
};

/** Only the false app of this test, by its path. */
const endApp = (at) => execFileSync("powershell", ["-NoProfile", "-Command",
  `Get-Process doclight* | Where-Object Path -like '${at.data}\\*' | Stop-Process -Force`], { windowsHide: true });

/** Somebody who opens an app and wants to update it at once. Whichever comes first, the other does not happen. */
const quickly = (ms) => [async (at) => {
  await at.install("Doclight", "1.0.0-beta.9");
  await at.orders("stays 60000");
  const t = await at.start();
  await t.has("Actualizar Doclight");
  await t.page.evaluate(async (ms) => {
    const press = (label) => document.querySelector(`[aria-label="${label}"]`)?.click();
    press("Abrir Doclight");
    if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
    press("Actualizar Doclight");
  }, ms);
  await t.alert(/Doclight está abierto|no está listo todavía/);
  await wait(1500);
  const kinds = (await at.ran()).map((line) => line.split(" ")[0]);
  assert(kinds.includes("open") !== kinds.includes("begin"), kinds.join());
  assert.doesNotMatch((await t.page.locator("[role=alert]").allInnerTexts()).join(), /no arranca/);
  endApp(at);
  await t.stop();
}];

const tests = {
  "opened and updated in the same instant": quickly(0),
  "opened and updated 60 ms later": quickly(60),
  "opened and updated 300 ms later": quickly(300),

  "an exe that the installer could not replace is not updated": [async (at) => {
    await at.install("Sheetlight", "1.1.0-beta.5");
    const holder = spawn("powershell", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${at.file("Sheetlight Beta/sheetlight-beta.exe")}', 'Open', 'Read', 'Read'); 'held'; [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    await once(holder.stdout, "data");
    const t = await at.start();
    await t.press("Actualizar Sheetlight");
    await t.alert(/instalación de Sheetlight no ha terminado/);
    // Windows believes that it is the new one.
    assert.equal(at.version("Sheetlight"), OFFERED.Sheetlight);
    await t.has("Actualizar Sheetlight");
    const version = () => t.page.locator(".app-version").nth(1).innerText();
    assert.equal(await version(), "1.1.0-beta.5");
    holder.stdin.end("\n");
    await once(holder, "exit");
    await t.press("Actualizar Sheetlight");
    await until(async () => (await version()) === OFFERED.Sheetlight, "it did not update");
    assert.equal(await t.button("Actualizar Sheetlight").count(), 0);
    await t.stop();
  }],

  "Doclight takes the place of its beta, and its documents stay": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.10");
    await at.documents("Doclight", [["C:\\d\\a.docx", 3]]);
    const t = await at.start();
    await t.has("Abrir Doclight");
    await t.press("Actualizar Doclight");
    await until(async () => (await t.page.locator(".app-version").first().innerText()) === "1.0.0", "it did not update");
    assert.deepEqual(at.listed("Doclight"), [["Doclight", "1.0.0"]]);
    assert.deepEqual([await t.documents(), await t.button("Actualizar Doclight").count()], [["a.docx"], 0]);
    await t.press("Abrir Doclight");
    await until(async () => (await at.ran()).length === 3, "it did not open");
    assert.deepEqual(await at.ran(), ["begin Doclight 1.0.0 /S /UPDATE", "end Doclight", "open doclight.exe "]);
    await t.stop();
  }],

  "a beta of Doclight that could not be taken out goes the next time": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.10");
    const both = [["Doclight", "1.0.0"], ["Doclight Beta", "1.0.0-beta.10"]];
    const put = ["begin Doclight 1.0.0 /S /UPDATE", "end Doclight"];
    // What is there, and what has run, after each time that Windows starts it.
    const later = async () => {
      assert.deepEqual(await at.background(), { ended: true, seen: [] });
      return [at.listed("Doclight"), await at.ran()];
    };
    await at.orders("keeps");
    assert.deepEqual(await later(), [both, put]);
    // Not while it is open.
    await at.orders("stays 60000");
    at.openApp("Doclight");
    await until(async () => (await at.ran()).length === 3, "Doclight did not open");
    assert.deepEqual(await later(), [both, [...put, "open doclight.exe "]]);
    endApp(at);
    await wait(300);
    assert.deepEqual(await later(), [both.slice(0, 1), [...put, "open doclight.exe ", ...put]]);
    // And then never more.
    assert.equal((await later())[1].length, 5);
  }],

  "with its beta still there, both are uninstalled": [async (at) => {
    await at.install("Doclight");
    await at.install("Doclight", "1.0.0-beta.10");
    await at.orders("keeps");
    const t = await at.start();
    // First it tries to take out the beta, as each time that it starts.
    await until(async () => (await at.ran()).length === 2, "it did not try");
    await t.has("Abrir Doclight");
    await uninstall(t, "Doclight");
    await t.has("Instalar Doclight");
    assert(at.gone("Doclight"));
    assert.deepEqual((await at.ran()).slice(-2), ["uninstalled Doclight", "uninstalled Doclight Beta"]);
    await t.stop();
  }],

  "nothing installed, and it carries the four real ones": [async (at) => {
    const t = await at.start();
    for (const app of Object.keys(OFFERED)) await t.has(`Instalar ${app}`);
    assert.equal(await t.page.locator(".recent-documents").count(), 0);
    const versions = await t.page.locator(".app-version").allInnerTexts();
    const list = JSON.parse(await readFile(path.join(path.dirname(app), "apps/apps.json"), "utf8"));
    assert.deepEqual(versions, list.map(({ version }) => version));
    assert.equal(await t.ask("windows").then((all) => all.split("|").filter((one) => one.startsWith("Tauri Window")).join()), "Tauri Window Lightsuite");
    // The window of the suite: the maximize button is one to Windows.
    assert.match(await t.ask("button hover"), /^9 /);
    // And the browser has no keys of its own, as F5, which loaded the page again. Pressed for real.
    await t.page.evaluate(() => window.addEventListener("keydown", ({ key }) => (window.heard = key), true));
    const heard = () => t.page.evaluate(() => window.heard === "F5").catch(() => false);
    assert.equal(await t.ask("key 116"), "ok");
    await until(heard, "the page did not hear the key, or it is another page");
    await wait(1500);
    assert(await heard(), "the page loaded again");
    await t.stop();
  }, { own: false }],

  "installs three in line, one after another": [async (at) => {
    await at.orders("slow 1200");
    const t = await at.start();
    for (const app of ["Sheetlight", "Slidelight", "Prooflight"]) await t.press(`Instalar ${app}`);
    await t.has("Instalando Sheetlight");
    await t.has("Slidelight, en espera");
    const width = () => t.page.locator(".row-main").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
    const before = await width();
    for (const app of ["Sheetlight", "Slidelight", "Prooflight"]) await t.has(`Abrir ${app}`);
    assert.deepEqual(await width(), before);
    const seen = (await at.ran()).map((line) => line.split(" ").slice(0, 2).join(" "));
    assert.deepEqual(seen, ["Sheetlight", "Slidelight", "Prooflight"].flatMap((app) => [`begin ${app}`, `end ${app}`]));
    assert.match((await at.ran())[0], / \/S$/);
    assert.equal(at.version("Sheetlight"), OFFERED.Sheetlight);
    await t.has("Instalar Doclight");
    await t.stop();
  }],

  "updates an older one, never while it is open": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.9");
    await at.install("Sheetlight", "1.1.0");
    await at.orders("stays 60000");
    const t = await at.start();
    await t.has("Actualizar Doclight");
    // Newer than what is carried: never back.
    assert.equal(await t.button("Actualizar Sheetlight").count(), 0);
    await t.press("Abrir Doclight");
    await until(async () => (await at.ran()).length === 1, "Doclight did not open");
    await t.press("Actualizar Doclight");
    await t.alert(/Doclight está abierto\. Guarda y ciérralo/);
    await uninstall(t, "Doclight");
    await wait(1500);
    assert.deepEqual([at.version("Doclight"), await at.ran()], ["1.0.0-beta.9", ["open doclight-beta.exe "]]);
    endApp(at);
    await wait(300);
    await t.press("Actualizar Doclight");
    await until(async () => at.version("Doclight") === OFFERED.Doclight, "it did not update");
    await until(async () => (await t.button("Actualizar Doclight").count()) === 0, "it still offers the update");
    assert.equal((await at.ran()).find((line) => line.startsWith("begin")), "begin Doclight 1.0.0 /S /UPDATE");
    await t.stop();
  }],

  "killed in the middle of an installation, it does not run another over it": [async (at) => {
    await at.orders("slow 9000");
    const t = await at.start();
    await t.press("Instalar Doclight");
    await until(async () => (await at.ran()).length === 1, "the installer did not start");
    await t.stop();
    const again = await at.start();
    await again.has("Instalando Doclight");
    // Who was as quick as to press it before it was seen waits for it.
    assert.equal(await invoke(again, "act", { app: "doclight", action: "install" }), "done");
    assert.equal((await at.ran()).length, 1, "another one started, or it was too late to see it");
    await again.has("Abrir Doclight");
    await wait(500);
    assert.deepEqual((await at.ran()).map((line) => line.split(" ")[0]), ["begin", "end"]);
    assert.equal(await again.page.locator("[role=alert]").count(), 0);
    await again.stop();
  }],

  "what the one without a window updates is not opened meanwhile": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.9");
    await at.documents("Doclight", [["C:\\d\\a.docx", 3]]);
    await at.orders("slow 9000");
    const other = at.background();
    await until(async () => (await at.ran()).length === 1, "the installer did not start");
    const t = await at.start();
    await t.has("Actualizando Doclight");
    for (const label of ["Actualizar Doclight", "Más de Doclight"]) assert.equal(await t.button(label).count(), 0);
    assert.deepEqual([await invoke(t, "open_app", { app: "doclight" }), (await t.documents()).length], ["busy", 1]);
    assert.equal((await at.ran()).length, 1, "it was too late to see it");
    await t.has("Abrir Doclight");
    assert.deepEqual(await other, { ended: true, seen: [] });
    assert.deepEqual([(await at.ran()).map((line) => line.split(" ")[0]), at.version("Doclight")], [["begin", "end"], OFFERED.Doclight]);
    await t.stop();
  }],

  "uninstalled while it waits in line, it does not come back": [async (at) => {
    const old = { Doclight: "1.0.0-beta.9", Sheetlight: "1.1.0-beta.1", Prooflight: "1.0.0-beta.1" };
    for (const [app, version] of Object.entries(old)) await at.install(app, version);
    await at.orders("slow 5000");
    const other = at.background();
    await until(async () => (await at.ran()).length === 1, "the installer did not start");
    // One from Windows, and another from the window, which waits for the one that is working.
    await at.remove("Sheetlight");
    const t = await at.start();
    await uninstall(t, "Prooflight");
    assert.equal((await at.ran()).length, 1, "it was too late to see it");
    await at.orders("");
    assert.deepEqual(await other, { ended: true, seen: [] });
    await until(() => at.gone("Prooflight"), "it is still there", 20);
    await t.has("Instalar Prooflight");
    assert.deepEqual([at.gone("Sheetlight"), at.version("Doclight")], [true, OFFERED.Doclight]);
    const ran = await at.ran();
    assert(!ran.some((line) => line.includes("Sheetlight")) && ran.at(-1) === "uninstalled Prooflight Beta", ran.join(" / "));
    await t.stop();
  }],

  "an app whose installer was cut is put again": [async (at) => {
    const note = (app) => at.file(`com.lightsuite.beta/${productOf(app)}.unfinished`);
    const cut = async (app) => { await mkdir(path.dirname(note(app)), { recursive: true }); await writeFile(note(app), ""); };
    const names = ["Doclight", "Sheetlight", "Slidelight", "Prooflight"];
    // In the middle of its exe, after it, the first time that it was put, and not at all.
    for (const app of ["Doclight", "Sheetlight", "Prooflight"]) await at.install(app);
    await writeFile(at.file("Doclight/doclight.exe"), "MZ");
    for (const app of names.slice(0, 3)) await cut(app);
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    const again = (app) => [`begin ${productOf(app)} ${OFFERED[app]} /S /UPDATE`, `end ${productOf(app)}`];
    assert.deepEqual(await at.ran(), [...again("Doclight"), ...again("Sheetlight")]);
    assert.deepEqual(names.map((app) => existsSync(note(app))), [false, false, true, false]);
    assert.equal(at.version("Doclight"), OFFERED.Doclight);
    // With the window too, while the note is there only as long as its installer.
    await cut("Prooflight");
    await at.orders("slow 1500");
    const t = await at.start();
    await until(async () => (await at.ran()).length === 6, "it was not put");
    assert.deepEqual((await at.ran()).slice(4), again("Prooflight"));
    await until(() => !existsSync(note("Prooflight")), "the note is still there");
    await t.press("Instalar Slidelight");
    await until(async () => (await at.ran()).length === 7, "the installer did not start");
    assert(existsSync(note("Slidelight")));
    await t.has("Abrir Slidelight");
    assert(!existsSync(note("Slidelight")));
    await t.stop();
  }],

  "light, also when Windows is dark": [async (at) => {
    const t = await at.start();
    await t.page.emulateMedia({ colorScheme: "dark" });
    const light = () => t.page.evaluate(() => [document.documentElement, document.body, document.querySelector(".window-close")].map((node) => {
      const { backgroundColor, color } = getComputedStyle(node);
      const [r, g, b, a = 1] = backgroundColor.match(/[\d.]+/g).map(Number);
      return [a === 0 || Math.min(r, g, b) > 230, Math.max(...color.match(/[\d.]+/g).slice(0, 3).map(Number)) < 120];
    }));
    await wait(300);
    assert.deepEqual(await light(), [[true, true], [true, true], [true, true]]);
    await t.stop();
  }],

  "an update from the keyboard keeps the focus in its row": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.9");
    await at.orders("slow 1500");
    const t = await at.start();
    const focused = () => t.page.evaluate(() => document.activeElement.ariaLabel);
    for (const key of ["ArrowDown", "ArrowLeft"]) await t.page.keyboard.press(key);
    assert.equal(await focused(), "Actualizar Doclight");
    await t.page.keyboard.press("Enter");
    await until(async () => (await focused()) === "Actualizando Doclight", "the focus was lost");
    await t.has("Abrir Doclight");
    assert.equal(await focused(), "Abrir Doclight");
    await t.stop();
  }],

  "does not run a damaged installer, and says what did not finish": [async (at) => {
    const good = await readFile(at.installer("Slidelight"));
    const bad = Buffer.from(good);
    bad[bad.length - 100] ^= 255;
    await writeFile(at.installer("Slidelight"), bad);
    const t = await at.start();
    await t.press("Instalar Slidelight");
    await t.alert(/instalador de Slidelight está dañado/);
    assert.deepEqual(await at.ran(), []);
    await writeFile(at.installer("Slidelight"), good);
    await at.orders("half");
    await t.press("Instalar Slidelight");
    await t.alert(/instalación de Slidelight no ha terminado/);
    await t.has("Instalar Slidelight");
    await at.orders("");
    await t.press("Instalar Slidelight");
    await t.has("Abrir Slidelight");
    assert.equal(await t.page.locator("[role=alert]").count(), 0);
    await t.stop();
  }],

  "uninstalls after asking, and leaves the documents": [async (at) => {
    await at.install("Prooflight");
    await at.documents("Prooflight", [["C:\\d\\a.pdf", 3]]);
    const t = await at.start();
    await t.press("Más de Prooflight");
    await t.page.locator("[role=menuitem]").click();
    const question = t.page.locator("dialog[open]");
    assert.match(await question.innerText(), /¿Desinstalar Prooflight\?[^]*Tus documentos y tus ajustes se quedan/);
    await t.page.keyboard.press("Escape");
    await wait(500);
    assert.equal(at.version("Prooflight"), OFFERED.Prooflight);
    await uninstall(t, "Prooflight");
    await t.has("Desinstalando Prooflight");
    await t.has("Instalar Prooflight");
    assert(at.gone("Prooflight"));
    // Not before the copy of the uninstaller ended, or it would spoil an installation that came next.
    assert.deepEqual(await at.ran(), ["uninstalled Prooflight Beta"]);
    assert(existsSync(at.file("com.prooflight.beta/recent.json")));
    assert.equal(await t.page.locator(".recent-documents").count(), 0);
    await t.stop();
  }],

  "the documents of all, newest first, and they open": [async (at) => {
    const real = at.file("Año nuevo & 'cuentas'.xlsx");
    await writeFile(real, "x");
    await at.install("Doclight");
    await at.install("Sheetlight");
    await at.documents("Doclight", [["C:\\no such folder\\Informe.docx", 5], ["C:\\d\\Viejo.md", 9000]]);
    await at.documents("Sheetlight", [[real, 60]]);
    await at.documents("Slidelight", [["C:\\d\\No.pptx", 1]]);
    await at.documents("Prooflight", "[{");
    const t = await at.start();
    assert.deepEqual(await t.documents(), ["Informe.docx", "Año nuevo & 'cuentas'.xlsx", "Viejo.md"]);
    // The arrows go through the apps and then the documents.
    for (let i = 0; i < 6; i++) await t.page.keyboard.press("ArrowDown");
    assert.match(await t.page.evaluate(() => document.activeElement.ariaLabel), /^Año nuevo/);
    await t.page.keyboard.press("Enter");
    await until(async () => (await at.ran()).length === 1, "it did not open");
    assert.deepEqual(await at.ran(), [`open sheetlight-beta.exe ${real}`]);
    await t.page.locator(".document").first().click();
    await t.alert(/Ya no está Informe\.docx/);
    // One that is opened meanwhile comes on its own.
    await at.documents("Doclight", [["C:\\d\\Nuevo.docx", 0]]);
    await until(async () => (await t.documents())[0] === "Nuevo.docx", "the list is an old one");
    // The page cannot ask for anything else, nor for another program.
    assert.equal(await invoke(t, "open_document", { app: "sheetlight", path: "C:\\Windows\\win.ini" }), "notListed");
    assert.match(await invoke(t, "open_app", { app: "calc" }), /unknown variant/);
    await at.orders("crash");
    await t.press("Abrir Doclight");
    await t.alert(/Doclight no arranca/);
    await t.stop();
  }],

  "closed in the middle, it ends what is in line and then itself": [async (at) => {
    await at.orders("slow 1500");
    const t = await at.start();
    await t.press("Instalar Doclight");
    await t.press("Instalar Prooflight");
    await t.has("Instalando Doclight");
    await t.ask("close");
    await until(async () => !(await seen(t)), "the window is still there", 5);
    assert(alive(t.pid));
    await until(() => !alive(t.pid), "the launcher did not end", 20);
    assert.deepEqual([at.version("Doclight"), at.version("Prooflight")], [OFFERED.Doclight, OFFERED.Prooflight]);
    await t.stop();
    // With nothing to do it ends at once, and an app that it opened stays.
    await at.orders("stays 8000");
    const again = await at.start();
    await again.press("Abrir Doclight");
    await until(async () => (await at.ran()).some((line) => line.startsWith("open")), "it did not open");
    await again.ask("close");
    await until(() => !alive(again.pid), "the launcher did not end", 5);
    await assert.rejects(unlink(at.file("Doclight/doclight.exe")), "the app ended with the launcher");
    await again.stop();
    await wait(8000);
  }],

  "opened again while it ends its work, it comes back": [async (at) => {
    await at.orders("slow 4000");
    const t = await at.start();
    await t.press("Instalar Doclight");
    await t.has("Instalando Doclight");
    await t.ask("close");
    await until(async () => !(await seen(t)), "the window is still there", 5);
    assert.equal(await t.ask("run "), "true");
    await until(() => seen(t), "the window did not come back", 5);
    await t.has("Abrir Doclight");
    await wait(500);
    assert(alive(t.pid));
    await t.stop();
  }],

  "a newer Lightsuite takes the place of this one when it is asked to": [async (at) => {
    await at.installOwn();
    const asked = await at.publish("1.0.0-beta.99");
    await at.orders("slow 1500");
    const t = await at.start();
    const place = () => t.page.evaluate(() => [...document.querySelectorAll(".brand, .app, .row-main, .window-buttons")].map((node) => { const { x, y, width } = node.getBoundingClientRect(); return [x, y, width]; }));
    const before = await place();
    await t.has("Actualizar Lightsuite");
    assert.deepEqual(await place(), before);
    assert.deepEqual(asked, ["/feed", "/setup"]);
    // Not over the work that is in line, whatever the page asks.
    await t.press("Instalar Sheetlight");
    await t.has("Instalando Sheetlight");
    assert(await t.button("Actualizar Lightsuite").isDisabled());
    assert.equal(await invoke(t, "renew"), "busy");
    await t.has("Abrir Sheetlight");
    await at.orders("");
    const width = () => t.page.locator(".renew").evaluate((node) => node.getBoundingClientRect().width);
    const own = await width();
    await t.page.evaluate(() => { new MutationObserver(() => { window.name = document.querySelector(".renew")?.ariaLabel + document.querySelector(".renew")?.getBoundingClientRect().width; }).observe(document.querySelector(".renew"), { attributes: true }); });
    await t.press("Actualizar Lightsuite");
    const going = await t.page.evaluate(() => window.name).catch(() => "");
    if (going) assert.equal(going, `Actualizando Lightsuite${own}`);
    await until(() => !alive(t.pid), "the old one is still there", 15);
    await until(async () => (await at.ran()).length === 5, "the new one did not start");
    assert.deepEqual((await at.ran()).slice(2), ["begin Lightsuite Beta 1.0.0-beta.99 /S /UPDATE /R /ARGS --updated", "end Lightsuite Beta", "open lightsuite-beta.exe --updated"]);
    await t.stop();
  }],

  "what was downloaded and is not there any more is brought again": [async (at) => {
    await at.installOwn();
    const asked = await at.publish("1.0.0-beta.99");
    const t = await at.start();
    await t.has("Actualizar Lightsuite");
    await unlink(at.file("com.lightsuite.beta/update/Lightsuite Beta_1.0.0-beta.99_x64-setup.exe"));
    await t.press("Actualizar Lightsuite");
    await t.alert(/Lightsuite no se ha actualizado\. Vuelve a intentarlo/);
    await until(() => asked.length === 4, "it was not brought again");
    await wait(2500);
    await t.press("Actualizar Lightsuite");
    await until(() => !alive(t.pid), "the old one is still there", 15);
    await until(async () => (await at.ran()).at(-1) === "open lightsuite-beta.exe --updated", "the new one did not start");
    assert.deepEqual(asked, ["/feed", "/setup", "/feed", "/setup"]);
    await t.stop();
  }],

  "one whose installer was cut before the apps is put again": [async (at) => {
    await at.installOwn();
    const asked = await at.publish(VERSION);
    assert.deepEqual([await at.background(), asked, await at.ran()], [{ ended: true, seen: [] }, ["/feed"], []]);
    await unlink(at.installer("Slidelight"));
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    await until(async () => (await at.ran()).at(-1) === "open lightsuite-beta.exe --background", "it was not put");
    assert.deepEqual([asked, (await at.ran())[0]], [["/feed", "/feed", "/setup"], `begin Lightsuite Beta ${VERSION} /S /UPDATE /R /ARGS --background`]);
  }],

  "closed, it leaves its place to the newer one, and once a day if it fails": [async (at) => {
    await at.installOwn();
    await at.publish("1.0.0-beta.99");
    const begun = async () => (await at.ran()).filter((line) => line.startsWith("begin"));
    const t = await at.start();
    await t.has("Actualizar Lightsuite");
    await t.ask("close");
    await until(() => !alive(t.pid), "it did not end", 10);
    await until(async () => (await at.ran()).at(-1) === "open lightsuite-beta.exe --background", "the new one did not start");
    await t.stop();
    // As if it could not be replaced.
    await at.installOwn();
    const again = await at.start();
    await again.has("Actualizar Lightsuite");
    await again.ask("close");
    await until(() => !alive(again.pid), "it did not end", 10);
    await wait(1000);
    assert.deepEqual(await begun(), ["begin Lightsuite Beta 1.0.0-beta.99 /S /UPDATE /R /ARGS --background"]);
    await again.stop();
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    assert.equal((await begun()).length, 1);
  }],

  "without a window, first the apps that are closed and then Lightsuite": [async (at) => {
    await at.installOwn();
    await at.publish("1.0.0-beta.99");
    await at.install("Doclight", "1.0.0-beta.9");
    await at.install("Sheetlight", "1.1.0-beta.5");
    await at.install("Prooflight");
    await at.orders("stays 60000");
    at.openApp("Doclight");
    await until(async () => (await at.ran()).length === 1, "Doclight did not open");
    await at.orders("slow 700");
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    await until(async () => (await at.ran()).at(-1) === "open lightsuite-beta.exe --background", "the new one did not start");
    endApp(at);
    assert.deepEqual((await at.ran()).slice(1), [
      "begin Sheetlight Beta 1.1.0-beta.6 /S /UPDATE", "end Sheetlight Beta",
      "begin Lightsuite Beta 1.0.0-beta.99 /S /UPDATE /R /ARGS --background", "end Lightsuite Beta", "open lightsuite-beta.exe --background",
    ]);
    assert.deepEqual([at.version("Doclight"), at.version("Sheetlight")], ["1.0.0-beta.9", OFFERED.Sheetlight]);
  }],

  "without a window, it leaves alone the one that has it open": [async (at) => {
    await at.installOwn();
    await at.publish("1.0.0-beta.99");
    const t = await at.start();
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    assert.deepEqual([await at.ran(), alive(t.pid)], [[], true]);
    await t.has("Actualizar Lightsuite");
    await t.stop();
  }],

  "what somebody else signed is not even downloaded": [async (at) => {
    await at.installOwn();
    const asked = await at.publish("1.0.0-beta.99", { other: true });
    const looked = Date.now();
    const { ended, seen } = await at.background({ until: () => asked.length && Date.now() - looked > 4000 });
    // It will look again in a while, in case that the network was wrong.
    assert.deepEqual([ended, seen, asked, await at.ran()], [false, [], ["/feed"], []]);
  }],

  "a copy that is not the installed one does not look for another": [async (at) => {
    // Windows says that it is in the folder of the first one, and these two run from another.
    const asked = await at.publish("1.0.0-beta.99");
    assert.deepEqual(await at.background(), { ended: true, seen: [] });
    const t = await at.start();
    await wait(6000);
    await t.ask("close");
    await until(() => !alive(t.pid), "it did not end", 10);
    await t.stop();
    assert.deepEqual([asked, await at.ran()], [[], []]);
  }],

  "back from its update, it goes on with the apps or says that it is the same": [async (at) => {
    await at.installOwn();
    await at.publish("1.0.0-beta.3");
    await at.install("Doclight", "1.0.0-beta.9");
    const t = await at.start({ given: ["--updated"] });
    await until(async () => at.version("Doclight") === OFFERED.Doclight, "Doclight is the old one");
    await until(async () => (await t.button("Actualizar Doclight").count()) === 0, "it still offers the update");
    assert.equal(await t.page.locator("[role=alert]").count(), 0);
    await t.stop();
    await mkdir(at.file("com.lightsuite.beta/update"), { recursive: true });
    await writeFile(at.file("com.lightsuite.beta/update/tried.txt"), "1.0.0-beta.99");
    const again = await at.start({ given: ["--updated"] });
    await again.alert(/Lightsuite no se ha actualizado\. Vuelve a intentarlo/);
    await again.stop();
  }],

  "in English, and never wider than the window": [async (at) => {
    await at.install("Doclight", "1.0.0-beta.1");
    await at.documents("Doclight", [[`C:\\${"long folder\\".repeat(8)}${"a very long name ".repeat(8)}.docx`, 5]]);
    const t = await at.start({ lang: "en-US" });
    for (const label of ["Update Doclight", "Open Doclight", "More for Doclight", "Install Sheetlight"]) await t.has(label);
    await t.page.setViewportSize({ width: 560, height: 480 });
    await wait(300);
    assert(await t.page.evaluate(() => [...document.querySelectorAll("main, .app, .document, .fit, .row-main, .app-version")].every((node) => node.scrollWidth <= node.clientWidth + 1)));
    assert.match(await t.page.locator(".document").innerText(), /….*\.docx/);
    await t.stop();
  }],
};

const only = process.argv[2];
const left = Object.entries(tests).filter(([title]) => !only || title.includes(only));
let failed = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let one = left.shift(); one; one = left.shift()) {
    const code = await test(one[0], one[1][0], one[1][1]);
    failed += code;
  }
}));
// Only if nobody else has a test there.
try { execFileSync("powershell", ["-NoProfile", "-Command", "$k = 'HKCU:\\Software\\LightsuiteTest'; if ((Test-Path $k) -and -not (Get-ChildItem $k)) { Remove-Item $k }"], { windowsHide: true }); } catch { /* it stays, empty */ }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed);
