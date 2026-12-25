import { registerMessages } from "@/app/i18n";

const es = {
  color: "Color", auto: "Automático", noColor: "Sin color", hex: "Código de color", preview: "Vista previa", style: "Estilo", width: "Grosor",
  "line.none": "Ninguno", "line.single": "Línea", "line.double": "Doble", "line.dotted": "Puntos", "line.dashed": "Guiones", "line.thick": "Gruesa",
  "line.dotDash": "Punto y guion", "line.wave": "Ondas",
  "side.top": "Arriba", "side.bottom": "Abajo", "side.left": "Izquierda", "side.right": "Derecha", "side.between": "Entre párrafos",
  "side.insideH": "Horizontales interiores", "side.insideV": "Verticales interiores", "side.all": "Todos", "side.box": "Contorno", borders: "Bordes",
};
const en: Record<keyof typeof es, string> = {
  color: "Color", auto: "Automatic", noColor: "No color", hex: "Color code", preview: "Preview", style: "Style", width: "Width",
  "line.none": "None", "line.single": "Line", "line.double": "Double", "line.dotted": "Dots", "line.dashed": "Dashes", "line.thick": "Thick",
  "line.dotDash": "Dot and dash", "line.wave": "Waves",
  "side.top": "Top", "side.bottom": "Bottom", "side.left": "Left", "side.right": "Right", "side.between": "Between paragraphs",
  "side.insideH": "Inside horizontal", "side.insideV": "Inside vertical", "side.all": "All", "side.box": "Outline", borders: "Borders",
};
declare module "@/app/i18n" {
  interface Messages { shared: typeof es }
}
registerMessages("shared", { es, en });
