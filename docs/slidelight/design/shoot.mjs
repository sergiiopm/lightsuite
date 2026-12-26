// Screenshots and checks in headless Chromium. PW=<path to playwright-core> node docs/slidelight/design/shoot.mjs [filter]
import fs from "node:fs"; import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.PW || "playwright-core");
const dir = path.dirname(fileURLToPath(import.meta.url)), filter = process.argv[2] || "";
const url = (n, dark) => pathToFileURL(path.join(dir, n + ".html")) + `?ritmo=200${dark ? "&tema=dark" : ""}`;
const E = {
  escena: async p => {}, "escena-texto": async p => { await p.keyboard.press("ArrowRight"); await p.mouse.click(400, 250); },
  "escena-imagen": async p => { for (let i = 0; i < 5; i++) await p.keyboard.press("ArrowRight"); await p.locator(".sv.live [data-o=i]").click(); },
  "escena-forma": async p => { for (let i = 0; i < 9; i++) await p.keyboard.press("ArrowRight"); await p.locator(".sv.live [data-o=b2]").click(); await p.keyboard.press("Escape"); },
  "escena-ensayo": async p => { await p.click("[data-do=rehearse]"); for (const ms of [260, 520, 760, 300]) { await p.waitForTimeout(ms); await p.keyboard.press("ArrowRight"); } await p.waitForTimeout(150); await p.click("[data-do=rehearse]"); },
  "escena-ponente": async p => { await p.keyboard.press("F5"); await p.waitForTimeout(1100); },
  guion: async p => { await p.locator('.blk[data-blk=s2] .ti').click(); },
  "guion-escribir": async p => { await p.locator('.blk[data-blk=s2] [data-f=l2]').click(); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); await p.keyboard.type("Qué gana cada puesto"); for (const l of ["42 puestos con más horas de venta", "12 mesas compartidas en la plaza", "6 horas más de mercado al día"]) { await p.keyboard.press("Enter"); await p.keyboard.type(l); } },
  "guion-seleccion": async p => { const a = p.locator(".blk[data-blk=s6] [data-f=l0]"), z = p.locator(".blk[data-blk=s7] .ti"); await a.click(); const f = await a.boundingBox(), t = await z.boundingBox(); await p.mouse.move(f.x + 60, f.y + 14); await p.mouse.down(); await p.mouse.move(t.x + 150, t.y + 12, { steps: 6 }); await p.mouse.up(); },
  "guion-largo": async p => { await p.locator(".blk[data-blk=s6] .ti").click(); await p.keyboard.press("Control+Enter"); await p.keyboard.type("Motivos para abrir por la tarde"); const L = ["Pan recién hecho hasta las ocho","Pescado con hielo nuevo a las cinco","Fruta de la huerta por cajas","Mesas al sol y a la sombra","Taller de cocina los jueves","Recogida de pedidos sin cola","Música en directo los viernes","Un patio donde esperar al autobús","Luz encendida en toda la calle"]; for (const l of [...L, ...L, ...L]) { await p.keyboard.press("Enter"); await p.keyboard.insertText(l); } const r = await p.evaluate(() => { const m = document.querySelector(".over .full")?.getBoundingClientRect(), c = getSelection().getRangeAt(0).getBoundingClientRect(), v = document.querySelector(".text").getBoundingClientRect(); return !!m && m.height > 0 && m.bottom <= v.bottom + 1 && c.bottom <= m.top + 1; }); if (!r) throw Error("the message is not in view, or covers the caret"); },
  "guion-paleta": async p => { await p.keyboard.press("Control+k"); await p.keyboard.type("comp"); },
  "guion-ponente": async p => { for (let i = 0; i < 2; i++) await p.keyboard.press("ArrowRight"); await p.keyboard.press("F5"); },
  mural: async p => {}, "mural-cerca": async p => { await p.locator(".tile[data-t=s2]").dblclick(); await p.locator(".sv.live [data-o=t]").click(); await p.keyboard.press("Escape"); },
  "mural-version": async p => { await p.click("[data-ver=short]"); }, "mural-titulares": async p => { await p.click("#words"); },
  "mural-ponente": async p => { for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowRight"); await p.keyboard.press("F5"); await p.keyboard.press("ArrowRight"); await p.click("[data-j=s11]"); },
};
const b = await chromium.launch({ executablePath: process.env.CHROME, headless: true }); let bad = 0;
const jobs = Object.keys(E).filter(n => n.includes(filter)).flatMap(n => [[n, 1440, 900, 0], [n, 1440, 900, 1], [n, 820, 900, 0], [n, 820, 900, 1]]);
const work = async () => { for (let j; j = jobs.shift();) { const [n, w, h, dark] = j, p = await b.newPage({ viewport: { width: w, height: h } }); p.on("pageerror", e => { bad++; console.log(n, w, "ERROR", e.message); }); p.on("console", m => m.type() === "error" && console.log(n, m.text()));
  try { p.setDefaultTimeout(8000); await p.goto(url(n.split("-")[0], dark)); await p.evaluate(() => document.fonts.ready); await E[n](p); await p.waitForTimeout(220); const c = await p.context().newCDPSession(p), { data } = await c.send("Page.captureScreenshot", { format: "webp", quality: 90 }); fs.writeFileSync(path.join(dir, "shots", `${n}-${w}${dark ? "-oscuro" : ""}.webp`), Buffer.from(data, "base64")); } catch (e) { bad++; console.log(n, w, dark, "FAIL", e.message.split("\n")[0]); } await p.close(); } };
await Promise.all(Array.from({ length: 6 }, work)); await b.close(); console.log("done, errors:", bad);
