/* Shared by the three proposals: slides, selection, contextual bar, palette, undo, presenting. */
const ICON = {
plus:{s:"M9 4H11V9H16V11H11V16H9V11H4V9H9Z"},minus:{s:"M5 9H15V11H5Z"},
min:{h:"M5.5 10.5H14.5"},max:{h:"M5.5 5.5H14.5V14.5H5.5Z"},x:{h:"M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"},
undo:{h:"M6.5 7.5H12.5A4 4 0 0 1 12.5 15.5H7.5",s:"M2 7.5 7.5 3.5V11.5Z"},redo:{h:"M13.5 7.5H7.5A4 4 0 0 0 7.5 15.5H12.5",s:"M18 7.5 12.5 3.5V11.5Z"},
left:{h:"M2.5 2.5V17.5",s:"M4 4H16V6H4ZM4 9H11V11H4ZM4 14H14V16H4Z"},right:{h:"M17.5 2.5V17.5",s:"M4 4H16V6H4ZM9 9H16V11H9ZM6 14H16V16H6Z"},
center:{h:"M10.5 2V3M10.5 7V8M10.5 12V13M10.5 17V18",s:"M3 4H18V6H3ZM7 9H14V11H7ZM5 14H16V16H5Z"},
image:{h:"M2.5 3.5H17.5V16.5H2.5Z",s:"M4 15 8.5 8 11.5 12 13 10 16 15ZM12 5.5H15V8.5H12Z"},
table:{h:"M2.5 7.5V16.5H17.5V7.5M2.5 12.5H17.5M7.5 7.5V16.5M12.5 7.5V16.5",s:"M2 3H18V7H2Z"},
shape:{h:"M2.5 2.5H12.5V12.5H2.5Z",s:"M13 8A5 5 0 1 1 13 18 5 5 0 0 1 13 8Z"},
search:{h:"M5.5 8.5A3 3 0 0 1 8.5 5.5",k:"M8.5 3A5.5 5.5 0 1 1 8.5 14 5.5 5.5 0 0 1 8.5 3Z",s:"M12.2 13.6 13.6 12.2 18.4 17 17 18.4Z"},
rowBelow:{h:"M2.5 2.5H17.5V10.5H2.5ZM2.5 6.5H17.5M10.5 2.5V10.5",s:"M2 13H18V18H2Z"},
delCells:{h:"M2.5 2.5H17.5V9M2.5 2.5V17.5H9M2.5 7.5H17.5M7.5 2.5V17.5",k:"M11 11 18 18M18 11 11 18"},
header:{h:"M2.5 8.5V17.5H17.5V8.5M2.5 13.5H17.5M10.5 8.5V17.5",s:"M2 2H18V8H2Z"},
alt:{h:"M2.5 3.5H17.5V16.5H2.5Z",s:"M5 7H15V9H5ZM5 11H12V13H5Z"},
comment:{h:"M2.5 3.5H17.5V13.5H9.5L5.5 17.5V13.5H2.5Z",s:"M5 6H15V8H5ZM5 10H11V11.5H5Z"},
/* new for Slidelight */
text:{h:"M2.5 2.5V17.5M17.5 2.5V17.5",s:"M5 4H15V7H11V16H9V7H5Z"},
present:{h:"M2.5 3.5H17.5V14.5H2.5ZM10.5 14.5V18.5",s:"M8 5.5 13.500 9 8 12.500Z"},
slide:{h:"M2.5 4.5H17.5V15.5H2.5Z",s:"M9 7H11V9H13V11H11V13H9V11H7V9H9Z"},
delSlide:{h:"M2.5 4.5H17.5V15.5H2.5Z",k:"M7 7 13 13M13 7 7 13"},
dup:{h:"M6.5 6V2.5H17.5V12.5H14",s:"M2 7H13V17H2Z"},
front:{h:"M13.5 8.500H17.5V17.5H8.500V13.5",s:"M2 2H12V12H2Z"},back:{h:"M2.5 2.5H11.5V11.5H2.5Z",s:"M13 8H18V18H8V13H13Z"},
corner:{h:"M2.5 17.5V2.5H17.5",k:"M7 18V13A6 6 0 0 1 13 7H18"},
bars:{h:"M2.5 2.5V17.5H17.5",s:"M5 10H8V16H5ZM10 5H13V16H10ZM15 12H18V16H15Z"},line:{h:"M2.5 2.5V17.5H17.5",k:"M5 13.500 9 8.500 12 11.500 17.500 4"},
clock:{h:"M10 2.5A7.5 7.5 0 1 1 10 17.5 7.5 7.5 0 0 1 10 2.5Z",k:"M10 5.500V11H14"},
script:{h:"M2.5 8.5H10.5M2.5 12.5H10.5M2.5 16.5H8.5",s:"M2 3H11V5H2ZM13 8H19V13H13Z"},
wall:{h:"M2.5 3.5H8.5V8.5H2.5ZM11.5 3.5H17.5V8.5H11.5ZM2.5 11.5H8.5V16.5H2.5Z",s:"M11 11H18V17H11Z"},
comp:{h:"M2.5 3.5H17.5V16.5H2.5Z",s:"M4 5H9V15H4ZM11 5H16V9H11Z"},
every:{h:"M2.5 2.5H8.5V7.5H2.5ZM11.5 2.5H17.5V7.5H11.5ZM2.5 11.5H8.5V16.5H2.5ZM11.5 11.5H17.5V16.5H11.5Z",s:"M2 2H9V5H2ZM11 2H18V5H11ZM2 11H9V14H2ZM11 11H18V14H11Z"},
fit:{h:"M2.5 4.5H17.5V15.5H2.5Z",s:"M7 6H13V14H7Z"},
next:{s:"M7 4 14 10 7 16Z"},prev:{s:"M13 4 6 10 13 16Z"},check:{k:"M4 10.500 8 14.500 16 5.500"},
eye:{h:"M2.5 2.5H17.5V11.5H2.5Z",s:"M3 14H6V18H3ZM8.500 14H11.500V18H8.500ZM14 14H17V18H14Z"},
};
const icon = n => { const d = ICON[n]; return `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${d.h ? `<path class="h" d="${d.h}"/>` : ""}${d.s ? `<path class="s" d="${d.s}"/>` : ""}${d.k ? `<path class="k" d="${d.k}"/>` : ""}</svg>`; };
const CARET = '<svg class="c" viewBox="0 0 7 4"><path d="M0 0H7L3.5 4Z"/></svg>';
const MARK = '<svg viewBox="0 0 64 64" aria-hidden="true"><path fill="#f4511e" fill-rule="evenodd" d="M4 24H44V56H4ZM16 36V44H32V36ZM16 8H60V44H48V20H16Z"/></svg>';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const el = html => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/* ---------- state ---------- */
const S = { deck: DECK, cur: DECK[0].id, sel: null, all: false };
let page = {}, lastKey = false, uid = 1;
addEventListener("keydown", () => lastKey = true, true); addEventListener("pointerdown", () => lastKey = false, true);
const by = id => S.deck.find(s => s.id === id), at = () => S.deck.findIndex(s => s.id === S.cur), now = () => by(S.cur);
const obj = () => S.sel && by(S.sel.s)?.objs.find(o => o.id === S.sel.o);
const undoStack = [], redoStack = [];
const freeze = () => JSON.stringify({ deck: S.deck, cur: S.cur, extra: page.save?.() });
const snap = () => { undoStack.push(freeze()); if (undoStack.length > 80) undoStack.shift(); redoStack.length = 0; };
const travel = (from, to) => { if (!from.length) return; to.push(freeze()); const d = JSON.parse(from.pop()); S.deck = d.deck; S.cur = d.cur; page.load?.(d.extra); select(null); page.all(); changed(); };
const undo = () => travel(undoStack, redoStack), redo = () => travel(redoStack, undoStack);

/* ---------- text shared by script and slide ---------- */
const textOf = (s, o) => o.bind === "title" ? s.title : o.bind ? s.lines[+o.bind.slice(1)] ?? "" : o.text ?? "";
const setText = (s, o, v) => { if (o.bind === "title") s.title = v; else if (o.bind) s.lines[+o.bind.slice(1)] = v; else o.text = v; };
/* Lines added in the script to a hand made slide get a text of their own; removed ones take theirs away. */
function reconcile(s) {
  if (s.layout) { s.objs = compose(s); return; }
  s.objs = s.objs.filter(o => !/^l\d/.test(o.bind || "") || +o.bind.slice(1) < s.lines.length);
  s.lines.forEach((l, i) => { if (s.objs.some(o => o.bind === "l" + i)) return;
    const prev = s.objs.filter(o => /^l\d/.test(o.bind || "")).pop(), base = prev || T("a", "", 64, 500, 600, 50, 28, C.ink);
    s.objs.push({ ...base, id: "x" + uid++, bind: "l" + i, y: base.y + Math.max(base.h, textH(s.lines[+(base.bind || "l0").slice(1)] || "", base)) + 12 }); });
  settle(s);
}

/* ---------- drawing ---------- */
const chart = o => { const W = o.w, Hh = o.h, n = o.data.length, st = W / n, max = Math.max(...o.data.map(d => d[1]), 1), base = Hh - 44, k = (base - 40) / max, y = v => base - v * k;
  const lab = o.data.map((d, i) => `<text x="${i * st + st / 2}" y="${Hh - 8}" text-anchor="middle" fill="${C.grey}" font-size="22">${esc(d[0])}</text>`).join("");
  const val = o.data.map((d, i) => d[1] ? `<text x="${i * st + st / 2}" y="${y(d[1]) - 12}" text-anchor="middle" fill="${o.fill}" font-size="28" font-weight="700">${d[1]}</text>` : "").join("");
  const zero = o.data.findIndex((d, i) => !d[1] && o.data.slice(i).every(e => !e[1]));
  const gap = zero > 0 && n - zero > 2 ? `<text x="${zero * st + 10}" y="${base - 22}" fill="${C.cherry}" font-size="30" font-weight="600">Persianas bajadas</text><path fill="${C.cherry}" d="M${zero * st + 10} ${base - 6}H${W}V${base}H${zero * st + 10}Z"/>` : "";
  const mark = o.kind === "line" ? `<path fill="none" stroke="${o.fill}" stroke-width="7" d="M${o.data.map((d, i) => `${i * st + st / 2} ${y(d[1])}`).join("L")}"/>` : o.data.map((d, i) => d[1] ? `<path fill="${o.fill}" d="M${i * st + 5} ${y(d[1])}h${st - 10}V${base}h${10 - st}Z"/>` : "").join("");
  return `<svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img" aria-label="Gráfico"><path fill="${C.green}" fill-opacity=".25" d="M0 ${base}H${W}V${base + 2}H0Z"/>${mark}${val}${gap}${lab}</svg>`; };
const words = (o, t) => { const m = o.num && NUM.exec(t); return m ? `<b class="num" style="font-size:${o.num}px;${o.numColor ? `color:${o.numColor}` : ""}">${esc(m[1])} </b>${esc(m[2])}` : esc(t); };
function draw(s, o) {
  const box = `left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;`;
  if (o.type === "text") { const t = textOf(s, o); return `<div class="o t${o.bind === "title" ? " ttl" : ""}${t.trim() ? "" : " empty"}" data-o="${o.id}" style="${box}font-size:${o.size}px;line-height:${o.lh};color:${o.color};font-weight:${o.weight};${o.cond ? "font-stretch:75%;letter-spacing:-.008em;" : ""}${o.italic ? "font-style:oblique 10deg;" : ""}${o.under ? "text-decoration:underline;text-underline-offset:.14em;text-decoration-thickness:.06em;" : ""}text-align:${o.align || "left"};${o.va === "end" ? "justify-content:flex-end" : ""}"><div class="tx">${words(o, t)}</div></div>`; }
  if (o.type === "image") return `<div class="o i" data-o="${o.id}" role="img" aria-label="${esc(o.alt || "")}" style="${box}${o.round ? "border-radius:28px;overflow:hidden" : "overflow:hidden"}">${o.contain ? PICS[o.pic].svg.replace("slice", "meet") : PICS[o.pic].svg}</div>`;
  if (o.type === "shape") return `<div class="o sh" data-o="${o.id}" style="${box}background:${o.fill};color:${o.color || C.white};border-radius:${o.kind === "ellipse" ? "50%" : o.round ? "24px" : 0}">${o.text != null ? `<div class="tx">${esc(o.text)}</div>` : ""}</div>`;
  if (o.type === "chart") return `<div class="o g" data-o="${o.id}" style="${box}">${chart(o)}</div>`;
  return `<div class="o tb${o.head ? " head" : ""}" data-o="${o.id}" style="${box}color:${o.color}"><table style="font-size:${o.size || 32}px">${o.rows.map((r, i) => `<tr>${r.map((c, j) => `<td data-r="${i}" data-k="${j}">${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
}
const inner = s => s.objs.filter(o => !o.hide).map(o => draw(s, o)).join("");
const sv = (s, cls = "") => `<div class="sv ${cls}" data-sv="${s.id}"><div class="slide" style="background:${s.bg}">${inner(s)}</div></div>`;
const sizes = new ResizeObserver(es => { for (const e of es) fitView(e.target); page.place?.(); });
const fitView = v => { v.firstElementChild.style.transform = `scale(${v.offsetWidth / 1280})`; };
const mount = root => { for (const v of [...(root.matches?.(".sv") ? [root] : []), ...$$(".sv", root)]) { fitView(v); sizes.observe(v); } return root; };
/* Redraws every copy of a slide, except the text being written. */
function paint(id) { const s = by(id); if (!s) return; const back = document.activeElement?.matches?.(".sv.live .o") && document.activeElement.dataset.o;
  for (const v of $$(`.sv[data-sv="${id}"]`)) { const sl = v.firstElementChild, act = sl.contains(document.activeElement) && document.activeElement.isContentEditable && document.activeElement;
    sl.style.background = s.bg;
    if (!act) { sl.innerHTML = inner(s); continue; }
    const keep = act.closest(".o"); for (const n of [...sl.children]) if (n !== keep) n.remove();
    let after = false; for (const o of s.objs) { if (o.id === keep.dataset.o) { after = true; const f = el(draw(s, o)); keep.style.cssText = f.style.cssText; keep.className = f.className; continue; } const n = el(draw(s, o)); after ? sl.append(n) : keep.before(n); } }
  place(); if (back) liveView(id)?.querySelector(`[data-o="${back}"]`)?.focus({ preventScroll: true }); }
const changed = () => { syncBar(); page.changed?.(); syncFoot(); };

/* ---------- selection ---------- */
let ov, frame;
const liveView = id => $(`.sv.live[data-sv="${id}"]`);
const node = () => S.sel && liveView(S.sel.s)?.querySelector(`[data-o="${S.sel.o}"]`);
const KIND = { text: "Texto", image: "Imagen", shape: "Forma", chart: "Gráfico", table: "Tabla" };
function reach() { for (const n of $$(".sv.live .o")) { if (n.tabIndex === 0) continue; const s = by(n.closest(".sv").dataset.sv), o = s?.objs.find(q => q.id === n.dataset.o); if (!o) continue; n.tabIndex = 0; n.setAttribute("role", "group"); n.setAttribute("aria-label", `${o.bind === "title" ? "Título" : KIND[o.type]}, ${o.type === "text" ? textOf(s, o) : o.alt || o.text || ""}`); } }
function place() { if (!frame) return; reach(); const n = node(); frame.classList.toggle("on", !!n); if (!n) return;
  const r = n.getBoundingClientRect(), p = ov.getBoundingClientRect(); frame.style.cssText = `left:${r.left - p.left}px;top:${r.top - p.top}px;width:${r.width}px;height:${r.height}px`; }
function select(s, o) { const was = S.sel; if (document.activeElement?.isContentEditable && document.activeElement.closest(".slide")) document.activeElement.blur();
  S.sel = s ? { s, o } : null; place(); syncBar(); if (was || S.sel) page.selected?.(); }
function edit(target, x, y) { target.contentEditable = "plaintext-only"; target.spellcheck = false; snap(); target.focus({ preventScroll: true });
  const r = x != null && document.caretRangeFromPoint?.(x, y), g = getSelection(); if (r && target.contains(r.startContainer)) { g.removeAllRanges(); g.addRange(r); } else { g.selectAllChildren(target); g.collapseToEnd(); } }
document.addEventListener("input", e => { const t = e.target; if (!t.closest?.(".slide")) return; const o = obj(), s = by(S.sel.s);
  if (t.tagName === "TD") o.rows[+t.dataset.r][+t.dataset.k] = t.textContent; else setText(s, o, t.textContent.replace(/\n$/, ""));
  t.closest(".o").classList.toggle("empty", !t.textContent.trim()); page.typed?.(s, o);
  for (const v of $$(`.sv[data-sv="${s.id}"]`)) if (!v.contains(t)) v.firstElementChild.innerHTML = inner(s); syncFoot(); });
document.addEventListener("focusout", e => { if (e.target.isContentEditable && e.target.closest(".slide")) { e.target.removeAttribute("contenteditable"); const id = e.target.closest(".sv").dataset.sv; const s = by(id); reconcile(s); page.typed?.(s, null, true); queueMicrotask(() => paint(id)); } });
document.addEventListener("focusin", e => { if (lastKey && e.target.matches?.(".sv.live .o")) select(e.target.closest(".sv").dataset.sv, e.target.dataset.o); });
/* A slide composed from the text stops following it when someone arranges it by hand. */
const own = s => { if (s.layout) { delete s.layout; page.owned?.(s); } };

document.addEventListener("pointerdown", e => {
  if (e.button || !ov || $(".present")) return;
  const h = e.target.closest(".frame i, .frame b");
  if (h) { e.preventDefault(); return drag(e, h.dataset.h || "move"); }
  const n = e.target.closest(".sv.live .o"); if (!n) { if (e.target.closest(".stage") && !e.target.closest("button,[data-keep],[contenteditable]")) { if (page.blank?.(e) !== false) select(null); } return; }
  if (e.target.isContentEditable) return;
  e.preventDefault(); const id = n.closest(".sv").dataset.sv;
  if (S.cur !== id) { S.cur = id; page.moved?.({}); }
  select(id, n.dataset.o); drag(e, "move", () => { const t = e.target.closest("td") || node()?.querySelector(".tx"); const fresh = t?.isConnected ? t : node()?.querySelector(".tx"); if (fresh) edit(fresh, e.clientX, e.clientY); });
});
function drag(e, mode, click) {
  const s = by(S.sel.s), o = obj(), v = liveView(s.id), k = v.getBoundingClientRect().width / 1280, a = { ...o }, pid = e.pointerId; let moved = false;
  const xs = [0, 64, 640, 1216, 1280], ys = [0, 64, 360, 656, 720]; for (const q of s.objs) if (q !== o) { xs.push(q.x, q.x + q.w); ys.push(q.y, q.y + q.h); }
  const snapTo = (vals, list) => { let best = null; for (const val of vals) for (const l of list) { const d = l - val; if (Math.abs(d) < 6 / k && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, l }; } return best; };
  const guides = (gx, gy) => { $$(".guide,.read", ov).forEach(g => g.remove()); const r = v.getBoundingClientRect(), p = ov.getBoundingClientRect();
    if (gx) ov.append(Object.assign(document.createElement("div"), { className: "guide", style: `left:${r.left - p.left + gx.l * k}px;top:${r.top - p.top}px;width:1px;height:${r.height}px` }));
    if (gy) ov.append(Object.assign(document.createElement("div"), { className: "guide", style: `top:${r.top - p.top + gy.l * k}px;left:${r.left - p.left}px;height:1px;width:${r.width}px` }));
    const t = mode === "move" ? `${Math.round(o.x)}, ${Math.round(o.y)}` : `${Math.round(o.w)} × ${Math.round(o.h)}`; const f = node().getBoundingClientRect();
    ov.append(Object.assign(document.createElement("div"), { className: "read", textContent: t, style: `left:${f.left - p.left}px;top:${Math.min(f.bottom - p.top + 8, p.height - 26)}px` })); };
  const mv = ev => { if (ev.pointerId !== pid) return; const dx = (ev.clientX - e.clientX) / k, dy = (ev.clientY - e.clientY) / k; if (!moved && Math.hypot(dx, dy) * k < 4) return;
    if (!moved) { moved = true; snap(); own(s); document.documentElement.classList.add("moving"); }
    let gx, gy;
    if (mode === "move") { o.x = a.x + dx; o.y = a.y + dy; if (!ev.altKey) { gx = snapTo([o.x, o.x + o.w / 2, o.x + o.w], xs); gy = snapTo([o.y, o.y + o.h / 2, o.y + o.h], ys); } if (gx) o.x += gx.d; if (gy) o.y += gy.d; }
    else { let l = a.x, t = a.y, r = a.x + a.w, b = a.y + a.h; if (mode.includes("w")) { l = Math.min(r - 20, l + dx); gx = snapTo([l], xs); if (gx) l = gx.l; } if (mode.includes("e")) { r = Math.max(l + 20, r + dx); gx = snapTo([r], xs); if (gx) r = gx.l; } if (mode.includes("n")) { t = Math.min(b - 8, t + dy); gy = snapTo([t], ys); if (gy) t = gy.l; } if (mode.includes("s")) { b = Math.max(t + 8, b + dy); gy = snapTo([b], ys); if (gy) b = gy.l; }
      Object.assign(o, { x: l, y: t, w: r - l, h: b - t }); }
    const n = node(); n.style.left = o.x + "px"; n.style.top = o.y + "px"; n.style.width = o.w + "px"; n.style.height = o.h + "px"; place(); guides(gx, gy); };
  const stop = cancel => { document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up); removeEventListener("keydown", key, true); document.documentElement.classList.remove("moving"); $$(".guide,.read", ov).forEach(g => g.remove());
    if (cancel) { Object.assign(o, a); undoStack.pop(); } if (moved) { paint(s.id); changed(); } };
  const up = ev => { if (ev.pointerId !== pid) return; stop(false); if (!moved && ev.type === "pointerup") click?.(); };
  const key = ev => { if (ev.key === "Escape" && moved) { ev.stopPropagation(); ev.preventDefault(); stop(true); } };
  document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up); addEventListener("keydown", key, true);
}

/* ---------- edits ---------- */
/* With "En todas" on, a change of style reaches every object with the same job in the deck. */
const role = o => o.bind === "title" ? "title" : o.type === "text" ? "text" : o.type;
function style(fn) { const o = obj(); if (!o) return; snap(); const list = S.all ? S.deck.flatMap(s => s.objs.filter(q => role(q) === role(o)).map(q => [s, q])) : [[by(S.sel.s), o]];
  for (const [s, q] of list) { own(s); fn(q, s); } for (const id of new Set(list.map(l => l[0].id))) paint(id); changed(); }
/* A color that would vanish into its background is left as it was. */
const lum = c => { const [r, g, b] = c.match(/[\da-f]{2}/gi).map(x => (parseInt(x, 16) / 255) ** 2.2); return .2126 * r + .7152 * g + .0722 * b; }, clash = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) < 2.5; };
const slideEdit = fn => { snap(); fn(now()); paint(S.cur); changed(); };
function add(o) { snap(); const s = now(); own(s); o.id = "n" + uid++; s.objs.push(o); paint(s.id); select(s.id, o.id); changed(); if (o.type === "text" && !lastKey) edit(node().querySelector(".tx")); }
const INSERT = {
  text: ["Texto", "text", () => ({ type: "text", text: "", x: 340, y: 330, w: 600, h: 60, size: 40, color: C.ink, weight: 500, lh: 1.25 })],
  image: ["Imagen", "image", () => P("", "plaza", 400, 225, 480, 270)],
  shape: ["Forma", "shape", () => R("", C.cherry, 540, 260, 200, 200)],
  chart: ["Gráfico", "bars", () => ({ type: "chart", kind: "bars", x: 340, y: 200, w: 600, h: 340, fill: C.green, data: [["Ene", 12], ["Feb", 18], ["Mar", 26], ["Abr", 31]] })],
  table: ["Tabla", "table", () => ({ type: "table", x: 240, y: 220, w: 800, h: 240, color: C.ink, head: false, rows: [["Concepto", "Importe"], ["Primera partida", "0 €"], ["Segunda partida", "0 €"]] })],
};
function removeObj() { const o = obj(), s = by(S.sel?.s); if (!o) return; snap(); own(s); s.objs = s.objs.filter(q => q !== o);
  if (/^l\d/.test(o.bind || "")) { const i = +o.bind.slice(1); s.lines.splice(i, 1); s.objs.forEach(q => { if (/^l\d/.test(q.bind || "") && +q.bind.slice(1) > i) q.bind = "l" + (+q.bind.slice(1) - 1); }); }
  select(null); paint(s.id); page.typed?.(s); changed(); }
const dupObj = () => { const o = obj(); if (!o) return; const c = structuredClone(o); if (c.bind) { c.text = textOf(now(), o); delete c.bind; } c.x += 24; c.y += 24; add(c); };
const order = f => { const s = now(), o = obj(); snap(); own(s); s.objs = s.objs.filter(q => q !== o); f ? s.objs.push(o) : s.objs.unshift(o); paint(s.id); changed(); };
function newSlide(layout = "auto", data = {}) { snap(); const c = now(), i = at(), s = { id: "u" + uid++ + Date.now().toString(36), sec: c?.sec || "Sin sección", min: 1, bg: C.white, title: "", lines: [], note: "", layout, objs: [], ...data }; s.objs = compose(s); S.deck.splice(i + 1, 0, s); page.all(); go(s.id); changed(); return s; }
function dupSlide() { snap(); const c = structuredClone(now()); c.id = "u" + uid++ + Date.now().toString(36); delete c.comment; S.deck.splice(at() + 1, 0, c); page.all(); go(c.id); changed(); }
function delSlide() { if (S.deck.length < 2) return; snap(); const i = at(); S.deck.splice(i, 1); const n = S.deck[Math.min(i, S.deck.length - 1)]; select(null); S.cur = n.id; page.all(); changed(); }
/* Moving to a slide is done hundreds of times a day, so it is never animated. */
function go(id) { if (!by(id)) return; if (S.sel) select(null); S.cur = id; page.moved?.({ go: true }); syncBar(); syncFoot(); presenter?.(); }
const step = d => { const l = page.order?.() || S.deck, i = l.findIndex(s => s.id === S.cur), n = l[Math.max(0, Math.min(l.length - 1, i + d))]; if (n && n.id !== S.cur) go(n.id); };
const setLayout = (s, k) => { snap(); s.layout = k; if (s.objs.some(o => o.type === "image" && PICS[o.pic])) s.pic ??= s.objs.find(o => o.type === "image").pic; s.objs = compose(s); select(null); paint(s.id); changed(); };
const total = () => (page.order?.() || S.deck).reduce((a, s) => a + s.min, 0);

/* ---------- shell ---------- */
const B = (i, label, attrs = "", text = "", caret = false) => `<button class="b" ${attrs} aria-label="${label}" title="${label}">${i ? icon(i) : ""}${text ? `<span class="lbl">${text}</span>` : ""}${caret ? CARET : ""}</button>`;
const G = '<i class="gap"></i>';
const ORDER = B("front", "Traer delante", 'data-do="front"') + B("back", "Llevar detrás", 'data-do="back"') + B("dup", "Duplicar", 'data-do="dupObj"') + B("delSlide", "Eliminar", 'data-do="removeObj"');
function boot(p) {
  page = p; document.title = `Slidelight, propuesta ${p.name}`;
  document.body.innerHTML = `<header class="title"><button class="mark" aria-label="Menú de Slidelight" data-pop="p-file">${MARK}</button>
  <div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="true"><span>Propuesta mercado de Abastos</span><i class="dot" title="Cambios sin guardar"></i></button><button class="tab" role="tab" aria-selected="false"><span>Portfolio del estudio</span></button><button class="newtab" aria-label="Presentación nueva">${icon("plus")}</button></div>
  <div class="win"><button aria-label="Minimizar">${icon("min")}</button><button aria-label="Maximizar">${icon("max")}</button><button class="x" aria-label="Cerrar">${icon("x")}</button></div></header>
  <div class="bar" role="toolbar" aria-label="Herramientas">${p.lead || ""}${B("undo", "Deshacer", 'data-do="undo"')}${B("redo", "Rehacer", 'data-do="redo"')}<i class="gap o1"></i>
  ${B("slide", "Diapositiva nueva", 'data-do="newSlide"')}${B("plus", "Insertar en la diapositiva", 'data-pop="p-insert"', "Insertar", true)}${G}
  <div class="ctx" data-ctx="slide"><span class="where">Diapositiva</span><button class="b" data-pop="p-bg" aria-label="Color de fondo" title="Color de fondo"><i class="chip" id="bgChip"></i><span class="lbl">Fondo</span>${CARET}</button>${p.noComp ? "" : B("comp", "Composición", 'data-pop="p-comp"', "Composición", true)}${G}${B("dup", "Duplicar diapositiva", 'data-do="dupSlide"')}${B("delSlide", "Eliminar diapositiva", 'data-do="delSlide"')}${p.slideTools || ""}</div>
  <div class="ctx" data-ctx="text"><span class="where" id="whereText">Texto</span><div class="size">${B("minus", "Reducir tamaño", 'data-size="-2"')}<input id="size" aria-label="Tamaño de letra" inputmode="decimal">${B("plus", "Aumentar tamaño", 'data-size="2"')}</div>
    <button class="b" data-tog="bold" aria-label="Negrita" title="Negrita"><span class="glyph">N</span></button><button class="b" data-tog="italic" aria-label="Cursiva" title="Cursiva"><span class="glyph k">K</span></button><button class="b" data-tog="under" aria-label="Subrayado" title="Subrayado"><span class="glyph s">S</span></button>
    <button class="b" data-pop="p-color" aria-label="Color de texto" title="Color de texto"><span class="swatch">A<i id="colChip"></i></span></button>${G}
    ${["left", "center", "right"].map((a, i) => B(a, ["Izquierda", "Centro", "Derecha"][i], `data-al="${a}"`)).join("")}<i class="gap o1"></i>${ORDER}</div>
  <div class="ctx" data-ctx="image"><span class="where">Imagen</span>${B("image", "Cambiar imagen", 'data-pop="p-pic"', "Cambiar", true)}${B("fit", "Ver entera, sin recortar", 'data-tog="contain"', "Entera")}${B("corner", "Esquinas redondeadas", 'data-tog="round"')}${B("alt", "Descripción de la imagen", 'data-pop="p-alt"', "Descripción")}${G}${ORDER}</div>
  <div class="ctx" data-ctx="shape"><span class="where">Forma</span><button class="b" data-pop="p-fill" aria-label="Color de relleno" title="Color de relleno"><i class="chip" id="fillChip"></i><span class="lbl">Relleno</span>${CARET}</button>${B("shape", "Cambiar entre rectángulo y círculo", 'data-do="kind"')}${B("corner", "Esquinas redondeadas", 'data-tog="round"')}${G}${ORDER}</div>
  <div class="ctx" data-ctx="chart"><span class="where">Gráfico</span>${B("bars", "Barras", 'data-kind="bars"')}${B("line", "Línea", 'data-kind="line"')}<button class="b" data-pop="p-fill" aria-label="Color del gráfico" title="Color del gráfico"><i class="chip" id="chartChip"></i></button>${G}${B("table", "Editar los datos", 'data-pop="p-data"', "Datos", true)}${G}${ORDER}</div>
  <div class="ctx" data-ctx="table"><span class="where">Tabla</span>${B("rowBelow", "Añadir fila", 'data-do="row"')}${B("delCells", "Quitar la última fila", 'data-do="unrow"')}${B("header", "Encabezado y total", 'data-tog="head"', "Encabezado")}${G}${ORDER}</div>
  <i class="push"></i>${p.right || ""}${B("present", "Presentar desde aquí", 'data-do="present"', "Presentar")}<button class="b find" data-do="palette" aria-label="Buscar acción" title="Buscar acción">${icon("search")}<kbd>Ctrl K</kbd></button></div>
  <main class="stage">${p.stage}<div class="ov"><div class="frame">${[["n", "left:0;right:0;top:-6px;height:12px"], ["s", "left:0;right:0;bottom:-6px;height:12px"], ["w", "top:0;bottom:0;left:-6px;width:12px"], ["e", "top:0;bottom:0;right:-6px;width:12px"]].map(b => `<b style="${b[1]}"></b>`).join("")}${[["nw", 0, 0], ["n", 50, 0], ["ne", 100, 0], ["e", 100, 50], ["se", 100, 100], ["s", 50, 100], ["sw", 0, 100], ["w", 0, 50]].map(h => `<i data-h="${h[0]}" style="left:calc(${h[1]}% - 4.5px);top:calc(${h[2]}% - 4.5px);cursor:${h[0]}-resize"></i>`).join("")}</div></div></main>
  <footer class="foot"><div id="fl"></div><div id="fr">${p.foot || ""}<button data-do="theme" id="theme"></button></div></footer>
  <div popover class="pop" id="p-file"><button class="it" data-do="newSlide">Nueva<kbd>Ctrl N</kbd></button><button class="it">Abrir…<kbd>Ctrl O</kbd></button><button class="it">Guardar<kbd>Ctrl S</kbd></button><button class="it">Guardar como PowerPoint…</button><button class="it">Exportar a PDF…</button><hr><button class="it" data-do="present">Presentar<kbd>F5</kbd></button><hr><button class="it" data-href="index.html">Comparar las tres propuestas</button></div>
  <div popover class="pop" id="p-insert">${Object.entries(INSERT).map(([k, v]) => `<button class="it" data-ins="${k}">${icon(v[1])}${v[0]}</button>`).join("")}</div>
  ${["bg", "color", "fill"].map(k => `<div popover class="pop fit" id="p-${k}"><div class="grid" data-g="${k}"></div></div>`).join("")}
  <div popover class="pop" id="p-pic"><div class="thumbs">${["tarde", "cubierta", "plaza", "noche"].map(k => `<button data-pic="${k}"><div class="ph">${PICS[k].svg}</div>${PICS[k].name}</button>`).join("")}</div></div>
  <div popover class="pop" id="p-comp"></div><div popover class="pop" id="p-data"></div><div popover class="pop" id="p-alt"><input class="fld" aria-label="Descripción de la imagen" placeholder="Qué se ve en la imagen"></div>${p.pops || ""}
  <dialog class="pal" aria-label="Buscar acción"><input placeholder="Busca una acción o una diapositiva" role="combobox" aria-expanded="true" aria-controls="res"><div class="res" id="res" role="listbox"></div></dialog>`;
  ov = $(".ov"); frame = $(".frame"); page.place = place; addEventListener("resize", place);
  $(".bar").addEventListener("mousedown", e => { if (!e.target.closest("input")) e.preventDefault(); });
  wirePops(); wireBar(); setTheme(new URLSearchParams(location.search).get("tema") || "light"); page.init?.(); page.all(); changed(); document.fonts.ready.then(() => { page.all(); changed(); });
}
const setTheme = t => { document.documentElement.dataset.theme = t; $("#theme").textContent = t === "dark" ? "Claro" : "Oscuro"; };

const closePops = () => $$(".pop:popover-open").forEach(p => p.hidePopover());
let opener;
function wirePops() {
  $$("[data-pop]").forEach(b => { const p = $("#" + b.dataset.pop); b.setAttribute("aria-expanded", "false"); let was = false;
    b.addEventListener("pointerdown", () => was = p.matches(":popover-open") && opener === b);
    b.addEventListener("click", () => { if (was && !lastKey) { was = false; p.hidePopover(); return; } opener = b; fillPop(p.id); p.classList.toggle("now", lastKey); p.showPopover(); mount(p); const r = b.getBoundingClientRect(); p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + "px"; p.style.top = r.bottom + 5 + "px"; b.setAttribute("aria-expanded", "true"); if (lastKey || p.id === "p-alt") $("button,input", p)?.focus(); }); });
  $$(".pop").forEach(p => { p.addEventListener("mousedown", e => { if (!e.target.closest("input")) e.preventDefault(); }); p.addEventListener("toggle", e => { if (e.newState === "closed") $$(`[data-pop="${p.id}"]`).forEach(b => b.setAttribute("aria-expanded", "false")); });
    p.addEventListener("click", e => { if (e.target.closest("button")) p.hidePopover(); });
    p.addEventListener("keydown", e => { const l = $$("button", p), i = l.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (d && l.length && e.target.tagName !== "INPUT") { e.preventDefault(); l[(i + d + l.length) % l.length].focus(); } }); });
}
const SWATCH = [C.green, C.mid, C.mint, C.white, C.cherry, C.pink, C.grey, C.ink];
const layoutThumbs = s => Object.entries(LAYOUTS).filter(([k, l]) => l.ok(s) || s.layout === k).map(([k, l]) => { const c = { ...structuredClone(s), id: s.id + "_" + k, layout: k }; const im = s.objs.find(o => o.type === "image" && o.pic !== "toldo"); if (im) c.pic ??= im.pic; c.objs = compose(c); return [k, l.name, c]; });
const NAMES = ["Verde", "Verde medio", "Menta", "Blanco", "Cereza", "Rosa", "Gris", "Tinta"];
function fillPop(id) { const o = obj();
  if (["p-bg", "p-color", "p-fill"].includes(id)) { const v = id === "p-bg" ? now().bg : id === "p-color" ? o?.color : o?.fill; $(`#${id} .grid`).innerHTML = SWATCH.map((c, i) => `<button style="--c:${c}" data-c="${c}" aria-label="${NAMES[i]}" title="${NAMES[i]}" aria-checked="${c === v}"></button>`).join(""); }
  if (id === "p-comp") $("#p-comp").innerHTML = `<div class="thumbs">${layoutThumbs(now()).map(([k, n, c]) => `<button data-lay="${k}" aria-checked="${now().layout === k}">${sv(c)}${n}</button>`).join("")}</div>`;
  if (id === "p-data" && o) $("#p-data").innerHTML = `<div class="data">${o.data.map((d, i) => `<label for="d${i}">${esc(d[0])}</label><input id="d${i}" data-d="${i}" value="${d[1]}" inputmode="decimal">`).join("")}</div>`;
  if (id === "p-alt" && o) $("#p-alt input").value = o.alt || "";
  page.fillPop?.(id);
}
const DO = { undo, redo, newSlide: () => newSlide(), dupSlide, delSlide, removeObj, dupObj, front: () => order(1), back: () => order(0), palette: () => openPal(), present: () => present(), theme: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"),
  kind: () => style(o => o.kind = o.kind === "ellipse" ? "rect" : "ellipse"), row: () => style(o => { const r = o.rows[0].map(() => ""); o.head && o.rows.length > 2 ? o.rows.splice(-1, 0, r) : o.rows.push(r); o.h = Math.min(o.h * o.rows.length / (o.rows.length - 1), 700 - o.y); }), unrow: () => style(o => { if (o.rows.length > 2) { o.h *= (o.rows.length - 1) / o.rows.length; o.rows.splice(o.head ? -2 : -1, 1); } }) };
function wireBar() {
  document.addEventListener("click", e => { const b = e.target.closest("button"); if (!b || b.disabled) return; const d = b.dataset;
    if (d.href) location.href = d.href; if (d.do) (page.do?.[d.do] || DO[d.do])?.(b);
    if (d.ins) add(INSERT[d.ins][2]()); if (d.pic) style(o => { o.pic = d.pic; o.alt = PICS[d.pic].name; }); if (d.lay) setLayout(now(), d.lay);
    if (d.c) { const g = b.parentElement.dataset.g; g === "bg" ? slideEdit(s => { s.bg = d.c; s.keepBg = true; }) : style((o, s) => { if (S.all && s.id !== S.sel.s && clash(d.c, s.bg)) return; o[g === "color" ? "color" : "fill"] = d.c; }); }
    if (d.size) style(o => { o.size = Math.max(10, Math.round(o.size) + +d.size); delete o.base; }); if (d.al) style(o => o.align = d.al); if (d.kind) style(o => o.kind = d.kind);
    if (d.tog) { const o = obj(), on = d.tog === "bold" ? o.weight < 700 : !o[d.tog]; style(q => d.tog === "bold" ? q.weight = on ? 800 : 400 : q[d.tog] = on); } });
  $("#size").addEventListener("change", e => { const v = parseFloat(e.target.value); if (v > 0) style(o => { o.size = v; delete o.base; }); });
  document.addEventListener("input", e => { if (e.target.dataset.d != null) { const o = obj(), v = parseFloat(e.target.value.replace(",", ".")); o.data[+e.target.dataset.d][1] = v > 0 ? v : 0; paint(S.sel.s); } if (e.target.matches("#p-alt input")) obj().alt = e.target.value; });
}
function syncBar() { const o = obj(), k = o?.type || "slide"; document.body.classList.toggle("pointer", !lastKey); $$(".ctx").forEach(c => c.classList.toggle("on", c.dataset.ctx === k));
  $("#bgChip").style.background = now()?.bg; $("[data-do=undo]").disabled = !undoStack.length; $("[data-do=redo]").disabled = !redoStack.length; page.bar?.(o);
  if (!o) return; const press = (q, v) => $$(q).forEach(b => b.setAttribute("aria-pressed", !!v(b)));
  press(".ctx.on [data-tog]", b => b.dataset.tog === "bold" ? o.weight >= 700 : o[b.dataset.tog]); press("[data-al]", b => (o.align || "left") === b.dataset.al); press("[data-kind]", b => o.kind === b.dataset.kind);
  if (o.type === "text") { $("#size").value = Math.round(o.size); $("#colChip").style.background = o.color; $("#whereText").textContent = o.bind === "title" ? "Título" : "Texto"; } if (o.fill) $("#fillChip").style.background = $("#chartChip").style.background = o.fill; }
function syncFoot() { const l = page.order?.() || S.deck, i = l.findIndex(s => s.id === S.cur); $("#fl").innerHTML = `<span>${i < 0 ? "Fuera de esta versión" : `Diapositiva ${i + 1} de ${l.length}`}</span><span>${total()} min</span><span class="o1">Español</span>`; }

/* ---------- palette ---------- */
const norm = s => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(); let hot = 0, list = [];
const acts = () => [...(page.acts || []), ["Presentar desde aquí", "F5", DO.present], ["Diapositiva nueva", "Ctrl M", DO.newSlide], ["Duplicar diapositiva", "", dupSlide], ["Eliminar diapositiva", "", delSlide], ...Object.values(INSERT).map(v => ["Insertar " + v[0].toLowerCase(), "", () => add(v[2]())]), ...Object.entries(LAYOUTS).filter(([, l]) => l.ok(now())).map(([k, l]) => ["Composición, " + l.name.toLowerCase(), "", () => setLayout(now(), k)]), ["Cambiar entre claro y oscuro", "", DO.theme], ["Deshacer", "Ctrl Z", undo], ["Exportar a PDF…", ""]];
function openPal() { const p = $(".pal"); $("input", p).value = ""; hot = 0; p.showModal(); drawPal(); }
function drawPal() { const q = norm($(".pal input").value.trim()), a = acts().filter(x => norm(x[0]).includes(q)).slice(0, q ? 20 : 7), t = S.deck.filter(s => norm([s.title, ...s.lines, s.note].join(" ")).includes(q));
  list = [...a.map(x => x[2] || (() => {})), ...t.map(s => () => go(s.id))]; hot = Math.min(hot, Math.max(0, list.length - 1)); const res = $("#res"); let i = 0; const row = h => `<button role="option" tabindex="-1" data-n="${i}" aria-selected="${i++ === hot}">${h}</button>`;
  res.innerHTML = (a.length ? "<div>Acciones</div>" + a.map(x => row(esc(x[0]) + (x[1] ? `<kbd>${x[1]}</kbd>` : ""))).join("") : "") + (t.length ? "<div>En esta presentación</div>" + t.map(s => row(`<em>${S.deck.indexOf(s) + 1}</em>${esc(s.title || "Sin título")}`)).join("") : "") || "<div>Nada con ese nombre. Prueba con otra palabra.</div>"; }
document.addEventListener("input", e => { if (e.target.matches(".pal input")) { hot = 0; drawPal(); } });
const heat = () => $$("#res button").forEach((b, i) => { b.setAttribute("aria-selected", i === hot); if (i === hot) b.scrollIntoView({ block: "nearest" }); });
const runPal = i => { const f = list[i]; $(".pal").close(); f?.(); };
document.addEventListener("mousemove", e => { const b = e.target.closest?.("#res button"); if (b && +b.dataset.n !== hot) { hot = +b.dataset.n; heat(); } });
document.addEventListener("click", e => { const b = e.target.closest("#res button"); if (b) runPal(+b.dataset.n); else if (e.target.matches("dialog.pal")) e.target.close(); });

/* ---------- presenting ---------- */
let presenter = null, clock = 0, tick;
function present() { closePops(); select(null); clock = 0; const d = el(`<div class="present" data-theme="dark" role="dialog" aria-label="Vista del ponente"><div class="phead"><span class="clk">0:00</span><span class="of">de ${total()} min</span><i class="push"></i>${page.presentTools || ""}<button class="b" data-do="pub" title="Lo que ve el público (P)">${icon("eye")}<span>Lo que ve el público</span></button><button class="b" data-do="end">Terminar</button></div><div class="pmain"></div></div>`);
  document.body.append(d); presenter = page.present($(".pmain", d), d); presenter(); tick = setInterval(() => { clock++; const c = $(".present .clk"); if (c) c.textContent = mmss(clock); page.ticked?.(); }, 1000); }
const refill = (box, html) => { box.innerHTML = html; mount(box); };
const drawPub = () => { const p = $(".pub"); if (p) refill($(".pubs", p), sv(now())); };
DO.pub = () => { const p = $(".pub"); if (p) return p.remove(); document.body.append(el(`<div class="pub"><div class="pubs"></div><p>Pulsa P para volver a tu vista</p></div>`)); drawPub(); };
DO.end = () => { if ($(".pub")) return $(".pub").remove(); clearInterval(tick); $(".present")?.remove(); presenter = null; page.ended?.(); page.moved?.({ go: true }); };

/* ---------- keyboard ---------- */
addEventListener("keydown", e => { const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey, pal = $(".pal"), typing = e.target.isContentEditable || /INPUT|TEXTAREA/.test(e.target.tagName);
  if (m && k === "k") { e.preventDefault(); if ($(".present")) return; pal.open ? pal.close() : openPal(); return; }
  if (pal?.open) { if (k === "arrowdown" || k === "arrowup") { e.preventDefault(); hot = (hot + (k === "arrowdown" ? 1 : -1) + list.length) % (list.length || 1); heat(); } if (k === "enter") { e.preventDefault(); runPal(hot); } return; }
  if ($(".present")) { if (["arrowright", "arrowdown", "pagedown", " "].includes(k)) { e.preventDefault(); step(1); drawPub(); } else if (["arrowleft", "arrowup", "pageup"].includes(k)) { e.preventDefault(); step(-1); drawPub(); } else if (k === "p") DO.pub(); else if (k === "escape") DO.end(); else page.presentKey?.(e, k); return; }
  if (k === "f5") { e.preventDefault(); return present(); }
  if (m && k === "z" && !typing) { e.preventDefault(); return e.shiftKey ? redo() : undo(); } if (m && k === "y" && !typing) { e.preventDefault(); return redo(); }
  if (m && k === "m") { e.preventDefault(); return newSlide(); } if (m && k === "d") { e.preventDefault(); return obj() ? dupObj() : dupSlide(); }
  if ($(".pop:popover-open")) return;
  if (k === "escape") { if (typing && e.target.closest(".slide")) { const o = S.sel; e.target.blur(); setTimeout(() => o && S.sel && node()?.focus({ preventScroll: true })); return; } if (typing) return e.target.blur(); if (S.sel) return select(null); return page.escape?.(); }
  if (page.key?.(e, k, typing)) return; if (typing || e.target.closest?.("button") && (k === "enter" || k === " ")) return;
  if (k === "enter" && e.target.matches?.(".sv.live .o")) { const t = e.target.querySelector("td,.tx"); if (t) { e.preventDefault(); edit(t); } return; }
  const dir = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (dir && obj()) { e.preventDefault(); const o = obj(), n = e.shiftKey ? 10 : 1; snap(); own(now()); o.x += dir[0] * n; o.y += dir[1] * n; paint(S.cur); return; }
  if (dir && !m && !e.altKey) { e.preventDefault(); return step(dir[0] + dir[1]); } if (k === "pagedown" || k === "pageup") { e.preventDefault(); return step(k === "pagedown" ? 1 : -1); }
  if (k === "home" || k === "end") { const l = page.order?.() || S.deck; return go(l[k === "home" ? 0 : l.length - 1].id); }
  if ((k === "delete" || k === "backspace") && obj()) { e.preventDefault(); removeObj(); }
});
/* Comments, resolved in place. */
const cmt = s => s.comment ? `<div class="cmt" data-keep><b>${esc(s.comment.who)}</b><time>${s.comment.when}</time><p>${esc(s.comment.text)}</p><button data-solve="${s.id}">Resolver</button></div>` : "";
document.addEventListener("click", e => { const b = e.target.closest("[data-solve]"); if (b) { snap(); delete by(b.dataset.solve).comment; page.all(); changed(); } });
