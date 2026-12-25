/* Guion. Write the deck as a text; every slide composes itself from what you write. */
const THING = { image: ["image", o => PICS[o.pic]?.name], chart: ["bars", () => "Gráfico"], table: ["table", o => `Tabla de ${o.rows.length} filas`], shape: ["shape", o => o.text || "Forma"] };
const things = s => { const l = s.objs.filter(o => o.type !== "text" && o.pic !== "toldo" && !(o.type === "shape" && !o.text) && !(o.type === "table" && s.layout)); return l.length ? `<div contenteditable="false" class="things">${l.map(o => `<button data-th="${s.id}|${o.id}" aria-pressed="${S.sel?.s === s.id && S.sel.o === o.id}">${icon(THING[o.type][0])}${esc(THING[o.type][1](o))}</button>`).join("")}</div>` : ""; };
/* The script is one editable text. Its fields are only marks inside it, so a selection can cross lines and slides. */
const FIXED = 'contenteditable="false"';
const shown = t => t ? esc(t) + (t.endsWith("\n") ? "<br>" : "") : "<br>";
const ed = (cls, f, t, ph) => `<div class="${cls}${t ? "" : " nil"}" data-f="${f}" data-ph="${ph}">${shown(t)}</div>`;
const block = (s, i) => `<section class="blk${s.id === S.cur ? " cur" : ""}${s.over ? " over" : ""}" data-blk="${s.id}"><button ${FIXED} tabindex="-1" class="num-h" title="Arrastra para mover" aria-label="Diapositiva ${i + 1}, mover">${i + 1}</button>${ed("ti", "title", s.title, "Título de la diapositiva")}${s.lines.map((l, j) => ed("li", "l" + j, l, "Texto, una cifra o columnas | separadas")).join("")}<p ${FIXED} class="full">No cabe todo en la diapositiva. Pártela con Intro dos veces donde quieras.</p>${things(s)}${ed("no", "note", s.note, "Lo que vas a decir")}${s.comment ? `<div ${FIXED}>${cmt(s)}</div>` : ""}</section>`;
const script = () => { const t = $(".text"), y = t.scrollTop; let sec = ""; t.innerHTML = S.deck.map((s, i) => { const h = s.sec !== sec ? `<p ${FIXED} class="sect">${esc(s.sec)}</p>` : ""; sec = s.sec; return h + block(s, i); }).join("") + `<p ${FIXED} class="hint"><kbd>Intro</kbd> añade una línea y <kbd>Intro</kbd> otra vez, una diapositiva</p>`; t.scrollTop = y; };
const field = (id, f) => $(`.blk[data-blk="${id}"] [data-f="${f}"]`);
const setField = (n, t) => { if (!n) return; n.innerHTML = shown(t); n.classList.toggle("nil", !t); };

/* ---------- places in the text ---------- */
const val = (s, f) => f === "title" ? s.title : f === "note" ? s.note : s.lines[+f.slice(1)];
const flat = () => S.deck.flatMap(s => ["title", ...s.lines.map((_, i) => "l" + i), "note"].map(f => ({ s, f })));
const inside = n => (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.(".text [data-f]");
const spot = (node, off, end) => { let n = inside(node); const r = document.createRange();
  if (n) { r.selectNodeContents(n); r.setEnd(node, off); return { id: n.closest(".blk").dataset.blk, f: n.dataset.f, o: Math.min(r.toString().length, val(by(n.closest(".blk").dataset.blk), n.dataset.f).length) }; }
  r.setStart(node, off); const l = $$(".text [data-f]"), i = l.findIndex(x => r.comparePoint(x, 0) > 0); n = end ? l[(i < 0 ? l.length : i) - 1] || l[0] : l[i < 0 ? l.length - 1 : i]; const id = n.closest(".blk").dataset.blk, f = n.dataset.f; return { id, f, o: end ? val(by(id), f).length : 0 }; };
const range = (r = getSelection().rangeCount && getSelection().getRangeAt(0)) => r && [spot(r.startContainer, r.startOffset, false), spot(r.endContainer, r.endOffset, true)];
const same = (a, b) => a.id === b.id && a.f === b.f && a.o === b.o;
const nodeAt = ({ id, f, o }) => { const n = field(id, f), t = n?.firstChild; return t?.nodeType === 3 ? [t, Math.min(o, t.length)] : [n, 0]; };
const caretAt = p => { const n = field(p.id, p.f); if (!n) return; $(".text").focus({ preventScroll: true }); getSelection().collapse(...nodeAt(p)); n.scrollIntoView({ block: "nearest" }); };
const caret = (n, end = true) => { if (n) { const id = n.closest(".blk").dataset.blk, f = n.dataset.f; caretAt({ id, f, o: end ? val(by(id), f).length : 0 }); } };

/* ---------- changing it ---------- */
/* Lines come and go together with the texts that show them on the slide. */
function splice(s, i, del, ...ins) { const out = s.lines.splice(i, del, ...ins); s.objs = s.objs.filter(o => { const m = /^l(\d+)$/.exec(o.bind || ""); if (!m || +m[1] < i) return true; if (+m[1] < i + del) return false; o.bind = "l" + (+m[1] + ins.length - del); return true; }); return out; }
const put = (s, f, v) => { if (f === "title") s.title = v; else if (f === "note") s.note = v; else s.lines[+f.slice(1)] = v; };
const num = f => f === "title" ? -1 : +f.slice(1);
const fresh = (s, title) => { const c = { id: "u" + uid++ + Date.now().toString(36), sec: s.sec, min: 1, bg: C.white, title, lines: [], note: "", layout: "auto", objs: [] }; S.deck.splice(S.deck.indexOf(s) + 1, 0, c); return c; };
/* Replaces everything between two places with a text. Returns where the caret goes. */
function replace(a, b, text) {
  const X = by(a.id), Y = by(b.id), head = val(X, a.f).slice(0, a.o); let tail = val(Y, b.f).slice(b.o);
  if (X === Y) { if (a.f !== "note") { if (b.f === "note") { X.note = tail; tail = ""; splice(X, num(a.f) + 1, X.lines.length); } else splice(X, num(a.f) + 1, num(b.f) - num(a.f)); } }
  else { const i = S.deck.indexOf(X), j = S.deck.indexOf(Y); S.deck.splice(i + 1, j - i - 1);
    if (a.f === "note") { if (b.f === "note") { Y.title = ""; splice(Y, 0, Y.lines.length); Y.note = tail; } else { splice(Y, 0, num(b.f) + 1); Y.title = tail; } if (!Y.title && !Y.lines.length && !Y.note) S.deck.splice(S.deck.indexOf(Y), 1); else reconcile(Y); tail = ""; }
    else { splice(X, num(a.f) + 1, X.lines.length); if (b.f === "note") { X.note = tail; tail = ""; } else { splice(X, X.lines.length, 0, ...Y.lines.slice(num(b.f) + 1)); X.note = Y.note; } S.deck.splice(S.deck.indexOf(Y), 1); } }
  let l = text.split("\n"); if (a.f === "note" || l.length === 1) { put(X, a.f, head + text + tail); reconcile(X); return { id: X.id, f: a.f, o: head.length + text.length }; }
  /* Several lines: one of the script each. An empty line starts a slide, unless every line is followed by one. */
  if (l.length > 2 && !l.some((x, i) => x && l[i + 1])) l = l.filter(Boolean);
  let s = X, i = num(a.f), rest = [], cut = false; const seen = new Set([X]); put(X, a.f, head + l[0]);
  for (const raw of l.slice(1)) { if (!raw.trim()) { cut = true; continue; } if (raw.startsWith("> ")) { s.note = s.note ? s.note + "\n" + raw.slice(2) : raw.slice(2); continue; } const x = raw.replace(/^\s*[-•*·]\s+/, "").trim();
    if (cut && (i >= 0 || s.title)) { rest = [...splice(s, i + 1, s.lines.length), ...rest]; s = fresh(s, x); i = -1; seen.add(s); } else if (cut) s.title = x; else splice(s, ++i, 0, x); cut = false; }
  const f = i < 0 ? "title" : "l" + i, o = val(s, f).length; put(s, f, val(s, f) + tail); if (rest.length) splice(s, s.lines.length, 0, ...rest); seen.forEach(reconcile); return { id: s.id, f, o };
}
let last = { kind: "", t: 0, p: null };
const mark = (kind, p) => { const n = performance.now(); if (kind !== "type" || last.kind !== "type" || n - last.t > 900 || !last.p || !same(last.p, p)) snap(); last = { kind, t: n, p: null }; };
/* After a change: one field if that was all, the whole script if lines or slides moved. */
function show(p, small) { S.cur = p.id; last.p = p; const s = by(p.id); if (small) { setField(field(p.id, p.f), val(s, p.f)); full(s); } else script(); caretAt(p); marks(); stageView(); alts(); syncBar(); syncFoot(); }
const full = s => $(`.blk[data-blk="${s.id}"]`)?.classList.toggle("over", !!s.over);
function type(a, b, text, kind = "type") { mark(kind, a); const small = a.id === b.id && a.f === b.f && (a.f === "note" || !text.includes("\n")); show(replace(a, b, text), small); }
/* Enter makes a line. Enter on an empty line makes a slide, and takes with it the lines below. */
function enter(a, b) { mark("enter", a); if (!same(a, b)) a = replace(a, b, ""); const s = by(a.id); if (a.f === "note") return show(replace(a, a, "\n"));
  const i = num(a.f), t = val(s, a.f); if (i >= 0 && !t.trim()) { const rest = splice(s, i, s.lines.length).slice(1), c = fresh(s, ""); splice(c, 0, 0, ...rest); reconcile(s); reconcile(c); return show({ id: c.id, f: "title", o: 0 }); }
  put(s, a.f, t.slice(0, a.o)); splice(s, i + 1, 0, t.slice(a.o)); reconcile(s); show({ id: s.id, f: "l" + (i + 1), o: 0 }); }
/* Erasing across the border of a line joins it to the one before; across a slide, the two slides. */
function join(p, back) { const l = flat(), k = l.findIndex(x => x.s.id === p.id && x.f === p.f), s = by(p.id);
  if (p.f === "note") return back && caretAt({ id: s.id, f: s.lines.length ? "l" + (s.lines.length - 1) : "title", o: 1e6 });
  const q = back ? l[k - 1] : l[k + 1]; if (!q) return; mark("join", p);
  if (q.f !== "note" && q.s === s) { const [u, v] = back ? [q.f, p.f] : [p.f, q.f], o = val(s, u).length; return show(replace({ id: s.id, f: u, o }, { id: s.id, f: v, o: 0 }, "")); }
  const i = S.deck.indexOf(s), X = back ? S.deck[i - 1] : s, Y = back ? s : S.deck[i + 1]; if (!X || !Y) return; const at = X.lines.length; splice(X, at, 0, ...(Y.title ? [Y.title] : []), ...Y.lines); X.note = [X.note, Y.note].filter(Boolean).join("\n"); X.comment ??= Y.comment; S.deck.splice(S.deck.indexOf(Y), 1); reconcile(X);
  show(back && at < X.lines.length ? { id: X.id, f: "l" + at, o: 0 } : { id: X.id, f: at ? "l" + (at - 1) : "title", o: 1e6 }); }
/* Copied notes carry "> ", so they come back as notes. */
const copied = ([a, b]) => { const l = flat(), i = l.findIndex(x => x.s.id === a.id && x.f === a.f), j = l.findIndex(x => x.s.id === b.id && x.f === b.f); if (i === j) return val(l[i].s, a.f).slice(a.o, b.o);
  return l.slice(i, j + 1).map((x, k, m) => { let t = val(x.s, x.f); if (k === m.length - 1) t = t.slice(0, b.o); if (!k) t = t.slice(a.o); return (x.f === "title" && k ? "\n" : "") + (x.f === "note" ? t.split("\n").filter(Boolean).map(z => "> " + z).join("\n") : t); }).filter((t, k, m) => t || !k).join("\n"); };
const marks = () => { $$(".blk").forEach(b => b.classList.toggle("cur", b.dataset.blk === S.cur)); };
const alts = () => { const s = now(), l = layoutThumbs(s), box = $(".alts"); const mine = !s.layout ? `<button aria-checked="true">${sv({ ...s, id: s.id + "_own" })}A mano</button>` : "", hit = s.layout === "auto" ? guess(s) : s.layout;
  refill(box, mine + l.slice(0, 5 - !!mine).map(([k, n, c]) => `<button data-lay="${k}" aria-checked="${hit === k}">${sv(c)}${n}</button>`).join("")); };
const stageView = () => { const b = $("#live"), v = $(".sv", b); if (v?.dataset.sv === S.cur) paint(S.cur); else refill(b, sv(now(), "live")); };
let undone = null;
boot({
  name: "Guion", noComp: true, lead: `<button class="b" id="tog" data-do="toggle" aria-pressed="true" aria-label="Guion" title="Mostrar u ocultar el guion">${icon("script")}</button>`,
  stage: `<div class="text" data-keep contenteditable="true" spellcheck="false" role="textbox" aria-multiline="true" aria-label="Guion"></div><div class="show"><div class="in"><div id="live"></div><div class="alts" data-keep role="group" aria-label="Composiciones"></div></div></div>`,
  slideTools: "", foot: "",
  init() {
    const t = $(".text");
    /* The caret says which slide is on show. A selection being drawn changes nothing. */
    document.addEventListener("selectionchange", () => { const g = getSelection(); if (document.activeElement !== t || !g.isCollapsed || !g.focusNode || !t.contains(g.focusNode)) return; const n = inside(g.focusNode); if (!n) return caretAt(spot(g.focusNode, g.focusOffset, false)); if (S.sel) select(null); const id = n.closest(".blk").dataset.blk; if (S.cur !== id) { S.cur = id; marks(); stageView(); alts(); syncBar(); syncFoot(); } });
    t.addEventListener("beforeinput", e => { const k = e.inputType; if (e.isComposing || k === "insertCompositionText") return; e.preventDefault(); const r = range(); if (!r) return; const [a, b] = r, any = !same(a, b);
      if (k === "insertText" || k === "insertReplacementText") type(a, b, e.data ?? e.dataTransfer?.getData("text/plain") ?? ""); else if (k === "insertParagraph" || k === "insertLineBreak") enter(a, b); else if (k === "historyUndo") undo(); else if (k === "historyRedo") redo();
      else if (k.startsWith("delete") && k !== "deleteByDrag") { if (any) return type(a, b, "", "delete"); const back = !/Forward/.test(k), q = e.getTargetRanges()[0], len = val(by(a.id), a.f).length; if (back ? !a.o : a.o === len) return join(a, back);
        const c = q && inside(back ? q.startContainer : q.endContainer), z = c && spot(back ? q.startContainer : q.endContainer, back ? q.startOffset : q.endOffset, !back), lim = z && z.id === a.id && z.f === a.f && z.o !== a.o ? z : { ...a, o: back ? 0 : len }; back ? type(lim, a, "", "erase") : type(a, lim, "", "erase"); } });
    /* Accents and other languages compose inside one field; the model reads it when they finish. */
    t.addEventListener("compositionstart", () => { const r = range(); if (r) { mark("compose", r[0]); if (r[0].id !== r[1].id || r[0].f !== r[1].f) show(replace(...r, "")); } });
    t.addEventListener("compositionend", () => { const n = inside(getSelection().focusNode); if (!n) return; const g = getSelection(), id = n.closest(".blk").dataset.blk, f = n.dataset.f, r = document.createRange(); r.selectNodeContents(n); r.setEnd(g.focusNode, g.focusOffset); const o = r.toString().length; put(by(id), f, n.textContent); reconcile(by(id)); show({ id, f, o }, true); });
    t.addEventListener("copy", e => { const r = range(); if (!r || same(...r)) return; e.preventDefault(); e.clipboardData.setData("text/plain", copied(r)); });
    t.addEventListener("cut", e => { const r = range(); if (!r || same(...r)) return; e.preventDefault(); e.clipboardData.setData("text/plain", copied(r)); type(...r, "", "cut"); });
    t.addEventListener("paste", e => { e.preventDefault(); const r = range(), x = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "").replace(/ *\t */g, " | "); if (r && x) type(...r, x, "paste"); });
    t.addEventListener("dragstart", e => e.preventDefault()); t.addEventListener("drop", e => e.preventDefault());
    t.addEventListener("keydown", e => this.write(e));
    t.addEventListener("click", e => { const h = e.target.closest("[data-th]"); if (h) { const [s, o] = h.dataset.th.split("|"); t.blur(); if (S.cur !== s) go(s); select(s, o); } });
    t.addEventListener("pointerdown", e => { const h = e.target.closest(".num-h"); if (h && !e.button) this.lift(e, h); });
  },
  write(e) { const r = range(), m = e.ctrlKey || e.metaKey, k = e.key; if (!r) return; const [a, b] = r, any = !same(a, b), stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (m && k.toLowerCase() === "a") { stop(); const l = $$("[data-f]", $(".text")), z = l.at(-1), id = z.closest(".blk").dataset.blk; return getSelection().setBaseAndExtent(...nodeAt({ id: S.deck[0].id, f: "title", o: 0 }), ...nodeAt({ id, f: "note", o: 1e6 })); }
    if (m && k.toLowerCase() === "z") { stop(); return e.shiftKey ? redo() : undo(); } if (m && k.toLowerCase() === "y") { stop(); return redo(); }
    if (m && k === "Enter") { stop(); mark("slide", a); const s = by(a.id), c = fresh(s, ""); reconcile(c); return show({ id: c.id, f: "title", o: 0 }); }
    if (e.altKey && (k === "ArrowUp" || k === "ArrowDown")) { stop(); move(a.id, S.deck.findIndex(s => s.id === a.id) + (k === "ArrowUp" ? -1 : 2)); return caretAt(a); }
    if (any || m || e.shiftKey) return; const l = flat(), i = l.findIndex(x => x.s.id === a.id && x.f === a.f), to = (j, end) => { const x = l[j]; if (x) { stop(); caretAt({ id: x.s.id, f: x.f, o: end ? 1e6 : 0 }); } }, len = val(by(a.id), a.f).length;
    if (!a.o && (k === "ArrowUp" || k === "ArrowLeft")) to(i - 1, true); else if (a.o === len && (k === "ArrowDown" || k === "ArrowRight")) to(i + 1, false); },
  lift(e, h) { e.preventDefault(); const t = $(".text"), b = h.closest(".blk"), id = b.dataset.blk, y0 = e.clientY; let to = -1, line; h.setPointerCapture(e.pointerId);
    const mv = ev => { if (Math.abs(ev.clientY - y0) < 4 && !line) return; if (!line) { line = el('<i class="drop"></i>'); t.append(line); b.classList.add("lift"); document.documentElement.style.cursor = "grabbing"; }
      const edge = t.getBoundingClientRect(); if (ev.clientY < edge.top + 40) t.scrollTop -= 12; if (ev.clientY > edge.bottom - 40) t.scrollTop += 12;
      const l = $$(".blk", t); to = l.findIndex(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; }); if (to < 0) to = l.length; const r = l[Math.min(to, l.length - 1)].getBoundingClientRect(); line.style.top = (to === l.length ? r.bottom : r.top) - edge.top + t.scrollTop - 13 + "px"; };
    const end = () => { h.removeEventListener("pointermove", mv); h.removeEventListener("lostpointercapture", end); removeEventListener("keydown", esc2, true); document.documentElement.style.cursor = ""; line?.remove(); b.classList.remove("lift"); if (line && to >= 0) move(id, to, true); else if (!line) { go(id); caret(field(id, "title")); } };
    const esc2 = k => { if (k.key === "Escape") { k.stopPropagation(); to = -1; h.releasePointerCapture(e.pointerId); } };
    h.addEventListener("pointermove", mv); h.addEventListener("lostpointercapture", end); addEventListener("keydown", esc2, true); },
  /* Undo gives back the place of the caret too. */
  save() { const r = $(".text") && document.activeElement === $(".text") && range(); return r ? r[0] : null; }, load(p) { undone = p; last.kind = ""; },
  all() { script(); stageView(); alts(); if (undone) { const p = undone; undone = null; caretAt(p); } },
  moved({ go: jump }) { marks(); stageView(); alts(); if (jump) { const b = $(`.blk[data-blk="${S.cur}"]`), t = $(".text"); if (b) { const r = b.getBoundingClientRect(), p = t.getBoundingClientRect(); if (r.top < p.top + 20 || r.bottom > p.bottom - 20) t.scrollTop += r.top - p.top - 48; } } },
  changed() { if (document.activeElement !== $(".text")) script(); alts(); },
  typed(s) { const n = $$(`.blk[data-blk="${s.id}"] [data-f]`); if (n.length !== s.lines.length + 2) return script(); for (const x of n) if (x.dataset.f !== "note" && x.textContent !== val(s, x.dataset.f)) setField(x, val(s, x.dataset.f)); full(s); },
  selected() { $$("[data-th]").forEach(b => b.setAttribute("aria-pressed", b.dataset.th === `${S.sel?.s}|${S.sel?.o}`)); },
  do: { toggle: () => { const h = document.body.classList.toggle("noscript"); $("#tog").setAttribute("aria-pressed", !h); } },
  acts: [["Mostrar u ocultar el guion", "", () => page.do.toggle()], ["Escribir en el guion", "", () => caret(field(S.cur, "title"))]],
  present(root) { root.append(el(`<div class="pg"><div class="roll"><div>${S.deck.map(s => `<p data-go="${s.id}">${esc(s.note || s.title)}</p>`).join("")}</div></div><div class="side"><span class="l1">En pantalla</span><div class="v1"></div><i class="sp"></i><span class="l2">Después</span><div class="v2 sm"></div></div></div>`));
    root.addEventListener("click", e => { const p = e.target.closest("[data-go]"); if (p) go(p.dataset.go); });
    /* The line you are saying always sits at the same height, so the eyes never travel. */
    return () => { const i = at(), n = S.deck[i + 1]; $$(".roll p").forEach((p, j) => { p.classList.toggle("cur", j === i); p.classList.toggle("past", j < i); }); const c = $(".roll p.cur"); $(".roll div").style.transform = `translateY(${$(".roll").clientHeight * .26 - c.offsetTop}px)`; refill($(".side .v1"), sv(now())); refill($(".side .v2"), n ? sv(n) : ""); $(".side .l2").textContent = n ? "Después" : "Es la última"; }; },
});
function move(id, to, mouse) { const i = S.deck.findIndex(s => s.id === id); if (to === i || to === i + 1 || to < 0 || to > S.deck.length) return; const was = mouse && new Map($$(".blk").map(b => [b.dataset.blk, b.getBoundingClientRect().top])); snap(); const [s] = S.deck.splice(i, 1), j = to > i ? to - 1 : to; S.deck.splice(j, 0, s); s.sec = (S.deck[j - 1] || S.deck[j + 1]).sec; document.activeElement?.blur?.(); script(); changed();
  if (was && !matchMedia("(prefers-reduced-motion:reduce)").matches) for (const b of $$(".blk")) { const d = was.get(b.dataset.blk) - b.getBoundingClientRect().top; if (d) b.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(.77,0,.175,1)" }); } }
