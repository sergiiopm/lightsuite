/* Lightsuite marks: paper strips, 11 wide, 2.6 apart, on a 64 grid.
   Flat color only. Overlaps are cut, never shaded. --a: main strip, --b: second strip. */
const SHAPES = {
  /* A page. The second strip is the folded corner. */
  doc: {
    a: "M9 4H34.4L29.84 15H20V49H44V29.16L55 24.6V60H9Z",
    b: "M37 4 55 22 44 26.56 32.44 15Z",
  },
  /* Rows woven through columns. */
  sheet: {
    a: "M15.5 4H26.5V34.9H15.5ZM15.5 51.1H26.5V60H15.5ZM37.5 4H48.5V12.9H37.5ZM37.5 29.1H48.5V60H37.5Z",
    b: "M4 15.5H12.9V26.5H4ZM29.1 15.5H60V26.5H29.1ZM4 37.5H34.9V48.5H4ZM51.1 37.5H60V48.5H51.1Z",
  },
  /* A slide in front of the next one. */
  slide: {
    a: "M3 21.6H47.4V57H3ZM14 32.6V46H36.4V32.6Z",
    b: "M16.6 8H61V43.4H50V19H16.6Z",
  },
};
const FINISHES = {
  tinta: { name: "Tinta y color", idea: "Negro como el texto y una sola tira de color. Es la que más se parece a la interfaz." },
  uno: { name: "Un color", idea: "Todo en el color de la app. La más sencilla y la más fácil de reconocer de lejos." },
  dos: { name: "Dos tonos", idea: "Dos tonos planos del mismo color. Conserva la idea de papel doblado sin sombras." },
  ficha: { name: "Con fondo", idea: "Blanco sobre un fondo liso. Pesa igual que los demás iconos de la barra de tareas." },
};
/* [id, name, then per app: color, deep tone, bright tone] */
const PALETTES = [
  ["vivos", "Vivos", ["#2456f5", "#1737b0", "#6f97ff"], ["#00965a", "#00613c", "#45c98c"], ["#f4511e", "#b32f07", "#ff9163"]],
  ["primarios", "Imprenta", ["#1f3fd1", "#14277f", "#7f98ff"], ["#0f7d5c", "#07523c", "#5cc7a2"], ["#d92b2b", "#971414", "#ff8078"]],
  ["frambuesa", "Frambuesa", ["#d11f56", "#8f0f38", "#ff7ba3"], ["#0a8576", "#04574d", "#4fc9b8"], ["#e07a00", "#9c5200", "#ffb454"]],
  ["unico", "Uno para toda la suite", ["#2456f5", "#1737b0", "#6f97ff"], ["#2456f5", "#1737b0", "#6f97ff"], ["#2456f5", "#1737b0", "#6f97ff"]],
];
const APPS = ["doc", "sheet", "slide"];
const markSvg = (finish, app, size, pal = PALETTES[0]) => {
  const [c, deep, bright] = pal[2 + APPS.indexOf(app)], s = SHAPES[app], tile = finish === "ficha";
  const [a, b] = { tinta: ["var(--mark-ink)", c], uno: [c, c], dos: [`color-mix(in oklab,${deep},#fff var(--mark-lift))`, bright], ficha: ["#fff", `color-mix(in oklab,${c} 38%,#fff)`] }[finish];
  const body = `<path fill-rule="evenodd" d="${s.a}" style="fill:${a}"/><path d="${s.b}" style="fill:${b}"/>`;
  return `<svg class="mk" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">${tile ? `<rect x="1" y="1" width="62" height="62" rx="13" fill="${c}"/><g transform="translate(12.2 12.2) scale(.62)">${body}</g>` : body}</svg>`;
};
