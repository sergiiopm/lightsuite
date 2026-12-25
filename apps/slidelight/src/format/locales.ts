import "@/app/locales/shell";
import { registerMessages } from "@/app/i18n";

const es = {
  fontsTheme: "De la presentación", headFont: "{name} (títulos)", textFont: "{name} (texto)", themeColors: "Del tema",
  tx1: "Texto 1", bg1: "Fondo 1", tx2: "Texto 2", bg2: "Fondo 2", accent1: "Color 1", accent2: "Color 2", accent3: "Color 3", accent4: "Color 4", accent5: "Color 5", accent6: "Color 6",
  lighter: "{name}, {percent} % más claro", darker: "{name}, {percent} % más oscuro",
  noFill: "Sin relleno", noLine: "Sin contorno", width: "Grosor", points: "{size} pt", dashes: "Trazo",
  solid: "Contorno continuo", sysDot: "Contorno de puntos", sysDash: "Rayas cortas", dash: "Contorno de rayas", lgDash: "Rayas largas", dashDot: "Raya y punto",

};
const en: Record<keyof typeof es, string> = {
  fontsTheme: "Of the presentation", headFont: "{name} (titles)", textFont: "{name} (text)", themeColors: "Theme",
  tx1: "Text 1", bg1: "Background 1", tx2: "Text 2", bg2: "Background 2", accent1: "Color 1", accent2: "Color 2", accent3: "Color 3", accent4: "Color 4", accent5: "Color 5", accent6: "Color 6",
  lighter: "{name}, {percent}% lighter", darker: "{name}, {percent}% darker",
  noFill: "No fill", noLine: "No outline", width: "Width", points: "{size} pt", dashes: "Dashes",
  solid: "Solid outline", sysDot: "Dotted outline", sysDash: "Short dashes", dash: "Dashed outline", lgDash: "Long dashes", dashDot: "Dash and dot",

};
const formatWords = {
  es: {
    bold: "resaltar, letra gruesa", italic: "inclinada", underline: "línea debajo, subrayar", strike: "tachar, línea", superscript: "elevado, exponente, volado", subscript: "bajo", larger: "agrandar letra, más grande", smaller: "encoger letra, más pequeña",
    clear: "quitar formato, limpiar", fill: "relleno, fondo, transparente", line: "contorno, borde, línea, trazo", copy: "brocha, pincel, estilo", paste: "brocha, pincel, aplicar estilo", align: "alinear texto, párrafo", spacing: "interlineado, separación entre líneas", level: "sangría, nivel de lista",
  },
  en: {
    bold: "heavy, strong", italic: "slanted", underline: "line below", strike: "cross out, line", superscript: "raised, exponent", subscript: "lowered", larger: "grow font, bigger", smaller: "shrink font",
    clear: "remove format, clean", fill: "fill, background, transparent", line: "outline, border, stroke", copy: "painter, brush, style", paste: "painter, brush, apply style", align: "align text, paragraph", spacing: "leading, line height", level: "indent, list level",
  },
};
/** Why a command cannot be used now, in the palette. */
const why = {
  es: {
    text: "Elige antes un texto", table: "Entra antes en una tabla", shape: "Elige antes una forma", pictureOnly: "Elige antes una imagen", undo: "No hay nada que deshacer", redo: "No hay nada que rehacer",
    section: "No hay ninguna sección aquí", tab: "No hay otra pestaña", last: "Es la última", first: "Es la primera", only: "Es la única diapositiva", script: "Solo en presentaciones hechas con el guion", saved: "Guárdala antes",
    copy: "Copia antes un formato", list: "Pon antes el cursor en una lista", now: "Ahora no se puede",
  },
  en: {
    text: "Pick a text first", table: "Go into a table first", shape: "Pick a shape first", pictureOnly: "Pick a picture first", undo: "Nothing to undo", redo: "Nothing to redo",
    section: "There is no section here", tab: "There is no other tab", last: "It is the last one", first: "It is the first one", only: "It is the only slide", script: "Only in decks made with the script", saved: "Save it first",
    copy: "Copy a format first", list: "Put the caret in a list first", now: "Not possible now",
  },
};
declare module "@/app/i18n" {
  interface Messages { look: typeof es; lookWords: typeof formatWords.es; why: typeof why.es }
}
registerMessages("look", { es, en });
registerMessages("lookWords", formatWords);
registerMessages("why", why);
