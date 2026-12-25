import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Recuento de palabras", "document": "Documento", "selection": "Selección", "pages": "Páginas", "words": "Palabras", "characters": "Caracteres sin espacios", "charactersWithSpaces": "Caracteres con espacios",
  "paragraphs": "Párrafos", "reading": "Tiempo de lectura", "minutes": "1 minuto|{count} minutos", "extras": "Contar también notas y cuadros de texto",
};
const en: Record<keyof typeof es, string> = {
  "title": "Word count", "document": "Document", "selection": "Selection", "pages": "Pages", "words": "Words", "characters": "Characters without spaces", "charactersWithSpaces": "Characters with spaces",
  "paragraphs": "Paragraphs", "reading": "Reading time", "minutes": "1 minute|{count} minutes", "extras": "Also count notes and text boxes",
};
declare module "@/app/i18n" {
  interface Messages { counts: typeof es }
}
registerMessages("counts", { es, en });
