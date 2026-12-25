import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Ajustes", "tabs": "Secciones", "general": "General", "shortcuts": "Atajos de teclado",
  "author": "Tu nombre", "authorHint": "Firma los comentarios y los cambios que sugieres. Se guarda en este equipo y dentro de los documentos que comentas", "initials": "Iniciales",
  "language": "Idioma de la aplicación", "system": "El del sistema", "theme": "Tema", "light": "Claro", "dark": "Oscuro", "unit": "Medidas", "cm": "Centímetros", "in": "Pulgadas", "pt": "Puntos",
  "spellcheck": "Revisar la ortografía al escribir", "showResolved": "Mostrar también los comentarios resueltos", "search": "Buscar una acción o una tecla", "action": "Acción", "keys": "Teclas",
};
const en: Record<keyof typeof es, string> = {
  "title": "Settings", "tabs": "Sections", "general": "General", "shortcuts": "Keyboard shortcuts",
  "author": "Your name", "authorHint": "Signs your comments and suggested changes. It is kept on this computer and inside the documents you comment on", "initials": "Initials",
  "language": "Language of the app", "system": "Same as the system", "theme": "Theme", "light": "Light", "dark": "Dark", "unit": "Measurements", "cm": "Centimeters", "in": "Inches", "pt": "Points",
  "spellcheck": "Check spelling as you type", "showResolved": "Also show resolved comments", "search": "Search for an action or a key", "action": "Action", "keys": "Keys",
};
declare module "@/app/i18n" {
  interface Messages { settings: typeof es }
}
registerMessages("settings", { es, en });
