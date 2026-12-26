/* The sample deck: a client proposal by a fictional studio. Slides are 1280x720.
   Text lives in title and lines; objects point at it with `bind`, so the script and the slide never disagree. */
const C = { ink: "#12201c", green: "#0f3d33", mid: "#3f7d69", pink: "#f4c7c1", mint: "#dcebe2", cherry: "#b3123f", white: "#ffffff", grey: "#5d6b66" };

/* ---------- pictures, drawn for this mockup ---------- */
const awning = (x, y, w, n, h, a = C.green, b = C.white) => {
  const s = w / n; let o = "";
  for (let i = 0; i < n; i++) o += `<path fill="${i % 2 ? b : a}" d="M${x + i * s} ${y}h${s}v${h}a${s / 2} ${s / 2} 0 0 1 ${-s} 0Z"/>`;
  return o;
};
const crate = (x, y, w, c, r = 9) => {
  let o = ""; const n = Math.floor(w / (r * 2));
  for (let k = 0; k < 2; k++) for (let i = 0; i < n - k; i++) o += `<circle cx="${x + r + i * r * 2 + k * r}" cy="${y - r * .7 - k * r * 1.5}" r="${r}" fill="${c}"/>`;
  return o;
};
const person = (x, y, h, c) => `<g fill="${c}"><circle cx="${x}" cy="${y - h + h * .09}" r="${h * .09}"/><path d="M${x - h * .13} ${y - h * .42}V${y - h * .68}a${h * .13} ${h * .11} 0 0 1 ${h * .26} 0V${y - h * .42}H${x + h * .09}V${y}H${x + h * .015}V${y - h * .38}H${x - h * .015}V${y}H${x - h * .09}V${y - h * .42}Z"/></g>`;
const table = (x, y, c) => `<path fill="${c}" d="M${x} ${y - 46}h86v7H${x + 47}V${y - 5}h18v5H${x + 21}v-5h18V${y - 39}H${x}Z"/><path fill="${c}" d="M${x - 34} ${y - 27}h26v5h-3V${y}h-4V${y - 22}h-12V${y}h-4V${y - 22}h-3ZM${x + 94} ${y - 27}h26v5h-3V${y}h-4V${y - 22}h-12V${y}h-4V${y - 22}h-3Z"/>`;
const svg = (w, h, b) => `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${b}</svg>`;

const PICS = {
  tarde: { name: "El mercado al caer la tarde", svg: (() => {
    let o = `<path fill="${C.pink}" d="M0 0H1280V720H0Z"/><circle cx="1010" cy="300" r="150" fill="${C.cherry}"/>`;
    o += `<path fill="${C.green}" d="M470 392 611 306 752 392 893 306 1034 392 1175 306 1316 392V640H470Z"/>`;
    o += `<path fill="${C.white}" d="M452 398 611 300 752 387 893 300 1034 387 1175 300 1316 387V403L1175 316 1034 403 893 316 752 403 611 316 460 409Z"/>`;
    for (let i = 0; i < 6; i++) { const x = 500 + i * 134; o += `<path fill="#f9ded9" d="M${x} 470h106v170H${x}Z"/>` + awning(x - 8, 456, 122, 8, 26, C.cherry, C.white); }
    o += `<path fill="${C.green}" d="M500 604h106v36H500ZM768 604h106v36H768ZM1036 604h106v36h-106Z"/>` + crate(506, 604, 96, C.cherry) + crate(774, 604, 96, C.mid) + crate(1042, 604, 96, C.cherry);
    o += `<path fill="${C.ink}" d="M0 640H1280V720H0Z"/>` + person(686, 640, 118, C.green) + person(948, 640, 126, C.ink) + person(980, 640, 82, C.cherry) + table(1168, 640, C.ink);
    return svg(1280, 720, o); })() },
  cubierta: { name: "Sección de la cubierta", svg: (() => {
    let o = `<path fill="${C.mint}" d="M0 0H640V720H0Z"/><path fill="${C.green}" d="M0 226 320 96 640 226V720H0Z"/><path fill="#1a5447" d="M40 238 320 124 600 238V640H40Z"/>`;
    o += `<path fill="${C.pink}" fill-opacity=".9" d="M148 168 230 135 310 640H92Z"/><path fill="${C.pink}" fill-opacity=".9" d="M410 135 492 168 548 640H330Z"/>`;
    o += `<path fill="${C.white}" d="M0 210 320 80 640 210V230L320 100 0 230Z"/><path fill="${C.pink}" d="M140 153 230 116.500V136.500L140 173ZM410 116.500 500 153V173L410 136.500Z"/>`;
    o += `<path fill="${C.white}" d="M40 262H600V270H40ZM316 120H324V266H316Z"/><path fill="none" stroke="${C.white}" stroke-width="5" d="M320 266 182 178M320 266 458 178M182 178V266M458 178V266"/>`;
    o += `<path fill="${C.white}" d="M40 262h12V640H40ZM588 262h12V640h-12Z"/><path fill="${C.cherry}" d="M104 566H262V640H104ZM378 566H536V640H378Z"/>` + crate(110, 566, 150, C.white, 11) + crate(384, 566, 150, C.mid, 11);
    o += person(320, 640, 150, C.ink) + `<path fill="${C.ink}" d="M0 640H640V720H0Z"/>`;
    return svg(640, 720, o); })() },
  plaza: { name: "La plaza con la marquesina", svg: (() => {
    let o = `<path fill="${C.mint}" d="M0 0H1280V720H0Z"/><path fill="${C.white}" d="M0 250 130 176 260 250V560H0Z"/><path fill="${C.green}" d="M-10 252 130 166 270 252V268L130 184-10 268Z"/>`;
    o += `<path fill="${C.green}" d="M34 370H112V560H34ZM150 370H228V560H150Z"/>` + awning(24, 350, 98, 6, 22, C.cherry) + awning(140, 350, 98, 6, 22, C.cherry);
    o += `<path fill="${C.cherry}" d="M930 420q0-24 24-24H1236q24 0 24 24V540H930Z"/><path fill="${C.white}" d="M950 418h60v52h-60ZM1022 418h60v52h-60ZM1094 418h60v52h-60ZM1172 418h70v108h-70Z"/><circle cx="1000" cy="542" r="22" fill="${C.ink}"/><circle cx="1150" cy="542" r="22" fill="${C.ink}"/>`;
    o += `<path fill="${C.pink}" d="M0 560H1280V720H0Z"/><path fill="#e3a9a2" d="M250 590H930L1010 660H200Z"/>`;
    o += `<path fill="${C.green}" d="M236 300H944V322H236Z"/><path fill="${C.green}" d="M300 322h9V600h-9ZM584 322h9V600h-9ZM868 322h9V600h-9Z"/>`;
    o += table(362, 604, C.ink) + table(668, 604, C.ink) + person(480, 602, 132, C.ink) + person(512, 602, 86, C.cherry) + person(806, 604, 128, C.green) + table(486, 664, C.ink) + table(770, 664, C.ink);
    return svg(1280, 720, o); })() },
  noche: { name: "Los pasillos con la luz nueva", svg: (() => {
    let o = `<path fill="#0b2b24" d="M0 0H1280V720H0Z"/>`;
    for (let i = 0; i < 4; i++) { const x = 190 + i * 300; o += `<path fill="${C.pink}" fill-opacity=".2" d="M${x - 34} 262H${x + 34}L${x + 136} 610H${x - 136}Z"/><path fill="${C.pink}" fill-opacity=".34" d="M${x - 34} 262H${x + 34}L${x + 80} 610H${x - 80}Z"/><path fill="${C.white}" d="M${x - 1.500} 0h3V214h-3Z"/><path fill="${C.white}" d="M${x - 14} 212h28l24 50H${x - 38}Z"/>`; }
    for (let i = 0; i < 4; i++) { const x = 90 + i * 300, c = [C.cherry, C.white, C.mid, C.cherry][i]; o += `<path fill="${C.green}" d="M${x} 540h200v90H${x}Z"/><path fill="${C.mid}" d="M${x} 540h200v8H${x}Z"/>` + crate(x + 8, 540, 184, c, 13); }
    o += person(345, 634, 168, "#7fa898") + person(648, 634, 160, "#7fa898") + person(944, 634, 172, "#7fa898") + `<path fill="${C.ink}" d="M0 630H1280V720H0Z"/>`;
    return svg(1280, 720, o); })() },
  uno: { name: "Icono de la cubierta", svg: svg(320, 220, `<path fill="${C.mint}" d="M0 0H320V220H0Z"/><path fill="${C.green}" d="M20 130 160 52 300 130V220H20Z"/><path fill="${C.pink}" d="M76 98.800 122 73 152 220H50ZM198 73 244 98.800 270 220H168Z"/><path fill="${C.white}" d="M8 126 160 41 312 126V142L160 57 8 142Z"/>`) },
  dos: { name: "Icono de la marquesina", svg: svg(320, 220, `<path fill="${C.pink}" d="M0 0H320V220H0Z"/><circle cx="246" cy="52" r="26" fill="${C.cherry}"/><path fill="${C.green}" d="M24 92H296V106H24ZM58 106h7V190h-7ZM255 106h7V190h-7Z"/>${table(117, 190, C.ink)}<path fill="${C.ink}" d="M0 190H320V220H0Z"/>`) },
  tres: { name: "Icono de la iluminación", svg: svg(320, 220, `<path fill="#0b2b24" d="M0 0H320V220H0Z"/>${[90, 230].map(x => `<path fill="${C.pink}" fill-opacity=".4" d="M${x - 20} 84h40l34 106H${x - 54}Z"/><path fill="${C.white}" d="M${x - 1} 0h2V58h-2ZM${x - 9} 56h18l14 28H${x - 23}Z"/>`).join("")}<path fill="${C.mid}" d="M40 170H280V190H40Z"/>${crate(46, 170, 230, C.cherry, 10)}<path fill="${C.ink}" d="M0 190H320V220H0Z"/>`) },
  toldo: { name: "Toldo a rayas", svg: svg(1280, 110, awning(0, 0, 1280, 16, 60, C.pink, C.white)) },
};

/* ---------- slides ---------- */
const T = (id, bind, x, y, w, h, size, color, more = {}) => ({ id, type: "text", bind, x, y, w, h, size, color, weight: 400, lh: 1.3, ...more });
const H = (x, y, w, h, size, color, more = {}) => T("t", "title", x, y, w, h, size, color, { weight: 800, cond: 1, lh: .94, ...more });
const P = (id, pic, x, y, w, h, more = {}) => ({ id, type: "image", pic, x, y, w, h, alt: PICS[pic].name, ...more });
const R = (id, fill, x, y, w, h, more = {}) => ({ id, type: "shape", kind: "rect", fill, x, y, w, h, ...more });

const DECK = [
  { id: "s1", sec: "Por qué", min: 1, bg: C.pink, title: "El mercado abre por la tarde", lines: ["Propuesta de reforma para el mercado de Abastos de Villaluz"],
    note: "Buenas tardes. En dieciocho minutos os enseño cómo puede abrir el mercado también por la tarde, sin cerrar ni un solo día.",
    objs: [P("i", "tarde", 0, 0, 1280, 720), H(64, 52, 760, 340, 122, C.green, { lh: .9 }), T("a", "l0", 68, 660, 900, 36, 24, C.white, { weight: 500 })] },
  { id: "s2", sec: "Por qué", min: 2, bg: C.white, title: "A las dos, la plaza se vacía", lines: ["31 grados en la plaza a las tres de la tarde, en junio", "0 sitios donde sentarse a comer lo que se compra", "9 de los 42 puestos quieren abrir después de comer"],
    note: "No es falta de clientes. Es que nada invita a quedarse. Contad lo de la señora que comía de pie junto al contenedor.",
    objs: [H(64, 64, 480, 380, 104, C.green), R("r", C.cherry, 64, 640, 96, 12), T("a", "l0", 620, 74, 596, 170, 30, C.ink, { num: 112 }), T("b", "l1", 620, 274, 596, 170, 30, C.ink, { num: 112 }), T("c", "l2", 620, 474, 596, 170, 30, C.ink, { num: 112 })] },
  { id: "s3", sec: "Por qué", min: 2, bg: C.mint, title: "Siete de cada diez visitas llegan antes de las doce", lines: ["Visitas de un día laborable, en porcentaje. Recuento propio en octubre de 2026"],
    note: "Mirad el hueco de la derecha. Son seis horas al día con la luz pagada y la persiana bajada.",
    objs: [H(64, 60, 900, 160, 76, C.green, { lh: 1 }), { id: "g", type: "chart", kind: "bars", x: 64, y: 236, w: 1152, h: 380, fill: C.green, data: [["9 h", 18], ["10 h", 27], ["11 h", 25], ["12 h", 14], ["13 h", 11], ["14 h", 5], ["15 h", 0], ["16 h", 0], ["17 h", 0], ["18 h", 0], ["19 h", 0], ["20 h", 0]] }, T("a", "l0", 64, 646, 1100, 34, 22, C.grey)] },
  { id: "s4", sec: "Por qué", min: 1, bg: C.green, title: "Si hubiera una sombra, me quedaría a comer con mi hija", lines: ["Remedios Alba, clienta del puesto 14"],
    note: "Leedla despacio y dejad un silencio. Es la frase que más se repitió en las entrevistas.",
    objs: [P("i", "toldo", 0, 0, 1280, 110), H(64, 196, 1130, 330, 124, C.pink, { lh: .95 }), T("a", "l0", 68, 612, 800, 40, 28, C.white, { weight: 500 })] },
  { id: "s5", sec: "Qué cambia", min: 2, bg: C.white, title: "Tres cambios y ningún día cerrado", lines: ["Una cubierta que deja pasar la luz", "Una marquesina que da sombra a la plaza", "Una luz que cae donde se compra"],
    note: "Aquí solo se nombran. Cada uno tiene su diapositiva después.",
    objs: [H(64, 72, 1152, 84, 76, C.green, { lh: 1 }), P("i", "uno", 64, 212, 368, 296), P("j", "dos", 456, 212, 368, 296), P("k", "tres", 848, 212, 368, 296), T("a", "l0", 64, 532, 340, 90, 30, C.ink, { weight: 600, lh: 1.2 }), T("b", "l1", 456, 532, 340, 90, 30, C.ink, { weight: 600, lh: 1.2 }), T("c", "l2", 848, 532, 340, 90, 30, C.ink, { weight: 600, lh: 1.2 })] },
  { id: "s6", sec: "Qué cambia", min: 2, bg: C.white, title: "Una de cada tres placas deja pasar el sol", lines: ["Policarbonato celular en lugar de chapa", "Luz natural hasta las siete en invierno", "Se monta por la tarde, con el mercado ya recogido"],
    note: "Si preguntan por el calor, la placa filtra el setenta por ciento de la radiación.",
    objs: [P("i", "cubierta", 640, 0, 640, 720), H(64, 64, 520, 330, 88, C.green), T("a", "l0", 64, 440, 500, 40, 26, C.ink), T("b", "l1", 64, 506, 500, 40, 26, C.ink), T("c", "l2", 64, 572, 500, 74, 26, C.ink)] },
  { id: "s7", sec: "Qué cambia", min: 1, bg: C.mint, title: "Dieciocho metros de sombra", lines: ["La marquesina une la entrada con la parada y debajo caben doce mesas"],
    note: "Señalad la parada del autobús. Quien espera también compra.",
    objs: [P("i", "plaza", 0, 0, 1280, 720), H(320, 72, 900, 80, 72, C.green, { lh: 1 }), T("a", "l0", 321, 162, 620, 80, 28, C.ink, { weight: 500 })] },
  { id: "s8", sec: "Qué cambia", min: 1, bg: "#0b2b24", title: "La luz cae donde se compra", lines: ["Lámparas sobre cada puesto, no en el techo"],
    note: "Pasad rápido por esta. La imagen se explica sola.",
    objs: [P("i", "noche", 0, 0, 1280, 720), H(64, 648, 660, 56, 54, C.white, { lh: 1 }), T("a", "l0", 736, 662, 480, 32, 22, C.pink, { weight: 500, align: "right" })] },
  { id: "s9", sec: "Cuánto", min: 1, bg: C.cherry, title: "38 %", lines: ["menos consumo eléctrico que hoy, según el estudio energético de octubre"],
    note: "El dato es del estudio que encargó el ayuntamiento, no nuestro.",
    comment: { who: "Lucía Ferrán", when: "10:42", text: "¿Podemos prometerlo? El pasillo norte todavía no está medido." },
    objs: [H(48, 40, 1180, 440, 480, C.pink, { lh: .9 }), T("a", "l0", 68, 540, 800, 110, 40, C.white, { weight: 500, lh: 1.25 })] },
  { id: "s10", sec: "Cuánto", min: 2, bg: C.white, title: "Catorce semanas, de lunes a jueves", lines: ["Los puestos no pierden ninguna mañana de venta"],
    note: "Se trabaja de tres a nueve. El viernes y el sábado no hay obra.",
    objs: [H(64, 72, 1152, 84, 76, C.green, { lh: 1 }),
      ...["feb", "mar", "abr", "may"].map((m, i) => ({ id: "m" + i, type: "text", text: ["Febrero", "Marzo", "Abril", "Mayo"][i], x: [64, 358, 684, 1000][i], y: 206, w: 200, h: 34, size: 22, color: C.grey, weight: 500, lh: 1.3 })),
      R("l", "#c9d6cf", 64, 246, 1152, 2),
      R("b1", C.green, 64, 276, 470, 92, { text: "Cubierta, 6 semanas", color: C.white }), R("b2", C.cherry, 534, 384, 394, 92, { text: "Marquesina, 5 semanas", color: C.white }), R("b3", C.pink, 928, 492, 236, 92, { text: "Luz, 3 semanas", color: C.ink }),
      T("a", "l0", 64, 636, 900, 40, 26, C.ink)] },
  { id: "s11", sec: "Cuánto", min: 2, bg: C.mint, title: "Lo que cuesta", lines: ["Precios sin IVA, con la dirección de obra incluida"],
    note: "Si el presupuesto aprieta, la iluminación puede esperar a septiembre sin tocar lo demás.",
    comment: { who: "Tomás Rey", when: "ayer", text: "Yo pondría el total en grande y las partidas debajo." },
    objs: [H(64, 72, 900, 84, 76, C.green, { lh: 1 }), { id: "g", type: "table", x: 64, y: 206, w: 1152, h: 380, color: C.ink, head: true, rows: [["Partida", "Semanas", "Importe"], ["Cubierta", "6", "84.200 €"], ["Marquesina", "5", "61.750 €"], ["Iluminación", "3", "22.400 €"], ["Total", "14", "168.350 €"]] }, T("a", "l0", 64, 636, 900, 34, 22, C.grey)] },
  { id: "s12", sec: "Cierre", min: 1, bg: C.pink, title: "Para abrir en mayo hacen falta tres cosas", lines: ["Acceso a la azotea desde el 25\u00a0de\u00a0enero", "Un punto de agua en la plaza", "La lista de puestos que quieren mesa"],
    note: "Terminad con la fecha. El visto bueno tiene que llegar antes del 15 de enero.",
    objs: [H(64, 64, 520, 420, 104, C.green), T("a", "l0", 660, 74, 556, 150, 36, C.ink, { weight: 500, lh: 1.2 }), T("b", "l1", 660, 262, 556, 150, 36, C.ink, { weight: 500, lh: 1.2 }), T("c", "l2", 660, 450, 556, 150, 36, C.ink, { weight: 500, lh: 1.2 }), R("r1", C.cherry, 660, 56, 556, 4), R("r2", C.cherry, 660, 244, 556, 4), R("r3", C.cherry, 660, 432, 556, 4), { id: "f", type: "text", text: "Estudio Marea", x: 64, y: 644, w: 400, h: 34, size: 24, color: C.green, weight: 600, lh: 1.3 }] },
];

/* ---------- compositions: the same content, arranged another way ---------- */
const NUM = /^([\d][\d.,]*\s?[%€]?)\s+(.*)$/;
const LAYOUTS = {
  titulo: { name: "Solo título", ok: s => s.lines.length < 2 },
  texto: { name: "Título y texto", ok: s => s.lines.length > 0 },
  columnas: { name: "Columnas", ok: s => s.lines.length > 1 && s.lines.length < 5 },
  dato: { name: "Dato", ok: s => s.lines.some(l => NUM.test(l)) || NUM.test(s.title + " x") },
  cita: { name: "Cita", ok: s => s.title.length > 24 && s.lines.length < 2 },
  imagen: { name: "Con imagen", ok: s => s.lines.length < 5 },
  tabla: { name: "Tabla", ok: s => s.lines.filter(l => l.includes("|")).length > 0 },
};
/* What the text asks for by itself. */
const guess = s => s.lines.some(l => l.includes("|")) ? "tabla" : s.lines.length === 1 && NUM.test(s.lines[0]) ? "dato" : /^["“]/.test(s.title) ? "cita" : s.lines.length === 0 ? "titulo" : s.lines.every(l => NUM.test(l)) || (s.lines.length > 1 && s.lines.length < 4 && s.lines.every(l => l.length < 44)) ? "columnas" : "texto";
/* Text is measured with the real font, so nothing is placed on a guess. */
const pen = document.createElement("canvas").getContext("2d");
const widthOf = (t, size, o) => { pen.font = `${o.weight || 400} ${size}px Archivo`; pen.fontStretch = o.cond ? "condensed" : "normal"; return pen.measureText(t).width * (o.cond ? .992 : 1); };
const linesOf = (t, w, size, o) => t.split("\n").reduce((n, p) => { let x = 0, k = 1; const gap = widthOf(" ", size, o); for (const q of p.split(" ")) { const m = widthOf(q, size, o); if (x && x + gap + m > w) { k++; x = m; } else x += (x ? gap : 0) + m; if (m > w) k += Math.ceil(m / w) - 1; } return n + k; }, 0);
const textH = (t, o, size = o.size, num = o.num) => { const m = num && NUM.exec(t); return m ? Math.ceil(num * .92 + linesOf(m[2], o.w, size, o) * size * o.lh) : Math.ceil(linesOf(t, o.w, size, o) * size * o.lh); };
const fitSize = (t, w, h, max, o = { weight: 800, cond: 1, lh: .95 }) => { let z = max; while (z > 24 && (t.split(/\s+/).some(q => widthOf(q, z, o) > w) || linesOf(t, w, z, o) * z * o.lh > h)) z -= 2; return z; };
const fitNum = (t, w, max) => { const m = NUM.exec(t); let z = max; while (m && z > 60 && widthOf(m[1], z, { weight: 800, cond: 1 }) > w) z -= 10; return z; };
const SMALL = 16;
/* Stacks texts in a column: evenly while they fit, then closer, then smaller. Says so when even that is not enough. */
function stack(L, { w, y, h, max, step = 0, pad = 12, o }) {
  const at = (hs, f) => { let q = y; return hs.map((v, i) => { const r = { y: q, h: v }; q += f(v, i); return r; }); };
  for (let size = max; size >= SMALL; size--) { const hs = L.map(l => textH(l, { ...o, w }, size)); const even = step && Math.min(step, h / L.length);
    if (even && hs.every(v => v + pad <= even)) return { size, rows: at(hs, () => even) };
    if (hs.reduce((a, v) => a + v + pad, -pad) <= h) return { size, rows: at(hs, v => v + pad) }; }
  const hs = L.map(l => textH(l, { ...o, w }, SMALL)); return { size: SMALL, over: true, rows: at(hs, v => v + pad).map(r => r.y + r.h > y + h + 1 ? null : r) };
}
function compose(s, k = s.layout === "auto" ? guess(s) : s.layout) {
  if (k === "columnas" && s.lines.length > 4) k = "texto";
  const own = s.keepBg && s.bg, t = s.title || " ", L = s.lines, all = L.map((_, i) => i), out = []; s.over = false;
  const head = (w = 1152, h = 150, max = 92, c = C.green) => H(64, 60, w, h, fitSize(t, w, h, max), c);
  const put = (idx, x, color, box, more = {}, each) => { const r = stack(idx.map(i => L[i]), { ...box, o: { weight: 400, lh: 1.25, ...more } }); if (r.over) s.over = true; r.rows.forEach((q, j) => { if (!q) return; each?.(q, j); out.push(T("k" + idx[j], "l" + idx[j], x, q.y, box.w, q.h, r.size, color, { lh: 1.25, ...more })); }); };
  if (k === "titulo") { s.bg = C.green; out.push(H(64, 130, 1120, 440, fitSize(t, 1120, 440, 170), C.pink, { va: "end" })); put(all, 68, C.white, { w: 1100, y: 606, h: 84, max: 28, pad: 6 }, { weight: 500 }); }
  if (k === "texto") { s.bg = C.white; out.push(H(64, 64, 480, 600, fitSize(t, 480, 600, 104), C.green)); put(all, 620, C.ink, { w: 596, y: 88, h: 596, max: L.length > 4 ? 26 : 34, step: 190, pad: 30 }, { weight: 500 }, (q, j) => out.push(R("r" + j, C.cherry, 620, q.y - 16, 596, 3))); }
  if (k === "columnas") { s.bg = C.mint; out.push(head()); const n = Math.max(1, L.length), w = (1152 - 32 * (n - 1)) / n, num = Math.min(120, ...L.map(l => fitNum(l, w - 12, 120))), o = { w: w - 12, weight: 500, lh: 1.25 }; let z = 32; while (z > SMALL && L.some(l => textH(l, o, z, num) > 330)) z--; L.forEach((l, i) => { const h = textH(l, o, z, num); if (h > 340) s.over = true; out.push(R("r" + i, C.green, 64 + i * (w + 32), 316, w, 6)); out.push(T("k" + i, "l" + i, 64 + i * (w + 32), 344, w - 12, h, z, C.ink, { weight: 500, lh: 1.25, num })); }); }
  if (k === "dato") { s.bg = C.cherry; const i = L.findIndex(l => NUM.test(l)), rest = all.filter(j => j !== i);
    if (i < 0) { out.push(H(48, 40, 1180, 440, fitSize(t, 1180, 440, 480, { weight: 800, cond: 1, lh: .9 }), C.pink, { lh: .9 })); put(all, 68, C.white, { w: 1100, y: 540, h: 150, max: 40 }, { weight: 500 }); }
    else { const o = { w: 1152, weight: 500, lh: 1.25 }; out.push(H(64, 56, 1152, 90, fitSize(t, 1152, 90, 60), C.white, { lh: 1 })); let num = fitNum(L[i], 1152, 380), h, z = 40; const small = r => rest.length ? stack(rest.map(j => L[j]), { w: 1100, y: 0, h: r, max: 24, pad: 6, o: { lh: 1.25 } }).over : false;
      for (; ; num -= 20) { h = textH(L[i], o, z, num); if (num <= 120 || (170 + h <= 690 - (rest.length ? 40 : 0) && !small(690 - 190 - h))) break; } if (170 + h > 700) s.over = true;
      out.push(T("k" + i, "l" + i, 64, 170, 1152, h, z, C.white, { weight: 500, lh: 1.25, num, numColor: C.pink })); if (rest.length) put(rest, 64, C.pink, { w: 1100, y: 190 + h, h: Math.max(20, 500 - h), max: 24, pad: 6 }); } }
  if (k === "cita") { s.bg = C.green; out.push(P("i", "toldo", 0, 0, 1280, 110)); out.push(H(64, 170, 1130, 410, fitSize(t, 1130, 410, 132), C.pink)); put(all, 68, C.white, { w: 1100, y: 612, h: 80, max: 28, pad: 4 }, { weight: 500 }); }
  if (k === "imagen") { s.bg = C.white; out.push(P("i", s.pic || "cubierta", 640, 0, 640, 720)); out.push(H(64, 64, 520, 340, fitSize(t, 520, 340, 92), C.green)); put(all, 64, C.ink, { w: 520, y: 430, h: 256, max: 25, step: 62, pad: 14 }); }
  if (k === "tabla") { s.bg = C.mint; out.push(head()); const rows = L.filter(l => l.includes("|")).map(l => l.split("|").map(c => c.trim())), n = Math.max(1, ...rows.map(r => r.length)), plain = all.filter(i => !L[i].includes("|")), w = 1152 / n - 14, room = plain.length ? 390 : 450;
    let fs = 32, hs; const measure = () => hs = rows.map((r, i) => { const z = fs * (rows.length > 1 && i === 0 ? .7 : rows.length > 1 && i === rows.length - 1 ? 1.375 : 1); return Math.max(...r.map(c => linesOf(c, w, z, { weight: 700 }) * z * 1.2)) + fs * .5; }); while (measure().reduce((a, b) => a + b, 0) > room && fs > SMALL) fs--; let need = hs.reduce((a, b) => a + b, 0); while (need > room && rows.length > 1) { s.over = true; rows.pop(); need -= hs.pop(); }
    if (rows.length) out.push({ id: "g", type: "table", x: 64, y: 226, w: 1152, h: Math.max(need, Math.min(room, rows.length * 76)), size: fs, color: C.ink, head: rows.length > 1, rows: rows.map(r => Array.from({ length: n }, (_, i) => r[i] || "")) }); if (plain.length) put(plain, 64, C.grey, { w: 1100, y: 640, h: 52, max: 22, pad: 4 }); }
  if (own) s.bg = own;
  return out;
}
/* A slide arranged by hand keeps its places. Only when its text no longer fits does the column close up and shrink. */
function settle(s) {
  s.over = false; const h1 = s.objs.find(o => o.bind === "title"); if (h1) { h1.base ??= h1.size; h1.size = Math.max(24, fitSize(s.title || " ", h1.w, h1.h + 8, h1.base, h1)); }
  const cols = new Map(); for (const o of s.objs) if (/^l\d/.test(o.bind || "")) { delete o.hide; o.base ??= o.size; (cols.get(o.x) || cols.set(o.x, []).get(o.x)).push(o); }
  for (const c of cols.values()) { c.sort((a, b) => a.y - b.y); const t = o => s.lines[+o.bind.slice(1)] || "", fits = c.every((o, i) => o.size === o.base && o.y + textH(t(o), o) <= (c[i + 1]?.y ?? 704) + 2); if (fits) continue;
    const rule = c.map(o => s.objs.find(q => q.type === "shape" && q.h <= 6 && q.x === o.x && q.y <= o.y && q.y > o.y - 26)), lift = rule.map((q, i) => q ? c[i].y - q.y : 0), y0 = c[0].y, room = 694 - y0, base = Math.max(...c.map(o => o.base)); let k = 1, hs, sum;
    const pads = lift.map((v, i) => i ? v + 12 : 0), top = pads.reduce((a, b) => a + b, 0); for (; ; k -= .03) { hs = c.map(o => textH(t(o), o, o.base * k, o.num && (o.numBase ??= o.num) * k)); sum = hs.reduce((a, b) => a + b, top); if (sum <= room || base * k <= SMALL) break; }
    let y = y0; c.forEach((o, i) => { y += pads[i]; o.y = y; o.h = hs[i]; o.size = Math.round(o.base * k * 10) / 10; if (o.num) o.num = o.numBase * k; if (rule[i]) rule[i].y = y - lift[i]; y += hs[i]; if (y > 706) { s.over = true; o.hide = true; } }); }
}
