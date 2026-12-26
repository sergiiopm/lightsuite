/* The theme of this page goes with every link, so that a mockup opens as it is seen here. Runs before marca.js. */
{ const r = document.documentElement, b = document.getElementById("theme"), set = t => { r.dataset.theme = t; b.textContent = t === "dark" ? "Claro" : "Oscuro";
    document.querySelectorAll("a[data-maqueta]").forEach(a => { const [p, q] = a.getAttribute("href").split("?"), u = new URLSearchParams(q); t === "dark" ? u.set("tema", t) : u.delete("tema"); a.setAttribute("href", p + (u.size ? "?" + u : "")); }); };
  b.onclick = () => set(r.dataset.theme === "dark" ? "light" : "dark"); set(new URLSearchParams(location.search).get("tema") === "dark" ? "dark" : "light"); document.fonts.ready.then(() => r.dataset.ready = ""); }
