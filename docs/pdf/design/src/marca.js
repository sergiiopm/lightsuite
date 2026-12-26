/* Choosing name, mark and color, live. Needs marks.js. */
(() => {
  const $ = s => document.querySelector(s), form = $("#br"); if (!form) return;
  const pick = brandChoice(), now = { nombre: pick.name.id, marca: pick.mark.id, color: pick.color.id };
  const radio = (k, id) => `<input type="radio" name="${k}" value="${id}"${now[k] === id ? " checked" : ""}>`;
  $("#br-pick").innerHTML =
    `<fieldset class="names"><legend>Nombre</legend>${BRAND.names.map(n => `<label>${radio("nombre", n.id)}<strong>${n.name}</strong><span>${n.idea}<small>${n.found}</small></span></label>`).join("")}</fieldset>` +
    `<fieldset class="marks"><legend>Dibujo</legend>${BRAND.marks.map(m => `<label>${radio("marca", m.id)}<span class="d" data-m="${m.id}"></span><b>${m.name}</b><small>${m.idea}</small></label>`).join("")}</fieldset>` +
    `<fieldset class="colors"><legend>Color</legend>${BRAND.colors.map(c => `<label>${radio("color", c.id)}<i style="--c:${c.value}"></i><b>${c.name}</b><small>${c.idea}</small></label>`).join("")}</fieldset>`;
  const files = ["Propuesta.docx", "Presupuesto.xlsx", "Presentación.pptx", "Contrato de obra.pdf"];
  const draw = () => {
    const n = BRAND.names.find(x => x.id === now.nombre), m = BRAND.marks.find(x => x.id === now.marca), c = BRAND.colors.find(x => x.id === now.color).value;
    const four = [...BRAND.siblings, { ...m, name: n.name, color: c }], row = z => four.map(x => markSvg(x, x.color, z)).join("");
    const win = t => `<div class="surf ${t}"><div class="win"><div class="ttl">${markSvg(m, c, 22)}<b>Contrato de obra</b><span>Pliego del mercado</span></div><div class="files">${files.map((f, i) => `<span>${markSvg(four[i], four[i].color, 16)}${f}</span>`).join("")}</div></div><div class="task">${row(24)}</div></div>`;
    /* The ink lines up with the text below, not the box around it. */
    document.querySelectorAll("[data-m]").forEach(e => { e.innerHTML = markSvg(BRAND.marks.find(x => x.id === e.dataset.m), c, 104); e.firstChild.style.marginLeft = `${-e.firstChild.firstChild.getBBox().x * 104 / 64}px` });
    $("#br-see").innerHTML = `<div class="four">${four.map(x => `<span>${markSvg(x, x.color, 72)}${x.name}</span>`).join("")}</div>${win("lt")}${win("dk")}`;
    /* The mockups open with what is chosen here. */
    document.querySelectorAll("a[data-maqueta]").forEach(a => { const u = new URL(a.getAttribute("href"), location.href); for (const k in now) u.searchParams.set(k, now[k]); a.href = a.getAttribute("href").split("?")[0] + u.search });
    document.querySelectorAll("[data-app]").forEach(e => { e.textContent = n.name }); document.querySelectorAll("[data-app-mark]").forEach(e => { e.innerHTML = markSvg(m, c, 26) });
    document.title = `${n.name}, tres propuestas`;
  };
  form.onchange = e => { now[e.target.name] = e.target.value; draw() }; form.onsubmit = e => e.preventDefault(); draw();
})();
