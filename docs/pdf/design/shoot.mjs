// Takes the screenshots: PW=<playwright-core folder> CHROME=<chrome-headless-shell> node docs/pdf/design/shoot.mjs [part of a name]
import fs from "node:fs"; import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PW);
const dir = new URL("./", import.meta.url), out = new URL("shots/", dir), only = process.argv[2] || ""; fs.mkdirSync(out, { recursive: true });
/* From a tab to the middle of the page, without letting go. */
export const drag = async (p, n, x, y) => { const t = await p.locator(".tab").nth(n).boundingBox(); await p.mouse.move(t.x + 40, t.y + 20); await p.mouse.down(); await p.mouse.move(t.x + 60, t.y + 80, { steps: 4 }); await p.mouse.move(x, y, { steps: 10 }); await p.waitForTimeout(350); };
/* A signature with the speed of a hand, slow at the start and quick at the end. */
export const scrawl = async p => { const s = await p.evaluate(() => { const q = W.place, l = document.querySelector(`.leaf[data-p="${q.p.id}"]`), r = l.getBoundingClientRect(); return { x: r.left + q.x * l.k, y: r.top + (q.y + q.h) * l.k, k: l.k }; }), w = v => v * s.k, P = [];
  for (let i = 0; i <= 200; i++) { const t = i / 200; P.push([s.x + w(26 + t * 190 + 17 * Math.sin(t * 26)), s.y - w(44 + 40 * Math.sin(t * 26 + 1.3) * (1 - t * .75) + 10 * t)]); }
  await p.mouse.move(...P[0]); await p.mouse.down(); for (let i = 1; i <= 200; i += i < 70 ? 2 : 6) await p.mouse.move(...P[i]); await p.mouse.up(); };
/* The table: choosing sheets, taking them in the hand and leaving them after another one, or at the bottom. */
const pick = async (p, l) => { for (const n of l) await p.locator(".sh").nth(n).click({ modifiers: ["Control"] }); }, weighed = p => p.waitForFunction(() => !/…/.test(document.querySelector(".bar .ctx.on").textContent));
const lift = async (p, n, to) => { const a = await p.locator(".sh").nth(n).boundingBox(); await p.mouse.move(a.x + 30, a.y + 40); await p.mouse.down(); await p.mouse.move(a.x + 50, a.y + 60, { steps: 3 }); await over(p, to); };
const over = async (p, to) => { if (to == null) await p.mouse.move(300, 830, { steps: 8 }); else { const b = await p.locator(".sh").nth(to).boundingBox(); await p.mouse.move(b.x + b.width + 5, b.y + b.height * .6, { steps: 8 }); } await p.waitForTimeout(320); };
const row = async (p, n, to) => { const a = await p.locator(".rh .nm").nth(n).boundingBox(); await p.mouse.move(a.x + 30, a.y + 12); await p.mouse.down(); await p.mouse.move(a.x + 50, a.y - 20, { steps: 3 }); await over(p, to); };
const SHOTS = {
  pagina: {
    leer: ["p=9"], buscar: ["", async p => { await p.keyboard.press("Control+f"); await p.keyboard.type("cubierta"); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); }],
    unir: ["p=28", async (p, w) => { await drag(p, 1, w > 900 ? 700 : 420, 480); }], unida: ["p=28", async (p, w) => { await drag(p, 1, w > 900 ? 700 : 420, 480); await p.mouse.up(); }],
    elegir: ["p=23", async p => { await p.click('.no[data-n="22"]'); await p.fill("#rf", "23-25, 31"); await p.locator("#rf").blur(); }], sacar: ["p=23", async p => { await p.click('.no[data-n="22"]'); await p.fill("#rf", "23-25, 31"); await p.click("[data-do=takeOut]"); await p.mouse.move(700, 600); }],
    reducir: ["doc=anexo", async p => { await p.click("[data-do=squeeze]"); await p.waitForFunction(() => !/…/.test(document.querySelector(".bar .ctx.on").textContent)); await p.mouse.move(700, 600); }],
    firmar: ["doc=contrato", async p => { await p.click("[data-do=sign]"); await scrawl(p); }], firmada: ["doc=contrato", async p => { await p.click("[data-do=sign]"); await scrawl(p); await p.waitForSelector(".ob.on"); }],
    texto: ["p=9", async p => { const r = await p.evaluate(() => { const l = document.querySelector(".pg.now .leaf"), n = textNodes(l).find(t => t.data.startsWith("El plazo solo")), g = document.createRange(); g.selectNodeContents(n); const q = [...g.getClientRects()]; return [q[0].left + 2, q[0].top + 10, q[2].left + 230, q[2].top + 10]; }); await p.mouse.move(r[0], r[1]); await p.mouse.down(); await p.mouse.move(r[2], r[3], { steps: 6 }); await p.mouse.up(); }],
    cerrar: ["p=9", async p => { await p.evaluate(() => { doc().sel = [doc().pages[3].id]; turn(90); }); await p.locator("[data-shut=pliego]").click({ force: true }); }], guardar: ["p=9", async p => { await p.evaluate(() => { doc().sel = [doc().pages[3].id]; turn(90); }); await p.click("[data-pop=p-file]"); await p.click("[data-do=save]"); }],
    linea: ["p=9", async p => { const a = await p.locator(".axis").boundingBox(); await p.mouse.move(a.x + 15, a.y + 470); await p.waitForTimeout(250); }], largo: ["doc=largo&p=400"], campos: ["p=41", async p => { await p.fill("[data-f=nombre]", "Lucía Ferrán Mas").catch(() => { }); await p.fill("[data-f=base]", "298450"); }], acciones: ["p=9", async p => { await p.keyboard.press("Control+k"); await p.keyboard.type("pla"); }],
  },
  mesa: {
    mesa: [""], leer: ["p=9"], buscar: ["", async p => { await p.keyboard.press("Control+f"); await p.keyboard.type("cubierta"); }],
    arrastrar: ["", async p => { await pick(p, [22, 23, 24]); await lift(p, 23, 33); }], nuevo: ["", async p => { await pick(p, [22, 23, 24, 30]); await lift(p, 23); }], sacadas: ["", async p => { await pick(p, [22, 23, 24, 30]); await lift(p, 23); await p.mouse.up(); await p.waitForTimeout(400); }],
    unir: ["", async p => { await row(p, 1, 27); }], unida: ["", async p => { await row(p, 1, 27); await p.mouse.up(); await p.waitForTimeout(400); }], elegir: ["", async p => { await pick(p, [22, 23, 24, 30]); }],
    reducir: ["", async p => { await p.click("[data-do=squeeze] >> visible=true"); await weighed(p); const s = await p.locator(".sh").nth(44).boundingBox(); await p.mouse.move(s.x + s.width * .5, s.y + s.height * .4); }],
    firmar: ["doc=contrato", async p => { await p.click("[data-do=sign]"); }], firmada: ["doc=contrato", async p => { await p.click("[data-do=sign]"); const a = await p.locator(".slip.sig").boundingBox(), s = await p.locator(".sh").nth(7).boundingBox(); await p.mouse.move(a.x + 80, a.y + 40); await p.mouse.down(); await p.mouse.move(s.x + s.width * .65, s.y + s.height * .3, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(500); }],
    iniciales: ["doc=contrato", async p => { await p.click("[data-do=sign]"); await p.click("[data-do=iniAll]"); }], guardar: ["", async p => { await pick(p, [3]); await p.keyboard.press("r"); await p.keyboard.press("Control+s"); }],
  },
};
const b = await chromium.launch({ executablePath: process.env.CHROME, headless: true }), jobs = [];
for (const [page, l] of Object.entries(SHOTS)) for (const [name, [q, act]] of Object.entries(l)) for (const w of [1440, 820]) for (const dark of [0, 1]) { const id = `${page}-${name}-${w}${dark ? "-oscuro" : ""}`; if (id.includes(only)) jobs.push([id, page, q, act, w, dark]); }
const work = async () => { for (let j; (j = jobs.shift());) { const [id, page, q, act, w, dark] = j, p = await b.newPage({ viewport: { width: w, height: 900 } }); p.on("pageerror", e => { console.log(id, e.message); process.exitCode = 1; });
  try { await p.goto(new URL(`${page}.html?${q}${dark ? "&tema=dark" : ""}`, dir).href); await p.waitForSelector("html[data-ready]", { state: "attached" }); await act?.(p, w); await p.waitForTimeout(260); const c = await p.context().newCDPSession(p), { data } = await c.send("Page.captureScreenshot", { format: "webp", quality: 90 }); fs.writeFileSync(new URL(id + ".webp", out), Buffer.from(data, "base64")); } catch (e) { console.log(id, e.message.split("\n")[0]); process.exitCode = 1; } await p.close(); } };
await Promise.all(Array.from({ length: 4 }, work)); await b.close();
