/* Suite marks on a 32 grid. Each system keeps one idea across the three apps.
   --m: app color, --m2: lit part, --m3: shaded part, --mp: light on a solid tile. */
const MARKS = (() => {
  let n = 0;
  const p = (d, c = "m") => `<path d="${d}" fill="var(--${c})"/>`;
  const pane = (x0, x1, y0, y1, o = 1) => {
    const s = (x) => (x - 16) * 0.34;
    return `<path d="M${x0} ${y0 + s(x0)}L${x1} ${y0 + s(x1)}V${y1 + s(x1)}L${x0} ${y1 + s(x0)}Z" fill="var(--mp)" opacity="${o}"/>`;
  };
  const tile = (inner) => `<rect width="32" height="32" rx="6" fill="var(--m)"/>${inner}`;
  const disc = (inner) => { const id = "mk" + ++n; return `<clipPath id="${id}"><circle cx="16" cy="16" r="14"/></clipPath><g clip-path="url(#${id})">${inner}</g>`; };
  return {
    piezas: {
      name: "Piezas", idea: "Las mismas piezas, colocadas como lo que haces en cada app. Líneas, celdas y una pantalla con sus miniaturas.",
      doc: () => p("M4 4H28V10H4ZM4 13H28V19H4Z") + p("M4 22H18V28H4Z", "m2"),
      sheet: () => p("M4 4H28V10H4ZM4 13H14.5V19H4ZM17.5 13H28V19H17.5ZM4 22H14.5V28H4Z") + p("M17.5 22H28V28H17.5Z", "m2"),
      slide: () => p("M4 4H28V19H4ZM4 22H15V28H4Z") + p("M17 22H28V28H17Z", "m2"),
    },
    pliegue: {
      name: "Pliegue", idea: "Una hoja doblada que recibe luz. Un pliegue es un documento, cuatro caras una hoja de cálculo, tres un pase de diapositivas.",
      doc: () => p("M4 4 16 8V29L4 25Z") + p("M28 4 16 8V29L28 25Z", "m2"),
      sheet: () => p("M4 4 16 8V18.5L4 14.5Z") + p("M28 4 16 8V18.5L28 14.5Z", "m2") + p("M4 14.5 16 18.5V29L4 25Z", "m3") + p("M28 14.5 16 18.5V29L28 25Z"),
      slide: () => p("M1 7 11 10.5V27L1 23.5Z") + p("M21 7 11 10.5V27L21 23.5Z", "m2") + p("M21 7 31 10.5V27L21 23.5Z"),
    },
    disco: {
      name: "Disco", idea: "Un punto de luz cortado de tres maneras. En renglones, en celdas y en dos mitades que se deslizan.",
      doc: () => disc(p("M0 0H32V10.5H0ZM0 13H32V19.5H0Z") + p("M0 22H19V32H0Z", "m2")),
      sheet: () => disc(p("M0 0H15V15H0ZM17 0H32V15H17ZM0 17H15V32H0Z") + p("M17 17H32V32H17Z", "m2")),
      slide: () => p("M15 2V26A12 12 0 0 1 15 2Z") + p("M17 6A12 12 0 0 1 17 30Z", "m2"),
    },
    ventana: {
      name: "Ventana", idea: "La luz que entra por una abertura. Una puerta, una ventana de cuatro cristales y una pantalla panorámica.",
      doc: () => tile(pane(10, 22, 5, 27)),
      sheet: () => tile(pane(6, 15, 6, 15) + pane(17, 26, 6, 15) + pane(6, 15, 17, 26) + pane(17, 26, 17, 26, 0.5)),
      slide: () => tile(pane(4, 28, 10, 22)),
    },
    pagina: {
      name: "Página", idea: "El formato de cada archivo con la misma esquina cortada. Es la que ya veías en la maqueta, llevada a toda la suite.",
      doc: () => p("M5 1H18V10H27V31H5Z") + p("M20 1 27 8H20Z", "m2"),
      sheet: () => p("M3 3H20V12H29V17H3ZM3 19H15V29H3ZM17 19H29V29H17Z") + p("M22 3 29 10H22Z", "m2"),
      slide: () => p("M1 5H22V14H31V27H1Z") + p("M24 5 31 12H24Z", "m2"),
    },
  };
})();
const markSvg = (system, app, size) => `<svg class="mk" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">${MARKS[system][app]()}</svg>`;

/* [id, name, document, spreadsheet, presentation] */
const PALETTES = [
  ["tinta", "Sin color", "#17181a", "#17181a", "#17181a"],
  ["azul", "Azul tinta", "#1d4ed0", "#0d7a4f", "#d2451e"],
  ["cobalto", "Cobalto para todas", "#2a3bea", "#2a3bea", "#2a3bea"],
  ["petroleo", "Petróleo", "#0a5c70", "#5a7a12", "#b8501a"],
  ["botella", "Verde botella", "#0f6b4a", "#8a6a00", "#a8324a"],
  ["granate", "Granate", "#8f1d3c", "#1e6a50", "#b86a00"],
  ["teja", "Teja", "#b83f12", "#2f6b3a", "#22579c"],
  ["ciruela", "Ciruela", "#6a2a5b", "#2c6a5e", "#c25a2a"],
  ["pizarra", "Pizarra", "#3f566b", "#4f6b4a", "#8a4f45"],
];
/* [id, name, stack, note] */
const FACES = [
  ["segoe", "Segoe UI Variable", '"Segoe UI Variable Text","Segoe UI"', "La de Windows 11. No pesa nada y se integra con el sistema."],
  ["instrument", "Instrument Sans", '"Instrument Sans"', "Algo estrecha y con carácter. Cabe más en la barra."],
  ["geist", "Geist", '"Geist"', "Geométrica y muy limpia. Se ve mucho en herramientas de programación."],
  ["figtree", "Figtree", '"Figtree"', "Redonda y amable. La menos técnica."],
  ["plex", "IBM Plex Sans", '"IBM Plex Sans"', "Rasgos de máquina de escribir. Seria y reconocible."],
  ["atkinson", "Atkinson Hyperlegible", '"Atkinson Hyperlegible Next"', "Pensada para leerse bien en pequeño. Letras muy distintas entre sí."],
  ["onest", "Onest", '"Onest"', "Neutra, con curvas suaves. Buen punto medio."],
  ["hanken", "Hanken Grotesk", '"Hanken Grotesk"', "Neutra y ancha, tipo suiza."],
  ["schibsted", "Schibsted Grotesk", '"Schibsted Grotesk"', "La primera de la maqueta."],
];
