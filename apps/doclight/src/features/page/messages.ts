import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Configurar página", "tabs": "Secciones", "paper": "Papel y márgenes", "columns": "Columnas", "section": "Sección y numeración",
  "size": "Tamaño del papel", "custom": "Personalizado", "width": "Ancho", "height": "Alto", "orientation": "Orientación", "portrait": "Vertical", "landscape": "Horizontal",
  "margins": "Márgenes", "preset": "Márgenes tipo", "m.normal": "Normales", "m.narrow": "Estrechos", "m.wide": "Anchos", "m.custom": "Personalizados",
  "top": "Superior", "bottom": "Inferior", "left": "Izquierdo", "right": "Derecho", "gutter": "Encuadernación", "header": "Del borde al encabezado", "footer": "Del borde al pie",
  "count": "Número de columnas", "space": "Espacio entre columnas", "separator": "Línea entre columnas", "columnWidth": "Cada columna mide {width}",
  "start": "La sección empieza", "s.nextPage": "En la página siguiente", "s.continuous": "A continuación", "s.evenPage": "En la siguiente página par", "s.oddPage": "En la siguiente página impar", "s.nextColumn": "En la columna siguiente",
  "first": "Encabezado y pie distintos en la primera página", "even": "Encabezado y pie distintos en páginas pares e impares", "numbers": "Numeración de páginas", "format": "Formato", "continue": "Seguir la numeración anterior", "startAt": "Empezar en",
  "link": "Usar el encabezado y el pie de la sección anterior", "scope": "Aplicar a", "all": "Todo el documento", "current": "Esta sección", "onward": "De aquí en adelante", "tooTight": "Los márgenes no dejan sitio para el texto",
  "n.decimal": "1, 2, 3", "n.lowerRoman": "i, ii, iii", "n.upperRoman": "I, II, III", "n.lowerLetter": "a, b, c", "n.upperLetter": "A, B, C", "preview": "Vista previa de la página",
};
const en: Record<keyof typeof es, string> = {
  "title": "Page setup", "tabs": "Sections", "paper": "Paper and margins", "columns": "Columns", "section": "Section and numbering",
  "size": "Paper size", "custom": "Custom", "width": "Width", "height": "Height", "orientation": "Orientation", "portrait": "Portrait", "landscape": "Landscape",
  "margins": "Margins", "preset": "Margin presets", "m.normal": "Normal", "m.narrow": "Narrow", "m.wide": "Wide", "m.custom": "Custom",
  "top": "Top", "bottom": "Bottom", "left": "Left", "right": "Right", "gutter": "Gutter", "header": "Edge to header", "footer": "Edge to footer",
  "count": "Number of columns", "space": "Space between columns", "separator": "Line between columns", "columnWidth": "Each column is {width} wide",
  "start": "The section starts", "s.nextPage": "On the next page", "s.continuous": "Right after", "s.evenPage": "On the next even page", "s.oddPage": "On the next odd page", "s.nextColumn": "On the next column",
  "first": "Different header and footer on the first page", "even": "Different header and footer on odd and even pages", "numbers": "Page numbers", "format": "Format", "continue": "Continue from the previous section", "startAt": "Start at",
  "link": "Use the header and footer of the previous section", "scope": "Apply to", "all": "Whole document", "current": "This section", "onward": "From here on", "tooTight": "The margins leave no room for the text",
  "n.decimal": "1, 2, 3", "n.lowerRoman": "i, ii, iii", "n.upperRoman": "I, II, III", "n.lowerLetter": "a, b, c", "n.upperLetter": "A, B, C", "preview": "Preview of the page",
};
declare module "@/app/i18n" {
  interface Messages { page: typeof es }
}
registerMessages("page", { es, en });
