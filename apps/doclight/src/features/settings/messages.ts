import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Ajustes", "tabs": "Secciones", "general": "General", "shortcuts": "Atajos de teclado", "writing": "Escritura",
  "author": "Tu nombre", "authorHint": "Firma los comentarios y los cambios que sugieres. Se guarda en este equipo y dentro de los documentos que comentas", "initials": "Iniciales",
  "language": "Idioma de la aplicación", "system": "El del sistema", "theme": "Tema", "light": "Claro", "dark": "Oscuro", "unit": "Medidas", "cm": "Centímetros", "in": "Pulgadas", "pt": "Puntos",
  "spellcheck": "Revisar la ortografía al escribir", "showResolved": "Mostrar también los comentarios resueltos", "search": "Buscar una acción o una tecla", "action": "Acción", "keys": "Teclas",
  "corrections": "Corregir al escribir", "correctionsHint": "Ctrl+Z justo después deja lo que escribiste. El texto con un estilo de código no se corrige",
  "quotes": "Comillas del idioma del texto en lugar de las rectas", "dashes": "Rayas en lugar de guiones dobles o entre espacios", "ellipsis": "Puntos suspensivos en un solo carácter",
  "symbols": "Símbolos © ® ™ en lugar de (c), (r) y (tm)", "capitals": "Mayúscula al empezar una frase", "notices": "Licencias de terceros",
};
const en: Record<keyof typeof es, string> = {
  "title": "Settings", "tabs": "Sections", "general": "General", "shortcuts": "Keyboard shortcuts", "writing": "Writing",
  "author": "Your name", "authorHint": "Signs your comments and suggested changes. It is kept on this computer and inside the documents you comment on", "initials": "Initials",
  "language": "Language of the app", "system": "Same as the system", "theme": "Theme", "light": "Light", "dark": "Dark", "unit": "Measurements", "cm": "Centimeters", "in": "Inches", "pt": "Points",
  "spellcheck": "Check spelling as you type", "showResolved": "Also show resolved comments", "search": "Search for an action or a key", "action": "Action", "keys": "Keys",
  "corrections": "Correct as you type", "correctionsHint": "Ctrl+Z right after brings back what you typed. Text in a code style is left alone",
  "quotes": "Quotes of the language of the text instead of straight ones", "dashes": "Dashes instead of double or spaced hyphens", "ellipsis": "Ellipsis as a single character",
  "symbols": "Symbols © ® ™ instead of (c), (r) and (tm)", "capitals": "Capital letter at the start of a sentence", "notices": "Third-party licenses",
};
declare module "@/app/i18n" {
  interface Messages { settings: typeof es }
}
registerMessages("settings", { es, en });
