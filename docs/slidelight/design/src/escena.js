/* Escena. The deck is a line of time: each slide is as long as you will talk about it. */
let real = null, going = 0, timer, SPEED = +new URLSearchParams(location.search).get("ritmo") || 20;
const segs = (cls = "") => { const sum = S.deck.reduce((a, s) => a + s.min, 0); let sec = ""; return S.deck.map((s, i) => { const first = s.sec !== sec; sec = s.sec;
  return `<button class="seg${s.id === S.cur ? " cur" : ""}" data-seg="${s.id}" tabindex="-1" style="flex:${s.min} ${s.min} 0" aria-label="${i + 1}, ${esc(s.title)}, ${s.min} minutos"><span class="n">${i + 1}${s.comment ? '<i class="q" title="Comentario pendiente"></i>' : ""}</span>${first ? `<span class="se">${esc(s.sec)}</span>` : ""}</button>`; }).join(""); };
const drawReal = root => { if (!real) return; for (const b of $$(".seg", root)) { const s = by(b.dataset.seg), t = real[s.id]; if (t == null) continue; const plan = s.min * 60;
  b.querySelector(".real")?.remove(); b.querySelector(".over")?.remove(); const r = el(`<i class="real"></i>`); r.style.transform = `scaleX(${Math.min(1, t / plan)})`; b.append(r);
  const d = t - plan; if (d > 15) b.append(el(`<span class="over">+${mmss(d)}</span>`)); } };
function scrub(line) { /* press and drag along the line to run through the deck */
  const hit = x => $$(".seg", line).find((b, i, l) => x < b.getBoundingClientRect().right || i === l.length - 1);
  line.addEventListener("pointerdown", e => { if (e.button) return; e.preventDefault(); line.setPointerCapture(e.pointerId); $(".peek")?.classList.remove("on"); const mv = ev => { const id = hit(ev.clientX).dataset.seg; if (id !== S.cur) pick(id); }; mv(e); const up = () => { line.removeEventListener("pointermove", mv); line.removeEventListener("lostpointercapture", up); }; line.addEventListener("pointermove", mv); line.addEventListener("lostpointercapture", up); });
  line.addEventListener("pointermove", e => { if (e.buttons || line.closest(".present") || e.pointerType !== "mouse") return; const b = hit(e.clientX), p = $(".peek"), r = b.getBoundingClientRect(), st = $(".stage").getBoundingClientRect(); if (p.dataset.id !== b.dataset.seg || !p.classList.contains("on")) { p.dataset.id = b.dataset.seg; refill(p, sv(by(b.dataset.seg))); } p.style.left = Math.max(12, Math.min(r.left + r.width / 2 - st.left - 112, st.width - 236)) + "px"; p.style.top = r.top - st.top - 126 + "px"; p.classList.add("on"); });
  line.addEventListener("pointerleave", () => $(".peek")?.classList.remove("on")); }
const pick = go;
const paintLine = () => { const l = $(".set .line"); l.innerHTML = segs(); l.classList.toggle("measured", !!real && !going); l.classList.toggle("rehearsing", !!going); drawReal(l); };
const paintSay = () => { const s = now(), n = $(".note"); if (document.activeElement !== n) n.textContent = s.note; const sum = real && Object.values(real).reduce((a, b) => a + b, 0);
  $("#side").innerHTML = going ? "" : real ? `<div class="res-t"><b>${mmss(sum)}</b><span>ensayado, ${sum > total() * 60 ? mmss(sum - total() * 60) + " de más" : mmss(total() * 60 - sum) + " de sobra"}</span><button class="b" data-do="useReal">Usar estos tiempos</button><button class="b" data-do="dropReal">Descartar</button></div>` : cmt(s); $("#mins").textContent = s.min + " min"; };
boot({
  name: "Escena", stage: `<div class="set"><div id="main"></div><div class="line" tabindex="0" role="slider" aria-label="Línea de la presentación" aria-valuemin="1"></div><div class="say"><div class="note" contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="Lo que vas a decir"></div><div id="side"></div></div></div><div class="peek"></div>`,
  right: `<button class="b" data-do="rehearse" id="reh" aria-pressed="false" title="Ensayar con reloj">${icon("clock")}<span class="lbl" id="rehL">Ensayar</span></button>`,
  slideTools: `${B("prev", "Mover antes", 'data-do="before"')}${B("next", "Mover después", 'data-do="after"')}${G}<div class="min" title="Lo que piensas hablar en esta diapositiva"><button class="b" data-do="less" aria-label="Menos tiempo">${icon("minus")}</button><span id="mins"></span><button class="b" data-do="more" aria-label="Más tiempo">${icon("plus")}</button></div>`,
  init() { scrub($(".set .line")); $(".note").addEventListener("focus", () => snap()); $(".note").addEventListener("input", e => now().note = e.target.textContent); },
  all() { refill($("#main"), ""); this.moved({}); },
  moved() { const m = $(".set").firstElementChild; const v = $(".sv.live", m); if (!v || v.dataset.sv !== S.cur) refill(m, sv(now(), "live")); paintLine(); paintSay(); $(".set .line").setAttribute("aria-valuenow", at() + 1); $(".set .line").setAttribute("aria-valuetext", now().title); },
  changed() { paintLine(); paintSay(); },
  do: {
    before: () => shift(-1), after: () => shift(1), less: () => slideEdit(s => s.min = Math.max(1, s.min - 1)), more: () => slideEdit(s => s.min++),
    rehearse: () => going ? stopReh() : startReh(), useReal: () => { snap(); for (const s of S.deck) if (real[s.id]) s.min = Math.max(1, Math.round(real[s.id] / 60)); real = null; changed(); }, dropReal: () => { real = null; changed(); },
  },
  acts: [["Ensayar con reloj", "", () => page.do.rehearse()], ["Mover diapositiva antes", "Alt ←", () => shift(-1)], ["Mover diapositiva después", "Alt →", () => shift(1)]],
  key(e, k, typing) { if (!typing && e.altKey && (k === "arrowleft" || k === "arrowright")) { e.preventDefault(); shift(k === "arrowleft" ? -1 : 1); return true; } },
  escape() { if (going) stopReh(); },
  present(root) { let started = {}; real = null; const line = el('<div class="line"></div>'); root.append(el(`<div class="pe"><div class="now"></div><div class="side"><p class="say2"></p><div class="nx"></div></div></div>`)); $(".pe").append(line); scrub(line);
    this.ticked = () => { started[S.cur] = (started[S.cur] || 0) + 1; real = started; drawReal(line); };
    return () => { const s = now(), n = S.deck[at() + 1]; refill($(".pe .now"), sv(s)); $(".say2").textContent = s.note; refill($(".pe .nx"), n ? `${sv(n)}<div class="nt">Después<b>${esc(n.title)}</b></div>` : "<div>Es la última</div>"); line.innerHTML = segs(); line.classList.add("rehearsing"); real = started; drawReal(line); }; },
  ended() { real = null; this.ticked = null; },
});
function shift(d) { const i = at(), j = i + d; if (j < 0 || j >= S.deck.length) return; snap(); const [s] = S.deck.splice(i, 1); S.deck.splice(j, 0, s); s.sec = (S.deck[j - d] || s).sec; changed(); }
/* In the mockup the rehearsal clock runs faster, so nobody has to talk for a quarter of an hour. */
function startReh() { real = {}; going = 1; select(null); go(S.deck[0].id); let t = 0, last = performance.now(); $("#reh").setAttribute("aria-pressed", "true"); const L = $("#rehL"); L.classList.add("keep");
  const run = n => { if (!going) return; const d = (n - last) / 1000 * SPEED; last = n; t += d; real[S.cur] = (real[S.cur] || 0) + d; L.textContent = `Parar, ${mmss(t)}`; drawReal($(".set .line")); timer = requestAnimationFrame(run); }; changed(); timer = requestAnimationFrame(run); }
function stopReh() { going = 0; cancelAnimationFrame(timer); $("#reh").setAttribute("aria-pressed", "false"); $("#rehL").textContent = "Ensayar"; $("#rehL").classList.remove("keep"); changed(); }
