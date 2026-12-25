import { registerMessages } from "@/app/i18n";

const es = {
  "font.title": "Fuente", "font.family": "Fuente", "font.size": "Tamaño", "font.weight": "Estilo", "font.regular": "Normal", "font.bold": "Negrita", "font.italic": "Cursiva", "font.boldItalic": "Negrita cursiva",
  "font.color": "Color del texto", "font.shading": "Fondo", "font.underline": "Subrayado", "font.underlineColor": "Color del subrayado", "font.effects": "Efectos",
  "font.strike": "Tachado", "font.doubleStrike": "Tachado doble", "font.superscript": "Superíndice", "font.subscript": "Subíndice", "font.caps": "Mayúsculas", "font.smallCaps": "Versalitas", "font.hidden": "Oculto",
  "font.spacing": "Espacio entre letras", "font.lang": "Idioma", "font.langDefault": "El del documento", "font.sample": "El veloz murciélago comía feliz cardillo 0123",
  "u.none": "Ninguno", "u.single": "Sencillo", "u.words": "Solo palabras", "u.double": "Doble", "u.thick": "Grueso", "u.dotted": "Punteado", "u.dash": "Guiones", "u.dotDash": "Punto y guion", "u.dotDotDash": "Dos puntos y guion", "u.wave": "Ondulado",
  "p.title": "Párrafo", "p.tabs": "Secciones", "p.spacing": "Sangría y espacio", "p.stops": "Tabulaciones", "p.flow": "Paginación", "p.borders": "Bordes y sombreado",
  "p.align": "Alineación", "a.left": "Izquierda", "a.center": "Centrada", "a.right": "Derecha", "a.justify": "Justificada", "p.level": "Nivel de esquema", "p.body": "Texto", "p.levelN": "Nivel {level}",
  "p.indentLeft": "Sangría izquierda", "p.indentRight": "Sangría derecha", "p.special": "Primera línea", "s.none": "Sin cambios", "s.first": "Más adentro", "s.hanging": "Más afuera", "p.by": "Cuánto",
  "p.before": "Espacio antes", "p.after": "Espacio después", "p.line": "Interlineado", "l.single": "Sencillo", "l.1.15": "1,15 líneas", "l.1.5": "1,5 líneas", "l.double": "Doble", "l.multiple": "Múltiple", "l.exact": "Exacto", "l.atLeast": "Como mínimo", "p.lineAt": "Valor",
  "p.contextual": "Sin espacio entre párrafos del mismo estilo", "p.widow": "Evitar líneas sueltas al principio o al final de la página", "p.keepNext": "Conservar con el siguiente", "p.keepLines": "Conservar las líneas juntas", "p.breakBefore": "Empezar en una página nueva",
  "p.stopPos": "Posición", "p.stopAlign": "Alineación", "p.stopLeader": "Relleno", "p.stopDefault": "Tabulación predeterminada", "p.noStops": "No hay tabulaciones propias", "p.addStop": "Añadir tabulación", "p.removeStop": "Quitar tabulación",
  "t.left": "Izquierda", "t.center": "Centro", "t.right": "Derecha", "t.decimal": "Decimal", "t.bar": "Barra", "ld.none": "Ninguno", "ld.dot": "Puntos", "ld.hyphen": "Guiones", "ld.underscore": "Línea", "ld.middleDot": "Puntos centrados",
  "p.shading": "Sombreado", "p.noBorders": "Sin bordes", "p.sample": "El texto de este párrafo muestra cómo quedan la sangría, la alineación y el espacio entre sus líneas cuando ocupa más de una. Cambia los valores y míralo aquí antes de aplicarlos al documento, porque todo se guarda en un solo paso que puedes deshacer.", "p.neighbour": "Párrafo de al lado.",
  "st.title": "Estilos", "st.new": "Nuevo", "st.fromSelection": "Desde la selección", "st.update": "Igualar a la selección", "st.name": "Nombre", "st.based": "Basado en", "st.nothing": "Nada", "st.next": "Estilo del párrafo siguiente", "st.kind": "Tipo",
  "st.paragraph": "Párrafo", "st.character": "Carácter", "st.quick": "Mostrar en la lista de estilos", "st.general": "General", "st.font": "Fuente", "st.spacing": "Párrafo", "st.borders": "Bordes", "st.newName": "Estilo nuevo",
  "st.exists": "Ya hay un estilo con ese nombre", "st.empty": "Escribe un nombre", "st.apply": "Usar en el texto", "st.search": "Buscar un estilo", "st.reset": "Quitar lo propio de este estilo",
  "li.title": "Lista multinivel", "li.presets": "Punto de partida", "li.bullet": "Viñetas", "li.decimal": "1. a. i.", "li.outline": "1. 1.1. 1.1.1.", "li.legal": "Artículo 1. 1.1 (a)", "li.level": "Nivel", "li.format": "Número", "li.text": "Texto del número", "li.textHint": "%1 es el número del nivel 1, %2 el del nivel 2",
  "li.start": "Empieza en", "li.suffix": "Después del número", "x.tab": "Tabulación", "x.space": "Espacio", "x.nothing": "Nada", "li.align": "Alineación del número", "li.position": "Sangría del texto", "li.hanging": "Espacio para el número", "li.restart": "Vuelve a empezar tras", "li.anyLevel": "Cualquier nivel superior", "li.never": "Nunca",
  "li.levelN": "Nivel {level}", "li.headings": "Numerar los títulos con esta lista", "li.bold": "Número en negrita", "li.color": "Color del número", "li.sample": "Texto del nivel {level}", "li.article": "Artículo", "li.symbol": "Viñeta", "li.newList": "Aplicar solo a la selección, como lista nueva",
  "f.decimal": "1, 2, 3", "f.lowerLetter": "a, b, c", "f.upperLetter": "A, B, C", "f.lowerRoman": "i, ii, iii", "f.upperRoman": "I, II, III", "f.decimalZero": "01, 02, 03", "f.ordinal": "1.º, 2.º, 3.º", "f.none": "Sin número", "f.bullet": "Viñeta",
};
const en: Record<keyof typeof es, string> = {
  "font.title": "Font", "font.family": "Font", "font.size": "Size", "font.weight": "Style", "font.regular": "Regular", "font.bold": "Bold", "font.italic": "Italic", "font.boldItalic": "Bold italic",
  "font.color": "Text color", "font.shading": "Background", "font.underline": "Underline", "font.underlineColor": "Underline color", "font.effects": "Effects",
  "font.strike": "Strikethrough", "font.doubleStrike": "Double strikethrough", "font.superscript": "Superscript", "font.subscript": "Subscript", "font.caps": "All caps", "font.smallCaps": "Small caps", "font.hidden": "Hidden",
  "font.spacing": "Letter spacing", "font.lang": "Language", "font.langDefault": "Same as the document", "font.sample": "The quick brown fox jumps over the lazy dog 0123",
  "u.none": "None", "u.single": "Single", "u.words": "Words only", "u.double": "Double", "u.thick": "Thick", "u.dotted": "Dotted", "u.dash": "Dashed", "u.dotDash": "Dot and dash", "u.dotDotDash": "Two dots and dash", "u.wave": "Wavy",
  "p.title": "Paragraph", "p.tabs": "Sections", "p.spacing": "Indents and spacing", "p.stops": "Tab stops", "p.flow": "Pagination", "p.borders": "Borders and shading",
  "p.align": "Alignment", "a.left": "Left", "a.center": "Centered", "a.right": "Right", "a.justify": "Justified", "p.level": "Outline level", "p.body": "Text", "p.levelN": "Level {level}",
  "p.indentLeft": "Left indent", "p.indentRight": "Right indent", "p.special": "First line", "s.none": "No change", "s.first": "Further in", "s.hanging": "Further out", "p.by": "By",
  "p.before": "Space before", "p.after": "Space after", "p.line": "Line spacing", "l.single": "Single", "l.1.15": "1.15 lines", "l.1.5": "1.5 lines", "l.double": "Double", "l.multiple": "Multiple", "l.exact": "Exactly", "l.atLeast": "At least", "p.lineAt": "Value",
  "p.contextual": "No space between paragraphs of the same style", "p.widow": "Avoid single lines at the top or bottom of a page", "p.keepNext": "Keep with next", "p.keepLines": "Keep lines together", "p.breakBefore": "Start on a new page",
  "p.stopPos": "Position", "p.stopAlign": "Alignment", "p.stopLeader": "Leader", "p.stopDefault": "Default tab stops", "p.noStops": "There are no custom tab stops", "p.addStop": "Add tab stop", "p.removeStop": "Remove tab stop",
  "t.left": "Left", "t.center": "Center", "t.right": "Right", "t.decimal": "Decimal", "t.bar": "Bar", "ld.none": "None", "ld.dot": "Dots", "ld.hyphen": "Dashes", "ld.underscore": "Line", "ld.middleDot": "Middle dots",
  "p.shading": "Shading", "p.noBorders": "No borders", "p.sample": "The text of this paragraph shows how the indents, the alignment and the space between its lines look when it takes more than one of them. Change the values and look here before applying them to the document, because everything is saved in a single step that you can undo.", "p.neighbour": "Paragraph next to it.",
  "st.title": "Styles", "st.new": "New", "st.fromSelection": "From selection", "st.update": "Match selection", "st.name": "Name", "st.based": "Based on", "st.nothing": "Nothing", "st.next": "Style of the next paragraph", "st.kind": "Type",
  "st.paragraph": "Paragraph", "st.character": "Character", "st.quick": "Show in the list of styles", "st.general": "General", "st.font": "Font", "st.spacing": "Paragraph", "st.borders": "Borders", "st.newName": "New style",
  "st.exists": "There is already a style with that name", "st.empty": "Write a name", "st.apply": "Use in the text", "st.search": "Search for a style", "st.reset": "Clear what this style sets",
  "li.title": "Multilevel list", "li.presets": "Start from", "li.bullet": "Bullets", "li.decimal": "1. a. i.", "li.outline": "1. 1.1. 1.1.1.", "li.legal": "Article 1. 1.1 (a)", "li.level": "Level", "li.format": "Number", "li.text": "Text of the number", "li.textHint": "%1 is the number of level 1, %2 the one of level 2",
  "li.start": "Starts at", "li.suffix": "After the number", "x.tab": "Tab", "x.space": "Space", "x.nothing": "Nothing", "li.align": "Number alignment", "li.position": "Text indent", "li.hanging": "Room for the number", "li.restart": "Starts again after", "li.anyLevel": "Any higher level", "li.never": "Never",
  "li.levelN": "Level {level}", "li.headings": "Number the headings with this list", "li.bold": "Bold number", "li.color": "Number color", "li.sample": "Text of level {level}", "li.article": "Article", "li.symbol": "Bullet", "li.newList": "Apply only to the selection, as a new list",
  "f.decimal": "1, 2, 3", "f.lowerLetter": "a, b, c", "f.upperLetter": "A, B, C", "f.lowerRoman": "i, ii, iii", "f.upperRoman": "I, II, III", "f.decimalZero": "01, 02, 03", "f.ordinal": "1st, 2nd, 3rd", "f.none": "No number", "f.bullet": "Bullet",
};
declare module "@/app/i18n" {
  interface Messages { format: typeof es }
}
registerMessages("format", { es, en });
