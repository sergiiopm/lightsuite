/* Shared by the three proposals: window, tabs, bar, palette, pages, text search, marks, reduction, ink on the page, undo. */
const ICON = {
plus:{s:"M9 4H11V9H16V11H11V16H9V11H4V9H9Z"},minus:{s:"M5 9H15V11H5Z"},
min:{h:"M5.5 10.5H14.5"},max:{h:"M5.5 5.5H14.5V14.5H5.5Z"},x:{h:"M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"},
undo:{h:"M6.5 7.5H12.5A4 4 0 0 1 12.5 15.5H7.5",s:"M2 7.5 7.5 3.5V11.5Z"},redo:{h:"M13.5 7.5H7.5A4 4 0 0 0 7.5 15.5H12.5",s:"M18 7.5 12.5 3.5V11.5Z"},
search:{h:"M5.5 8.5A3 3 0 0 1 8.5 5.5",k:"M8.5 3A5.5 5.5 0 1 1 8.5 14 5.5 5.5 0 0 1 8.5 3Z",s:"M12.2 13.6 13.6 12.2 18.4 17 17 18.4Z"},
comment:{h:"M2.5 3.5H17.5V13.5H9.5L5.5 17.5V13.5H2.5Z",s:"M5 6H15V8H5ZM5 10H11V11.5H5Z"},
mark:{h:"M2.5 17.5H17.5",s:"M12 2 17 7 10 14H5V9ZM3 14H5V16H3Z"},
/* new for the PDF app: the page is the hairline, the ink is what is done to it */
join:{h:"M4.5 7.5V1.5H15.5V7.5M4.5 12.5V18.5H15.5V12.5",s:"M2 9H18V11H2Z"},
out:{h:"M10.5 2.5H2.5V17.5H12.5V14",s:"M8 7H14V4L19 8.500 14 13V10H8Z"},
shrink:{h:"M2.5 6V2.5H17.5V6M2.5 14V17.5H17.5V14",s:"M9 4H11V6H14L10 9.5 6 6H9ZM9 16H11V14H14L10 10.5 6 14H9Z"},
sign:{h:"M2.5 17.500H17.5",s:"M13.500 1.500 17.500 5.500 8 15H4V11Z"},
turnR:{h:"M3.5 8.500H11.5V18.5H3.5Z",s:"M13 11 9.500 6H12V5H7V3H14V6H16.500Z"},
turnL:{h:"M8.5 8.500H16.5V18.5H8.5Z",s:"M7 11 10.500 6H8V5H13V3H6V6H3.500Z"},
del:{h:"M4.5 2.5H15.5V17.5H4.5Z",k:"M7 7 13 13M13 7 7 13"},
print:{h:"M5.5 7V2.5H14.5V7M5.5 15H2.5V7.5H17.5V15H14.5",s:"M6 12H14V18H6Z"},
copy:{h:"M6.5 6V2.5H17.5V13.5H14",s:"M2 7H13V18H2Z"},
strike:{h:"M4.5 4.5H15.5M4.5 15.5H11.5",s:"M2 9H18V11H2Z"},
up:{s:"M10 5 16 13H4Z"},down:{s:"M10 15 4 7H16Z"},next:{s:"M7 4 14 10 7 16Z"},prev:{s:"M13 4 6 10 13 16Z"},
pages:{h:"M6.5 6V2.5H16.5V14.5H13",s:"M3 7H12V18H3Z"},list:{h:"M7.5 4.5H17.5M7.5 10.5H17.5M7.5 16.5H17.5",s:"M2 3H5V6H2ZM2 9H5V12H2ZM2 15H5V18H2Z"},
again:{h:"M2.5 17.500H17.5",k:"M4 13C6 4 9 4 8.500 9 8 14 11 13 12.500 9 13 12 14.500 12 16.500 10"},
drag:{h:"M10.5 2V18",s:"M2 10 7 5V15ZM19 10 14 5V15Z"},
};
const icon = n => { const d = ICON[n]; return `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${d.h ? `<path class="h" d="${d.h}"/>` : ""}${d.s ? `<path class="s" d="${d.s}"/>` : ""}${d.k ? `<path class="k" d="${d.k}"/>` : ""}</svg>`; };
const CARET = '<svg class="c" viewBox="0 0 7 4"><path d="M0 0H7L3.5 4Z"/></svg>';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const el = html => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const clamp = (a, v, b) => Math.max(a, Math.min(b, v));
const URLQ = new URLSearchParams(location.search), CALM = matchMedia("(prefers-reduced-motion:reduce)");
const mb = kb => { const v = kb / 1000, d = v >= 10 ? 1 : v >= 1 ? 1 : 0; return v < 1 ? `${Math.round(kb)} KB` : `${v.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d })} MB`; };
const many = (n, one, more) => `${n.toLocaleString("es-ES")} ${n === 1 ? one : more}`, pags = n => many(n, "página", "páginas");
/* 23, 24, 25 and 31 are written "23-25, 31", and read back the same way. */
const spans = l => { const o = []; for (const n of l) { const e = o.at(-1); e && e[1] === n - 1 ? e[1] = n : o.push([n, n]); } return o; };
const write = l => spans(l).map(([a, b]) => a === b ? a : `${a}-${b}`).join(", ");
const speak = l => { const s = spans(l), t = s.map(([a, b]) => a === b ? `${a}` : b === a + 1 ? `${a} y ${b}` : `${a} a ${b}`), n = t.length; return (l.length === 1 ? "la página " : "las páginas ") + (n > 1 ? `${t.slice(0, -1).join(", ")} y ${t.at(-1)}` : t[0]); };
const readPages = (t, max) => { const out = new Set(); for (const p of t.split(/[,;\s]+(?![^-]*-\s)/).filter(Boolean)) { const m = /^(\d+)(?:-(\d+))?$/.exec(p.replace(/[–—]/g, "-")); if (!m) return null; let a = +m[1], b = +(m[2] || a); if (a > b) [a, b] = [b, a]; if (a < 1 || b > max) return null; for (let i = a; i <= b; i++) out.add(i); } return [...out].sort((a, b) => a - b); };

/* ---------- state ---------- */
let uid = 1; const nid = () => "u" + uid++;
/* One way for each action. The button, the key, the menu and the list of all the actions ask for it by its name, and the page may do it its own way. */
const act = (name, b) => (page.do?.[name] || DO[name])?.(b);
const S = { tabs: [], cur: null, docs: {}, find: null, mode: "read" };
let page = {}, lastKey = false;
/* What comes from the keyboard never moves, and only it shows the focus on the large surfaces. */
const byKey = on => { lastKey = on; document.body.classList.toggle("pointer", !on); };
let tabbing = false; addEventListener("keydown", e => { if (/^(Control|Shift|Alt|Meta)$/.test(e.key)) return; tabbing = e.key === "Tab"; byKey(true); }, true); addEventListener("pointerdown", () => { tabbing = false; byKey(false); }, true);
const open = (src, id = src) => { const s = PAPER[src]; S.docs[id] = { id, name: s.name, seal: s.seal || null, pages: s.pages.map((_, n) => ({ id: nid(), src, n, rot: 0 })), groups: {}, marks: [], notes: [], objs: [], fields: {}, pics: {}, sel: [], undo: [], redo: [], v: 0, safe: 0, at: 0, zoom: 1, dirty: false }; S.tabs.push(id); return S.docs[id]; };
const doc = () => S.docs[S.cur], tpl = p => PAPER[p.src].pages[p.n], sized = p => { const t = tpl(p); return p.rot % 180 ? { w: t.h, h: t.w } : { w: t.w, h: t.h }; };
const KEEP = ["pages", "groups", "marks", "notes", "objs", "fields", "pics", "seal", "broken"];
const freeze = d => JSON.stringify(Object.fromEntries(KEEP.map(k => [k, d[k]])));
/* Every state of the file has a number, and saving keeps the number that was saved. So a file is changed when it is not in the state of the disk,
   also after undoing or redoing past it. `what` is said by the button that undoes it. */
const fits = d => { d.dirty = d.v !== d.safe; }, settle = d => { d.safe = d.v; d.dirty = false; S.typing = null; d.disk = JSON.stringify(Object.fromEntries(["name", "gone", ...KEEP].map(k => [k, d[k]]))); };
const snap = (d = doc(), what, was = freeze(d)) => { hush(); d.undo.push({ s: was, v: d.v, what }); if (d.undo.length > 60) d.undo.shift(); d.redo.length = 0; d.v = nid(); fits(d); }, unsnap = d => { d.v = d.undo.pop().v; fits(d); };
const travel = (a, b) => { const d = doc(); if (!d[a].length) return; const e = d[a].pop(), o = JSON.parse(e.s); d[b].push({ s: freeze(d), v: d.v, what: e.what }); for (const k of KEEP) d[k] = o[k]; d.v = e.v; S.typing = null; d.sel = d.sel.filter(i => d.pages.some(p => p.id === i)); fits(d); S.obj = null; hush(); page.all(); changed(); };
const undo = () => travel("undo", "redo"), redo = () => travel("redo", "undo");
const picsOf = p => (tpl(p).pics ??= [...tpl(p).html.matchAll(/data-pic="(\w+)"/g)].map(m => m[1]));
/* What each picture would weigh in the real file: the page, less its text, shared among its pictures. */
const TEXT_KB = 20, picKb = p => (tpl(p).kb - TEXT_KB) / picsOf(p).length;
const pageKb = (p, pics = doc().pics) => { const l = picsOf(p); return l.some(k => pics[k]) ? TEXT_KB + l.reduce((a, k) => a + (pics[k] ? pics[k].bytes / 1000 : picKb(p)), 0) : tpl(p).kb; };
const weight = (d, pics = d.pics) => d.pages.reduce((a, p) => a + pageKb(p, pics), 0);
/* Changing a signed file breaks its signature. It is said where it happens and never stops the work. */
const sealAt = (d, gone = d.gone) => Math.max(+d.broken || 0, +gone || 0), signedNow = d => d.seal && sealAt(d) < 2, LOSES = (seal, k = 2) => k < 2 ? `La firma digital del ${seal} cubre el documento de antes de tu cambio.` : `Al guardarlo se pierde la firma digital del ${seal}.`, LOST = (d, k = 2) => d.seal && !d.steps && sealAt(d) < k ? LOSES(d.seal, k) : "";
const breakSeal = (d, k = 2) => { page.breakSeal?.(d, k); if (d.seal && !d.steps) d.broken = Math.max(+d.broken || 0, k); }, sealOf = (d, gone = d.gone) => !d.seal ? "" : ["Con firma digital", "La firma digital cubre la versión de antes", gone >= 2 ? "Sin firma digital" : "La firma digital se perderá al guardar"][sealAt(d, gone)];

/* ---------- the paper: one master of each page, measured once, and copies of it on screen ---------- */
const masters = new Map(), norm = s => [...s].map(c => c === "\u00a0" ? " " : (c.normalize("NFD")[0] || c).toLowerCase()).join("");
const textNodes = root => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, n => n.parentElement.closest("[data-skip],svg") || !n.data.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT), l = []; while (w.nextNode()) l.push(w.currentNode); return l; };
let stock;
function master(src, n) { const key = src + n; if (masters.has(key)) return masters.get(key);
  const t = PAPER[src].pages[n], e = el(`<div class="paper" style="width:${t.w}px;height:${t.h}px">${t.html}</div>`); for (const i of $$("img[data-pic]", e)) i.src = PICS[i.dataset.pic]; stock.append(e);
  const nodes = textNodes(e); let text = "", at = [], was = null; for (const q of nodes) { const b = q.parentElement.closest("p,li,td,th,h1,h2,h3,dt,dd,figcaption,a,label,text,div"); const br = q.previousSibling || (q.parentElement !== b && q.parentElement.previousSibling); if (was && (b !== was || br?.nodeName === "BR")) text += "\n"; was = b; at.push(text.length); text += q.data; }
  const heads = $$("[data-h]", e).map(h => ({ l: +h.dataset.h, t: h.dataset.t, y: h.classList.contains("hh") ? 0 : place(h, e).y / t.h, quiet: "quiet" in h.dataset })), m = { e, text, low: norm(text), at, nodes, heads, rows: nodes.map(q => { const c = q.parentElement.closest("td"), f = c?.parentElement.cells[0]; return f && f !== c && c.closest("tbody") ? f.textContent.trim() : ""; }), sign: $$("[data-sign]", e).map(s => ({ who: s.dataset.sign, ...place(s, e) })) };
  masters.set(key, m); return m; }
const place = (n, root) => { let x = 0, y = 0, e = n; while (e && e !== root) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; } return { x, y, w: n.offsetWidth, h: n.offsetHeight }; };
const rangeIn = (nodes, m, a, b) => { const find = i => { let k = m.at.findLastIndex(v => v <= i); return [nodes[k], Math.min(i - m.at[k], nodes[k].length)]; }; const r = document.createRange(); r.setStart(...find(a)); const [n, o] = find(b - 1); r.setEnd(n, Math.min(o + 1, n.length)); return r; };
const whereIn = (p, a) => { const m = master(p.src, p.n), r = rangeIn(m.nodes, m, a, a + 1).getBoundingClientRect(), o = m.e.getBoundingClientRect(), t = tpl(p); return { x: r.left - o.left, y: r.top - o.top, h: r.height, fy: p.rot === 90 ? (r.left - o.left) / t.w : p.rot === 180 ? 1 - (r.top - o.top) / t.h : p.rot === 270 ? 1 - (r.left - o.left) / t.w : (r.top + r.height / 2 - o.top) / t.h }; };
/* A page at a scale. `still` is a small copy that cannot be touched. */
const TURN = { 0: () => "", 90: (w, h) => `translate(${h}px,0) rotate(90deg) `, 180: (w, h) => `translate(${w}px,${h}px) rotate(180deg) `, 270: (w) => `translate(0,${w}px) rotate(270deg) ` };
function fitLeaf(leaf, p, k) { const s = sized(p), t = tpl(p), q = leaf.firstElementChild; leaf.style.width = s.w * k + "px"; leaf.style.height = s.h * k + "px"; leaf.style.setProperty("--k", k); q.style.transform = `${TURN[p.rot](t.w * k, t.h * k)}scale(${k})`; leaf.k = k; }
function leafOf(p, k, still, d = doc()) {
  const leaf = document.createElement("div"); leaf.className = "leaf" + (still ? " still" : ""); leaf.dataset.p = p.id; const c = master(p.src, p.n).e.cloneNode(true); leaf.append(c); if (still) { leaf.inert = true; }
  for (const i of $$("img[data-pic]", c)) if (d.pics[i.dataset.pic]) i.src = d.pics[i.dataset.pic].url;
  const f = d.fields[p.id]; for (const i of $$("[data-f]", c)) { if (f && i.dataset.f in f) i.type === "checkbox" ? i.checked = f[i.dataset.f] : i.value = f[i.dataset.f]; if (still) i.tabIndex = -1; }
  drawObs(leaf, p, d); fitLeaf(leaf, p, k); return leaf; }
const obHtml = o => `<div class="ob${S.obj === o.id ? " on" : ""}" data-o="${o.id}" tabindex="0" role="group" aria-label="${o.ini ? "Iniciales" : "Firma"}. Las flechas la mueven y Supr la quita" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px"><svg viewBox="${o.vb.join(" ")}" preserveAspectRatio="none"><path d="${o.d}"/></svg>${["nw", "ne", "se", "sw"].map((h, i) => `<i data-h="${h}" style="left:${i % 3 ? "100%" : 0};top:${i > 1 ? "100%" : 0};margin:calc(-4.5px/var(--k));cursor:${h}-resize"></i>`).join("")}</div>`;
function drawObs(leaf, p, d = doc()) { const c = leaf.firstElementChild; $$(".ob", c).forEach(n => n.remove()); for (const o of d.objs) if (o.pg === p.id) c.append(el(obHtml(o))); }

/* ---------- headings, search ---------- */
/* Every heading of the file with the place where it is, counted in pages. Pages joined from a file without bookmarks bring one of their own. */
function heads(d = doc()) { if (d.hk === d.pages && d.hv) return d.hv; const o = []; let g = null;
  d.pages.forEach((p, i) => { const own = p.g && d.groups[p.g], l = master(p.src, p.n).heads; if (own && p.g !== g) o.push({ l: 0, t: own.name, p: i, y: 0, at: i, g: p.g, join: true }); g = p.g || null; for (const h of l) o.push({ l: own ? h.l + 1 : h.l, t: h.t, p: i, y: p.rot ? 0 : h.y, at: i + (p.rot ? 0 : h.y), g: p.g || null, quiet: h.quiet }); });
  d.hk = d.pages; return d.hv = o; }
/* The heading that rules a place. The pages of another file joined in the middle do not count for the ones after them. */
const headAt = (at, d = doc(), eps = .02) => { const g = d.pages[clamp(0, Math.floor(at), d.pages.length - 1)]?.g || null; return heads(d).findLast(h => h.at <= at + eps && h.g === g) || null; };
function search(q, d = doc()) { const n = norm(q.trim()), hits = []; if (n.length < 2) return hits;
  d.pages.forEach((p, i) => { const m = master(p.src, p.n); for (let a = m.low.indexOf(n); a >= 0; a = m.low.indexOf(n, a + n.length)) { const w = whereIn(p, a); hits.push({ i: hits.length, p: i, a, b: a + n.length, at: i + w.fy, y: w.y, x: w.x, ...around(m.text, a, a + n.length, m.rows[m.at.findLastIndex(v => v <= a)]) }); } }); return hits; }
function around(t, a, b, row) { /* A cell alone says little, so the name of its row goes before. */ let s = a, e = b; while (s > 0 && t[s - 1] !== "\n" && !(t[s - 1] === " " && /[.?!]/.test(t[s - 2] || "") && a - s > 2) && a - s < 46) s--; while (e < t.length && t[e] !== "\n" && !/[.?!]/.test(t[e]) && e - b < 80) e++;
  const cutS = s > 0 && a - s >= 46, cutE = e < t.length && e - b >= 80; if (cutS) s = t.indexOf(" ", s) + 1 || s; if (cutE) e = t.lastIndexOf(" ", e); if (s > a) s = a; if (e < b) e = b;
  /* The number of a heading touches its words in the page, where a gap parts them, and here it is written as in the index. */
  const apart = v => v.replace(/(^|\s)(\d{1,2})(?=[A-ZÁÉÍÓÚÑ¿])/g, "$1$2. "), word = t.slice(a, b), pre = t.slice(s, a); return { pre: (row ? row + ". " : "") + (cutS ? "… " : "") + apart(/^[A-ZÁÉÍÓÚÑ¿]/.test(word) ? pre.replace(/(^|\s)(\d{1,2})$/, "$1$2. ") : pre), word: apart(word), post: t.slice(b, e) + (cutE ? " …" : "") }; }
const scans = d => d.pages.filter(p => !master(p.src, p.n).text.trim()).length;
/* Marks are painted with the Highlight API, over the text and without touching it, so that a selection survives. */
const TINTS = { agua: ["Agua", "#c3e6e3"], coral: ["Coral", "#ffd3c7"], lila: ["Lila", "#ddd5f5"], gris: ["Gris", "#dcdfe3"] };
function paintMarks(leaves) { if (!CSS.highlights) return; const d = doc(), g = {}; const put = (k, r) => (g[k] ??= []).push(r);
  for (const leaf of leaves) { const i = d.pages.findIndex(p => p.id === leaf.dataset.p), p = d.pages[i]; if (!p) continue; const m = master(p.src, p.n); if (!m.nodes.length) continue; const r = (a, b) => rangeIn(leaf.nodes ??= textNodes(leaf.firstElementChild), m, a, b);
    for (const k of d.marks) if (k.pg === p.id) put(k.k === "strike" ? "strike" : "hl-" + k.c, r(k.a, k.b)); for (const k of d.notes) if (k.pg === p.id) put("note", r(k.a, k.b));
    if (S.find) for (const h of S.find.hits) if (h.p === i) put(h.i === S.find.i ? "now" : "hit", r(h.a, h.b)); }
  CSS.highlights.clear(); const pr = ["hl-gris", "hl-lila", "hl-coral", "hl-agua", "note", "strike", "hit", "now"]; for (const k in g) { const h = new Highlight(...g[k]); h.priority = pr.indexOf(k); CSS.highlights.set(k, h); } }
/* The selection of the browser, as places in the text of each page. */
function picked() { const g = getSelection(); if (!g.rangeCount || g.isCollapsed) return []; const r = g.getRangeAt(0), out = [];
  for (const leaf of page.leaves()) { if (!r.intersectsNode(leaf)) continue; const p = doc().pages.find(q => q.id === leaf.dataset.p); if (!p) continue; const m = master(p.src, p.n); leaf.nodes ??= textNodes(leaf.firstElementChild); let a = -1, b = -1;
    leaf.nodes.forEach((n, k) => { if (!r.intersectsNode(n)) return; const s = n === r.startContainer ? r.startOffset : 0, e = n === r.endContainer ? r.endOffset : n.length; if (e <= s) return; if (a < 0) a = m.at[k] + s; b = m.at[k] + e; }); if (a >= 0) out.push({ pg: p.id, a, b, text: m.text.slice(a, b) }); }
  return out; }
const markText = (k, c) => { const l = picked(); if (!l.length) return; const d = doc(), same = d.marks.filter(m => m.k === k && (k === "strike" || m.c === c) && l.some(s => s.pg === m.pg && s.a === m.a && s.b === m.b)); snap(); if (same.length) d.marks = d.marks.filter(m => !same.includes(m)); else for (const s of l) { if (k !== "strike") d.marks = d.marks.filter(m => !(m.k === "hl" && m.pg === s.pg && m.a >= s.a && m.b <= s.b)); d.marks.push({ id: nid(), pg: s.pg, a: s.a, b: s.b, k, c }); } const told = LOST(d, 1); breakSeal(d, 1); page.marks(); changed(); if (told) tell(told, ["Deshacer", undo]); };
/* A drawing of a signature says once in each file what it is not. */
const inkSay = d => d.told ? "" : (d.told = true, "Es un dibujo y no prueba quién firma.");
const copyText = async () => { const t = picked().map(s => s.text).join("\n") || getSelection().toString(); try { await navigator.clipboard.writeText(t); } catch { document.execCommand("copy"); } tell("Copiado."); };

/* ---------- pages ---------- */
const nums = (d = doc()) => d.pages.flatMap((p, i) => d.sel.includes(p.id) ? [i + 1] : []);
const choose = ids => { const d = doc(); d.sel = ids; S.obj = null; if (ids.length) getSelection().removeAllRanges(); page.chosen?.(); changed(); };
function turn(by) { const d = doc(), n = nums(); if (!n.length) return; snap(); d.pages = d.pages.map(p => d.sel.includes(p.id) ? { ...p, rot: (p.rot + by + 360) % 360 } : p); const l = LOST(d, 1); breakSeal(d, 1); page.all(); changed(); if (l) tell(l, ["Deshacer", undo]); }
function drop() { const d = doc(), n = nums(); if (!n.length) return; if (n.length === d.pages.length) return tell("Un PDF tiene que tener al menos una página."); snap(); const l = LOST(d); breakSeal(d); d.pages = d.pages.filter(p => !d.sel.includes(p.id)); d.sel = []; page.all(n[0] - 1); changed(); tell(`${n.length === 1 ? "Quitada" : "Quitadas"} ${speak(n)}. ${l}`, ["Deshacer", undo]); }
/* The pages taken out are a new file. The ones here stay, and the notice says so and offers to remove them. */
function takeOut() { const d = doc(), n = nums(); if (!n.length) return; const id = nid(), from = d.id, ids = [...d.sel], pages = d.pages.filter(p => ids.includes(p.id)), map = {};
  const e = S.docs[id] = { id, name: `${n.length === 1 ? "Página" : "Páginas"} ${write(n)}`, pages: pages.map(p => { const q = nid(); map[p.id] = q; return { ...p, id: q }; }), groups: { ...d.groups }, pics: { ...d.pics }, fields: {}, undo: [], redo: [], v: 0, safe: null, sel: [], at: 0, zoom: 1, dirty: true, seal: null };
  for (const k of ["marks", "notes", "objs"]) e[k] = d[k].filter(m => map[m.pg]).map(m => ({ ...m, id: nid(), pg: map[m.pg] })); for (const p of pages) if (d.fields[p.id]) e.fields[map[p.id]] = { ...d.fields[p.id] };
  S.tabs.splice(S.tabs.indexOf(d.id) + 1, 0, id); d.sel = []; go(id); tell(`${n.length === 1 ? "Esta página sigue" : `Estas ${n.length} páginas siguen`} también en ${d.name}.${signedNow(d) ? ` Al ${n.length === 1 ? "quitarla" : "quitarlas"} de allí se pierde su firma digital.` : ""}`, [`${n.length === 1 ? "Quitarla" : "Quitarlas"} de allí`, () => { go(from); doc().sel = ids; drop(); }]); }
function moveSel(to) { const d = doc(), m = d.pages.filter(p => d.sel.includes(p.id)); if (!m.length) return; const before = d.pages.slice(0, to).filter(p => !d.sel.includes(p.id)), after = d.pages.slice(to).filter(p => !d.sel.includes(p.id)), next = [...before, ...m, ...after]; if (next.every((p, i) => p === d.pages[i])) return; snap(); const l = LOST(d); breakSeal(d); d.pages = next; page.all(before.length); changed(); if (l) tell(l, ["Deshacer", undo]); }
function join(src, to) { const d = doc(), s = S.docs[src]; if (!s || s === d) return; snap(); const l = LOST(d); breakSeal(d); const g = nid(), map = {}; const add = s.pages.map(p => { const q = nid(); map[p.id] = q; return { ...p, id: q, g }; }); d.groups[g] = { name: s.name };
  for (const k of ["marks", "notes", "objs"]) d[k].push(...s[k].map(m => ({ ...m, id: nid(), pg: map[m.pg] }))); for (const p of s.pages) if (s.fields[p.id]) d.fields[map[p.id]] = { ...s.fields[p.id] }; Object.assign(d.pics, s.pics);
  d.pages = [...d.pages.slice(0, to), ...add, ...d.pages.slice(to)]; page.all(to); changed(); tell(`${s.name} ya está dentro, ${behind(to)}. Ahora son ${pags(d.pages.length)} y ${mb(weight(d))}. ${l}`, ["Deshacer", undo]); }
const behind = to => to === 0 ? "delante de la primera" : `detrás de la ${to}`;

/* ---------- reducing, for real ---------- */
/* The levels of the engine, and the steps it tries to get under a weight. Dots of a photo, dots of a scan that fills its page, and quality. At 150 a
   printed 6 of five points looks like an 8, so the scan of a page keeps 200 a little longer. */
const LEVELS = { ligera: ["Ligera", [200, 200, .85]], media: ["Media", [150, 200, .75]], fuerte: ["Fuerte", [100, 100, .6]] };
const LADDER = [[200, 200, .85], [175, 200, .8], [150, 200, .75], [125, 150, .65], [100, 100, .6], [85, 85, .45], [72, 72, .3]];
const reduced = (p, d = doc()) => picsOf(p).some(k => d.pics[k]);
/* A button says what it undoes, so this one is there only when the reduction is the last thing that was done. */
const already = what => { const u = doc().undo, last = u.at(-1)?.what === "reduce"; tell(`${what} ${last ? "Si quieres otro nivel, deshaz la reducción y vuelve a empezar." : u.some(x => x.what === "reduce") ? "Para probar otro nivel, vuelve con Ctrl Z hasta antes de reducir." : "Para probar otro nivel hace falta el archivo de antes de reducir."}`, last ? ["Deshacer la reducción", undo] : null); };
const loaded = {}, picture = k => loaded[k] ??= new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = PICS[k]; }), made = {};
/* Draws the picture again with fewer dots and reads the bytes that come out. */
const inches = {}, fills = {}; const inchesOf = p => { const t = tpl(p); for (const i of $$("img[data-pic]", master(p.src, p.n).e)) { inches[i.dataset.pic] = i.offsetWidth / 96; fills[i.dataset.pic] = i.offsetWidth > t.w * .9 && i.offsetHeight > t.h * .9; } }, isScan = p => !master(p.src, p.n).text.trim();
/* What happens to the text of the pages that are reduced. In a scan the text is part of the picture. */
const textSay = l => { const n = l.filter(isScan).length; return !n ? "El texto sigue igual." : n === l.length ? `El texto de ${n === 1 ? "esta página" : "estas páginas"} es parte de la foto y también pierde detalle.` : `El texto de ${n === 1 ? "la página escaneada" : `las ${n} páginas escaneadas`} es parte de la foto y también pierde detalle.`; };
const remake = (k, dpi, q) => made[`${k} ${dpi} ${q}`] ??= (async () => { const i = await picture(k), c = document.createElement("canvas"), r = i.naturalHeight / i.naturalWidth; c.width = Math.round(inches[k] * dpi); c.height = Math.round(c.width * r); const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(i, 0, 0, c.width, c.height); const b = await new Promise(f => c.toBlob(f, "image/jpeg", q)); return { url: URL.createObjectURL(b), bytes: b.size, dpi, w: c.width }; })();
async function remakeAll(d, [dpi, page, q], live) { const keys = [...new Set(d.pages.flatMap(p => (inchesOf(p), picsOf(p))))], out = {}; for (const k of keys) { if (live && !live()) return null; out[k] = await remake(k, fills[k] ? page : dpi, q); } return out; }
async function remakeUnder(d, kb, live) { let a = 0, b = LADDER.length - 1, best = null; while (a <= b) { const m = (a + b) >> 1, r = await remakeAll(d, LADDER[m], live); if (!r) return null; if (weight(d, r) < kb) { best = { pics: r, step: LADDER[m] }; b = m - 1; } else a = m + 1; } return best || { pics: await remakeAll(d, LADDER.at(-1), live), step: LADDER.at(-1), over: true }; }

/* ---------- shell ---------- */
const B = (i, label, attrs = "", text = "", caret = false, cls = "") => `<button class="b" ${attrs} aria-label="${label}" title="${label}">${i ? icon(i) : ""}${text ? `<span class="lbl ${cls}">${text}</span>` : ""}${caret ? CARET : ""}</button>`;
const G = '<i class="gap"></i>';
const BR = brandChoice();
function boot(p) {
  page = p; document.title = BR.name.name; stock = el('<div class="stock" aria-hidden="true"></div>');
  document.body.innerHTML = `<header class="title"><button class="mark" aria-label="Menú de ${BR.name.name}" data-pop="p-file">${markSvg(BR.mark, BR.color.value, 22)}</button><div class="tabs" role="tablist" aria-label="Documentos abiertos"></div><button class="tabsall" hidden data-pop="p-tabs" aria-expanded="false" aria-label="Todas las pestañas" title="Todas las pestañas">${CARET}</button><button class="newtab" aria-label="Abrir un PDF" data-do="openFile">${icon("plus")}</button><i class="space"></i>
  <div class="win"><button aria-label="Minimizar" tabindex="-1">${icon("min")}</button><button aria-label="Maximizar" tabindex="-1">${icon("max")}</button><button class="x" aria-label="Cerrar" tabindex="-1" data-do="quit">${icon("x")}</button></div></header>
  <div class="bar" role="toolbar" aria-label="Herramientas">${B("undo", "Deshacer", 'data-do="undo"')}${B("redo", "Rehacer", 'data-do="redo"')}<i class="gap"></i>${Object.entries(p.bars).map(([k, h]) => `<div class="ctx" data-ctx="${k}">${h}</div>`).join("")}</div>
  <main class="stage">${p.stage}</main>
  <footer class="foot"><div id="fl"></div><div id="fr"><button data-do="theme" id="theme"></button><button class="t" data-do="zoomOut" aria-label="Alejar">−</button><button class="z" data-do="zoomFit" id="zoom" title="Ajustar al ancho"></button><button class="t" data-do="zoomIn" aria-label="Acercar">+</button></div></footer>
  <div popover class="pop" id="p-file"><button class="it" data-do="openFile">Abrir…<kbd>Ctrl O</kbd></button><button class="it" data-do="save">Guardar<kbd>Ctrl S</kbd></button><button class="it" data-do="saveAs">Guardar una copia…</button><hr><button class="it" data-do="print">Imprimir…<kbd>Ctrl P</kbd></button><button class="it" data-do="lock">Poner contraseña…</button><button class="it" data-do="toPics">Guardar las páginas como imágenes…</button><hr><button class="it" data-do="palette">Todas las acciones<kbd>Ctrl K</kbd></button></div>
  <div popover class="pop" id="p-tabs"></div><div popover class="pop" id="p-tint"><h3>Color de resaltar</h3><div class="tints"></div></div><div popover class="pop" id="p-seal"></div>${p.pops || ""}
  <dialog class="pal" aria-label="Buscar acción"><input placeholder="Busca una acción, un apartado o una página" role="combobox" aria-expanded="true" aria-controls="res" aria-label="Buscar acción" spellcheck="false"><div class="res" id="res" role="listbox"></div></dialog><dialog class="ask" aria-labelledby="ask-t"><h2 id="ask-t"></h2><p></p><div></div></dialog><div class="sr" aria-live="polite" id="live"></div><input type="file" id="file" accept=".pdf" hidden>`;
  document.body.append(stock); $(".bar").addEventListener("mousedown", e => { if (!e.target.closest("input")) e.preventDefault(); });
  setTheme(URLQ.get("tema") || "light"); wirePops(); wire(); return document.fonts.ready.then(() => Promise.all(["400 14px 'Source Serif 4'", "italic 400 14px 'Source Serif 4'", "400 14px 'STIX Two Text'", "700 14px 'STIX Two Text'", "400 14px Archivo", "700 14px Archivo", "500 13px 'Schibsted Grotesk'"].map(f => document.fonts.load(f)))).then(() => { page.init(); page.all(); changed(); /* ?flujo= opens the page at the start of a flow, ready to try. */ page.flow?.[URLQ.get("flujo")]?.(); document.documentElement.dataset.ready = 1; });
}
const setTheme = t => { document.documentElement.dataset.theme = t; $("#theme").textContent = t === "dark" ? "Claro" : "Oscuro"; };
const tabHtml = id => { const d = S.docs[id]; return `<div class="tab" role="tab" data-tab="${id}" aria-selected="${id === S.cur}" tabindex="${id === S.cur ? 0 : -1}" title="${esc(d.name)}"><span>${esc(d.name)}</span><i class="end">${d.dirty ? '<i class="dot"></i>' : ""}<button class="shut" tabindex="-1" data-shut="${id}" aria-label="Cerrar ${esc(d.name)}">${icon("x")}</button></i></div>`; };
const drawTabs = () => { const t = $(".tabs"), f = t.contains(document.activeElement); t.innerHTML = S.tabs.map(tabHtml).join(""); if (f) $(".tab[aria-selected=true]")?.focus({ preventScroll: true }); fitTabs(); };
/* The tabs shrink, then they scroll, and then a button opens the list of all. The one being read is brought into view when it changes, and the
   wheel is free to leave it. */
const fitTabs = again => { const t = $(".tabs"), key = S.cur + S.tabs.length; $(".tabsall").hidden = t.scrollWidth <= t.clientWidth + 1; if (t.key === key && !again) return; t.key = key; const n = $(".tab[aria-selected=true]", t); if (!n) return; const l = n.offsetLeft, r = l + n.offsetWidth; if (l < t.scrollLeft) t.scrollLeft = l; else if (r > t.scrollLeft + t.clientWidth) t.scrollLeft = r - t.clientWidth; };
function go(id) { if (!S.docs[id] || id === S.cur) return; if (S.cur) page.leave?.(); S.cur = id; S.obj = null; hush(); getSelection().removeAllRanges(); if (S.find) S.find = null; page.arrive(); changed(); }
/* Closing asks as Windows does, and what is asked can always be left as it was. */
/* A page of the app may hold several files in one tab, and then it says their names and saves them itself. */
const UNSIGNED = "Termina la firma o cancélala, y después guarda.", nameOf = d => page.nameOf?.(d) ?? d.name, NOQUIT = "Aquí se cerraría la ventana. La maqueta se queda abierta.";
/* A comment half written is one more change, and it is saved with the rest. A signature half drawn cannot be, so it is said. */
const halfOf = id => id === S.cur ? page.half?.() : S.docs[id].draft?.text?.trim() ? "note" : S.docs[id].pen ? "sign" : null, pending = id => S.docs[id].dirty || halfOf(id);
function askClose(id, then) { const d = S.docs[id], h = halfOf(id); if (h) go(id); if (h === "sign" && !d.dirty) return ask(`¿Cerrar ${nameOf(d)} sin terminar la firma?`, "", [["Cerrar sin firmar", then]]);
  ask(`¿Guardar los cambios de ${nameOf(d)}?`, h === "note" ? "El comentario a medio escribir se guarda también." : h ? "La firma a medio dibujar no se guarda." : "", [["Guardar", () => { if (h === "note") act("noteOk"); save(d, then); }], ["No guardar", then]]); }
function shut(id, sure) { const d = S.docs[id]; if (!sure && pending(id)) return askClose(id, () => shut(id, true));
  if (S.tabs.length === 1) return tell(NOQUIT); const i = S.tabs.indexOf(id), now = id === S.cur; if (now) page.leave?.(); S.tabs.splice(i, 1); d.draft = d.pen = null; if (d.dirty) forget(d); if (now) { S.cur = null; go(S.tabs[Math.min(i, S.tabs.length - 1)]); } else drawTabs(); }
/* What was not saved is thrown away, so opening it again brings the file of the disk. */
const forget = d => { if (!d.disk) return delete S.docs[d.id]; Object.assign(d, JSON.parse(d.disk), { undo: [], redo: [], sel: [], draft: null, pen: null }); settle(d); };
function quit(skip) { const l = Array.isArray(skip) ? skip : [], id = S.tabs.find(t => pending(t) && !l.includes(t)); if (!id) return tell(NOQUIT); askClose(id, () => quit([...l, id])); }
/* The first answer is the one offered. Escape and Cancelar do nothing. */
function ask(title, text, acts, field = "") { closePops(); hush(); const q = $(".ask"), back = document.activeElement; $("h2", q).textContent = title; $("p", q).textContent = text; $("p", q).hidden = !text; const row = $("div", q); $(".ask1", q)?.remove(); if (field) row.before(el(field)); const inp = $(".ask1 input", q); inp?.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("button", row).click(); } }); row.innerHTML = [...acts.map(a => a[0]), "Cancelar"].map((t, i) => `<button class="go${i ? "" : " main"}">${esc(t)}</button>`).join(""); q.classList.toggle("now", lastKey);
  $$("button", row).forEach((b, i) => b.addEventListener("click", e => { e.stopPropagation(); if (inp && !i && !inp.value) { inp.setAttribute("aria-invalid", true); return inp.focus(); } q.close(); if (back?.isConnected) back.focus({ preventScroll: true }); acts[i]?.[1](); })); q.showModal(); (inp || $("button", row)).focus(); }
/* Two things can happen to a digital signature. Turning, marking or signing by hand is added after what was signed, which stays as it was, but the
   signature covers only the version before (1). Joining, taking out, ordering or reducing writes the file again and it is lost (2). Neither is written
   over the signed file without asking. */
const askSeal = (k, name, seal) => k < 2 ? ["La firma digital no cubre tu cambio", `La firma digital del ${seal} cubre ${name} tal como estaba. Quien lo abra verá que después se ha cambiado algo. Si guardas una copia, el original se queda como se firmó.`] : ["Al guardar se pierde la firma digital", `${name} lleva la firma digital del ${seal}. Si guardas una copia, el original sigue firmado.`], afterSeal = k => k < 2 ? "La firma digital cubre la versión de antes." : "Ya no lleva firma digital.";
function save(d, then) { if (page.save) return page.save(d, then); const done = text => { settle(d); changed(); tell(text); then?.(); }; const k = +d.broken || 0; if (!d.seal || k <= (+d.gone || 0)) return done(`Guardado, ${mb(weight(d))}. ${MOCK}`);
  ask(...askSeal(k, d.name, d.seal), [["Guardar una copia", () => { d.name += " (copia)"; d.gone = k; done(`Guardada la copia, ${mb(weight(d))}. El original sigue firmado. ${MOCK}`); }], ["Sustituir el original", () => { d.gone = k; done(`Guardado, ${mb(weight(d))}. ${afterSeal(k)} ${MOCK}`); }]]); }
let teller; function tell(text, act, more) { $(".notice")?.remove(); clearTimeout(teller); const n = el(`<div class="notice" role="status"><p>${esc(text.trim())}</p>${act ? `<button class="b">${act[0]}</button>` : ""}${more ? `<button class="b">${esc(more[0])}</button>` : ""}<button class="b" aria-label="Cerrar aviso">${icon("x")}</button></div>`); const l = $$("button", n), a = act && l[0], z = l.at(-1); if (more) l[1].addEventListener("click", () => { hush(); more[1](); }); a?.addEventListener("click", () => { hush(); act[1](); }); z.addEventListener("click", hush); $(".stage").append(n);
  const wait = () => teller = setTimeout(hush, act ? 14000 : 4500); wait(); n.addEventListener("pointerenter", () => clearTimeout(teller)); n.addEventListener("pointerleave", wait); n.addEventListener("focusin", () => clearTimeout(teller)); }
const hush = () => { clearTimeout(teller); $(".notice")?.remove(); };
/* While something is in the hand a clear sheet over the window holds the cursor. A class on the root would make the browser work out the style of
   every element of every page, just when it has to follow the hand. The wheel still moves what is below. */
function grab(on) { $(".hand")?.remove(); if (!on) return; const h = el('<div class="hand"></div>'); h.addEventListener("wheel", e => { e.preventDefault(); if (e.ctrlKey) return; const s = scr(); s.scrollTop += e.deltaY; s.scrollLeft += e.deltaX; }, { passive: false }); document.body.append(h); }
/* The page is where the focus lives, so a frame around it would say nothing. It is drawn only when Tab arrives there. */
document.addEventListener("focusin", e => { if (e.target.matches?.(".scroll,.doc")) e.target.classList.toggle("tabbed", tabbing); });
const say = t => { const l = $("#live"); l.textContent = ""; setTimeout(() => l.textContent = t, 60); };

let opener; const closePops = () => $$(".pop:popover-open").forEach(p => p.hidePopover());
function showPop(p, b) { p.classList.toggle("now", lastKey); page.fillPop?.(p.id); fillPop(p.id); p.showPopover(); const r = b.getBoundingClientRect(), up = r.top > innerHeight / 2; p.style.left = clamp(8, r.left, innerWidth - p.offsetWidth - 8) + "px"; p.style.top = (up ? r.top - p.offsetHeight - 5 : r.bottom + 5) + "px"; }
function wirePops() {
  let was = false; document.addEventListener("pointerdown", e => { const b = e.target.closest("[data-pop]"); was = b && opener === b && $("#" + b.dataset.pop).matches(":popover-open"); }, true);
  document.addEventListener("click", e => { const b = e.target.closest("[data-pop]"); if (!b) return; const p = $("#" + b.dataset.pop); if (was && !lastKey) return; opener = b; showPop(p, b); b.setAttribute("aria-expanded", "true"); if (lastKey) $("button,input", p)?.focus(); });
  $$(".pop").forEach(p => { p.addEventListener("mousedown", e => { if (!e.target.closest("input")) e.preventDefault(); }); p.addEventListener("toggle", e => { if (e.newState === "closed") $$(`[data-pop="${p.id}"]`).forEach(b => b.setAttribute("aria-expanded", "false")); });
    p.addEventListener("click", e => { if (e.target.closest("button:not([data-stay])")) p.hidePopover(); });
    p.addEventListener("keydown", e => { const l = $$("button", p), i = l.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (d && l.length && e.target.tagName !== "INPUT") { e.preventDefault(); e.stopPropagation(); l[(i + d + l.length) % l.length].focus(); } }); });
}
S.tint = "agua";
function fillPop(id) { const d = doc(); if (id === "p-tint") $("#p-tint .tints").innerHTML = Object.entries(TINTS).map(([k, [n, c]]) => `<button style="--c:${c}" data-tint="${k}" aria-label="${n}" title="${n}" aria-checked="${S.tint === k}" role="radio"></button>`).join("");
  if (id === "p-tabs") $("#p-tabs").innerHTML = S.tabs.map(t => `<button class="it" role="menuitemradio" aria-checked="${t === S.cur}" data-goto="${t}"><span>${esc(S.docs[t].name)}</span>${S.docs[t].dirty ? '<i class="dot"></i>' : ""}</button>`).join("");
  if (id === "p-seal") $("#p-seal").innerHTML = d.gone >= 2 ? `<p>Al guardar los cambios se perdió la firma digital del ${esc(d.seal)}, así que este archivo ya no la lleva.</p>` : sealAt(d) ? `<p>${sealAt(d) < 2 ? `La firma digital del ${esc(d.seal)} cubre el documento de antes de tu cambio. Lo que se firmó sigue intacto, y quien lo abra verá que después se ha cambiado algo.` : `Has unido, quitado, ordenado o reducido páginas de un documento firmado. Al guardarlo se pierde la firma digital del ${esc(d.seal)}.`} Si la necesitas tal cual, guarda una copia y conserva el original.</p><button class="it" data-do="saveAs">Guardar una copia…</button><button class="it" data-do="undo">Deshacer el último cambio</button>` : `<p>Este archivo lleva la firma digital del ${esc(d.seal)} y no ha cambiado desde que se firmó.</p><p>Rellenar el formulario la respeta. Si giras, resaltas, comentas o firmas a mano, la firma digital solo cubre la versión de antes. Al unir, quitar, ordenar o reducir páginas se pierde.</p>`; }
const MOCK = "En esta maqueta no se escribe ningún archivo.";
const DO = { undo, redo, theme: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"), palette: () => openPal(), save: () => save(doc()), quit: () => quit(), saveAs: () => tell(`Se guardaría una copia y el original se quedaría como está. ${MOCK}`), print: () => { const n = nums(); const one = (n.length || doc().pages.length) === 1; tell(`Se ${one ? "imprimiría" : "imprimirían"} ${n.length ? speak(n) : pags(doc().pages.length)}. La maqueta no usa la impresora.`); }, lock: () => tell("Pediría la contraseña dos veces y avisaría de que nadie la puede recuperar. No está dibujado en esta maqueta."), toPics: () => tell(`${doc().pages.length === 1 ? "Saldría" : "Saldrían"} ${pags(doc().pages.length)} en PNG o JPEG. No está dibujado en esta maqueta.`), openFile: () => $("#file").click(), copy: copyText, hl: () => markText("hl", S.tint), strike: () => markText("strike"), takeOut, drop, turnR: () => turn(90), turnL: () => turn(-90), unpick: () => choose([]) };
/* A mockup cannot read a PDF, so it says so and uses the annex in its place. */
const fromDisk = name => { if (!S.docs.anexo) (page.load || open)("anexo"); if (!S.tabs.includes("anexo")) S.tabs.push("anexo"); drawTabs(); return `La maqueta no puede leer ${name ? `"${name}"` : "tus PDF"}. Usa el Anexo fotográfico en su lugar.`; };
function wire() {
  document.addEventListener("click", e => { const b = e.target.closest("button,a[data-go]"); if (!b || b.disabled) return; const d = b.dataset;
    if (d.do) act(d.do, b); if (d.goto) go(d.goto); if (d.shut) shut(d.shut); if (d.tint) { S.tint = d.tint; act("hl"); changed(); } if (d.go && b.tagName === "A") page.goTo(+d.go - 1); });
  document.addEventListener("click", e => { const t = e.target.closest(".tab"); if (t && !e.target.closest(".shut")) go(t.dataset.tab); });
  $(".tabs").addEventListener("keydown", e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key], t = e.target.closest(".tab"); if (!t) return; if (d) { e.preventDefault(); e.stopPropagation(); go(S.tabs[(S.tabs.indexOf(S.cur) + d + S.tabs.length) % S.tabs.length]); $(".tab[aria-selected=true]").focus(); } if (e.key === "Delete") { e.stopPropagation(); shut(t.dataset.tab); } });
  $(".tabs").addEventListener("wheel", e => { e.preventDefault(); $(".tabs").scrollLeft += e.deltaY || e.deltaX; }, { passive: false }); new ResizeObserver(() => fitTabs(true)).observe($(".title"));
  /* A list is one stop of Tab, and the arrows go along it. In the levels of a reduction the arrows also choose. */
  document.addEventListener("keydown", e => { const b = e.target.closest?.("[data-list] button"); if (!b || e.ctrlKey || e.altKey || e.metaKey) return; const bx = b.closest("[data-list]"), l = $$("button:not(:disabled)", bx), i = l.indexOf(b), n = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: l.length - 1 }[e.key]; if (n == null) return; e.preventDefault(); e.stopPropagation(); const to = l[clamp(0, n, l.length - 1)]; b.tabIndex = -1; to.tabIndex = 0; to.focus(); if (bx.dataset.list === "pick") to.click(); });
  $("#file").addEventListener("change", e => { const f = e.target.files[0]; if (!f) return; const m = fromDisk(f.name); go("anexo"); tell(m); e.target.value = ""; });
  /* fields of the document */
  document.addEventListener("input", e => { const i = e.target, f = i.dataset?.f, leaf = i.closest?.(".leaf"); if (!f || !leaf) return; const d = doc(), v = i.type === "checkbox" ? i.checked : i.value, o = d.fields[leaf.dataset.p] || {}; if (S.typing !== leaf.dataset.p + f) { snap(); page.typed?.(leaf.dataset.p); S.typing = leaf.dataset.p + f; if (f === "base") tell(SUMS); } d.fields = { ...d.fields, [leaf.dataset.p]: { ...o, [f]: v } };
    page.filled?.(); drawTabs(); syncBar(); });
  document.addEventListener("focusout", e => { if (e.target.dataset?.f) S.typing = null; });
  document.addEventListener("selectionchange", () => { const a = document.activeElement; if (a && /INPUT|TEXTAREA/.test(a.tagName)) return; const t = picked().length > 0; if (t !== !!S.text) { S.text = t; if (t && doc().sel.length) { doc().sel = []; page.chosen?.(); } if (t) S.obj = null; changed(); } });
}
const SUMS = "Este formulario calcula el IVA y el total con un programa que aquí no se ejecuta. Escríbelos tú.";
/* Which button of a list takes the Tab: the one with the focus, the one that is on, or the first. */
const oneStop = bx => { const l = $$("button", bx), on = l.find(b => b === document.activeElement) || l.find(b => b.matches("[aria-current],[aria-checked=true]")) || l[0]; for (const b of l) b.tabIndex = b === on ? 0 : -1; };
const ctx = () => page.ctx?.() || (S.mode !== "read" ? S.mode : S.obj ? "obj" : S.text ? "text" : doc().sel.length ? "pages" : S.find ? "find" : "read");
function syncBar() { const k = ctx(), d = doc(); $$(".ctx").forEach(c => c.classList.toggle("on", c.dataset.ctx === k)); $("[data-do=undo]").disabled = !d.undo.length; $("[data-do=redo]").disabled = !d.redo.length; const c = $("#tintChip"); if (c) c.style.background = TINTS[S.tint][1]; page.bar?.(k); }
function syncFoot() { const d = doc(); $("#fl").innerHTML = page.foot?.() ?? `<button data-do="focusPage" title="Ir a una página (Ctrl G)">Página ${(page.now?.() ?? 0) + 1} de ${d.pages.length.toLocaleString("es-ES")}</button><span>${mb(weight(d))}</span>${d.seal ? `<button data-pop="p-seal" aria-expanded="false">${signedNow(d) && S.mode === "read" && d.sel.length ? `Si ${d.sel.length === 1 ? "la quitas o la mueves" : "las quitas o las mueves"}, se pierde la firma digital` : sealOf(d)}</button>` : ""}`; $("#zoom").textContent = `${Math.round((page.scale?.() || 1) * 100)} %`; }
const changed = () => { drawTabs(); syncBar(); page.changed?.(); syncFoot(); };

/* ---------- palette ---------- */
let hot = 0, list = [];
const plain = t => norm(t);
/* An order is its name, its key and the action it asks for, the same one of its button. With no page chosen, the ones for pages are for the page being
   read, said by its number, and it is left chosen so that one sees what has changed. */
const chosenActs = () => { const n = page.taken?.() ?? doc().sel.length, i = page.now(), p = doc().pages[i]; if (!n && !p) return [];
  const l = n ? n === 1 ? "la página elegida" : "las páginas elegidas" : `la página ${page.num?.(i) ?? i + 1}`, to = a => n ? a : () => { choose([p.id]); act(a); }, k = t => n ? t : "";
  return [[`Girar ${l} a la derecha`, k("R"), to("turnR")], [`Girar ${l} a la izquierda`, k("Mayús R"), to("turnL")], [`Quitar ${l}`, k("Supr"), to("drop")], [`Sacar ${l} a otro PDF`, "", to(page.do.toNew ? "toNew" : "takeOut")]]; };
/* What other programs call the same thing. After the names, so that a name always goes first. */
const ALSO = [[/^Reducir/, "comprimir optimizar aligerar"], [/^Unir/, "juntar combinar fusionar anadir"], [/^Sacar/, "separar dividir extraer partir"], [/^Girar/, "rotar voltear"], [/^Quitar/, "borrar eliminar suprimir"], [/^Poner contraseña/, "proteger cifrar bloquear clave"], [/^Guardar las páginas como/, "convertir exportar jpg jpeg png fotos"], [/^Ir a una página/, "seleccionar"]];
const called = (t, q) => q.length > 2 && ALSO.some(([r, w]) => r.test(t) && w.split(" ").some(v => v.startsWith(q)));
const orders = () => [...(page.acts?.() || []), ...chosenActs(), ["Imprimir…", "Ctrl P", "print"], ["Poner contraseña…", "", "lock"], ["Guardar las páginas como imágenes…", "", "toPics"], ["Cambiar entre claro y oscuro", "", "theme"], ["Guardar", "Ctrl S", "save"], ["Guardar una copia…", "", "saveAs"], ["Deshacer", "Ctrl Z", "undo"], ["Rehacer", "Ctrl Y", "redo"]];
function openPal() { closePops(); const p = $(".pal"); $("input", p).value = ""; hot = 0; p.showModal(); drawPal(); }
function drawPal() { const q = plain($(".pal input").value.trim()), o = orders(), a = [...o.filter(x => plain(x[0]).includes(q)), ...o.filter(x => !plain(x[0]).includes(q) && called(x[0], q))].slice(0, q ? 20 : 7), h = heads().filter(x => !x.quiet && plain(x.t).includes(q)).slice(0, q ? 40 : 12), sp = page.span?.() || [0, doc().pages.length], n = readPages(q, sp[1])?.map(v => v + sp[0]), say = l => speak(l.map(v => v - sp[0])), g = n?.length ? [n.length === 1 ? [`Ir a ${say(n)}`, "", () => page.goTo(n[0] - 1)] : [`Elegir ${say(n)}`, "", () => { choose(n.map(i => doc().pages[i - 1].id)); page.goTo(n[0] - 1); }]] : [];
  const l = [...g, ...a]; list = [...l.map(x => x[2]), ...h.map(x => () => page.goTo(x.at))]; hot = clamp(0, hot, Math.max(0, list.length - 1)); let i = 0; const row = s => `<button role="option" tabindex="-1" data-n="${i}" aria-selected="${i++ === hot}">${s}</button>`;
  $("#res").innerHTML = (l.length ? "<div>Acciones</div>" + l.map(x => row(`<span>${esc(x[0])}</span>` + (x[1] ? `<kbd>${x[1]}</kbd>` : ""))).join("") : "") + (h.length ? "<div>En este documento</div>" + h.map(x => row(`<span>${esc(x.t)}</span><em>${page.num?.(x.p) ?? x.p + 1}</em>`)).join("") : "") || "<div>Nada con ese nombre. Con Ctrl F se busca en el texto.</div>"; }
const heat = () => $$("#res button").forEach((b, i) => { b.setAttribute("aria-selected", i === hot); if (i === hot) b.scrollIntoView({ block: "nearest" }); });
const runPal = i => { const f = list[i]; $(".pal").close(); typeof f === "string" ? act(f) : f?.(); };
document.addEventListener("input", e => { if (e.target.matches?.(".pal input")) { hot = 0; drawPal(); } });
document.addEventListener("mousemove", e => { const b = e.target.closest?.("#res button"); if (b && +b.dataset.n !== hot) { hot = +b.dataset.n; heat(); } });
document.addEventListener("click", e => { const b = e.target.closest("#res button"); if (b) runPal(+b.dataset.n); else if (e.target.matches("dialog.pal")) e.target.close(); });

/* ---------- a signature on the page: moved, sized, removed ---------- */
const objNow = () => S.obj && doc().objs.find(o => o.id === S.obj);
const pickOb = id => { if (S.obj === id) return; S.obj = id; if (id) { doc().sel = []; getSelection().removeAllRanges(); page.chosen?.(); } $$(".ob").forEach(n => n.classList.toggle("on", n.dataset.o === id)); changed(); };
const layOb = o => $$(`.ob[data-o="${o.id}"]`).forEach(n => { n.style.left = o.x + "px"; n.style.top = o.y + "px"; n.style.width = o.w + "px"; n.style.height = o.h + "px"; });
const inside = o => { const p = doc().pages.find(q => q.id === o.pg), t = tpl(p); o.x = clamp(0, o.x, t.w - o.w); o.y = clamp(0, o.y, t.h - o.h); };
const cutOb = () => { const o = objNow(); if (!o) return; snap(); doc().objs = doc().objs.filter(q => q !== o); S.obj = null; page.obs(); changed(); };
const sizeOb = f => { const o = objNow(); if (!o) return; snap(); const w = clamp(24, o.w * f, 500), h = o.h * w / o.w; o.x += (o.w - w) / 2; o.y += o.h - h; o.w = w; o.h = h; inside(o); layOb(o); changed(); };
document.addEventListener("focusin", e => { if (lastKey && e.target.matches?.(".ob")) pickOb(e.target.dataset.o); });
document.addEventListener("pointerdown", e => { const n = e.target.closest?.(".ob"); if (!n || e.button || (S.mode !== "read" && !page.holds?.())) return; e.preventDefault(); const h = e.target.dataset.h, id = n.dataset.o; pickOb(id); n.focus({ preventScroll: true }); n.setPointerCapture(e.pointerId);
  const o = objNow(), a = { ...o }, leaf = n.closest(".leaf"), k = leaf.k, rot = doc().pages.find(p => p.id === o.pg).rot * Math.PI / 180; let moved = false;
  const mv = ev => { if (ev.pointerId !== e.pointerId) return; const X = ev.clientX - e.clientX, Y = ev.clientY - e.clientY; if (!moved && Math.hypot(X, Y) < 3) return; if (!moved) { moved = true; snap(); } const dx = (X * Math.cos(rot) + Y * Math.sin(rot)) / k, dy = (-X * Math.sin(rot) + Y * Math.cos(rot)) / k;
    if (!h) { o.x = a.x + dx; o.y = a.y + dy; inside(o); } else { const sx = h.includes("e") ? 1 : -1, sy = h.includes("s") ? 1 : -1, f = clamp(24 / a.w, Math.max(1 + sx * dx / a.w, 1 + sy * dy / a.h), 520 / a.w); o.w = a.w * f; o.h = a.h * f; o.x = sx > 0 ? a.x : a.x + a.w - o.w; o.y = sy > 0 ? a.y : a.y + a.h - o.h; } layOb(o); };
  const key = ev => { if (ev.key === "Escape" && moved) { ev.stopPropagation(); Object.assign(o, a); unsnap(doc()); moved = false; layOb(o); end(); changed(); } };
  const end = () => { n.removeEventListener("pointermove", mv); n.removeEventListener("lostpointercapture", end); removeEventListener("keydown", key, true); if (moved) changed(); }; n.addEventListener("pointermove", mv); n.addEventListener("lostpointercapture", end); addEventListener("keydown", key, true); });

/* ---------- keyboard ---------- */
addEventListener("keydown", e => { const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey, pal = $(".pal"), typing = /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== "checkbox";
  if (m && k === "k") { e.preventDefault(); if (S.mode !== "read" || $(".ask").open) return; pal.open ? pal.close() : openPal(); return; }
  if ($(".ask")?.open) return; if (pal?.open) { if (k === "arrowdown" || k === "arrowup") { e.preventDefault(); hot = (hot + (k === "arrowdown" ? 1 : -1) + list.length) % (list.length || 1); heat(); } if (k === "enter" && !e.isComposing) { e.preventDefault(); runPal(hot); } return; }
  if ($(".pop:popover-open")) return;
  /* Saving takes the comment that is being written. */
  if (m && k === "s" && e.target.matches?.(".notes textarea")) { e.preventDefault(); act("noteOk"); return act("save"); } if (m && k === "s" && page.half?.() === "sign") { e.preventDefault(); return tell(UNSIGNED); }
  if (page.key?.(e, k, typing, m)) return;
  if (m && k === "z" && !typing) { e.preventDefault(); return act(e.shiftKey ? "redo" : "undo"); } if (m && k === "y" && !typing) { e.preventDefault(); return act("redo"); }
  if (m && k === "s") { e.preventDefault(); return act("save"); } if (m && k === "p") { e.preventDefault(); return act("print"); } if (m && k === "o") { e.preventDefault(); return act("openFile"); }
  if (typing) { if (k === "escape") e.target.blur(); return; }
  if (m && k === "c" && S.text) return;
  const o = objNow(); if (o) { const v = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]; if (v) { e.preventDefault(); const s = e.shiftKey ? 10 : 1; if (!e.repeat) snap(); o.x += v[0] * s; o.y += v[1] * s; inside(o); layOb(o); return changed(); } if (k === "delete" || k === "backspace") { e.preventDefault(); return act("obCut"); } if (k === "+" || k === "-") { e.preventDefault(); return sizeOb(k === "+" ? 1.08 : 1 / 1.08); } if (k === "escape") return pickOb(null); }
  if (doc().sel.length && !m) { if (k === "delete" || k === "backspace") { e.preventDefault(); return act("drop"); } if (k === "r") return act(e.shiftKey ? "turnL" : "turnR"); if (k === "escape") return act("unpick"); }
  if (k === "escape" && S.text) { getSelection().removeAllRanges(); } });
