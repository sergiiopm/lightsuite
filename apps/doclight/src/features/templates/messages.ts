import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Nuevo desde plantilla", "create": "Crear documento", "language": "Idioma del documento", "es": "Español", "en": "Inglés", "hint": "Escribe sobre los textos entre corchetes.",
  "blank": "En blanco", "letter": "Carta", "report": "Informe", "proposal": "Propuesta", "contract": "Contrato", "minutes": "Acta de reunión", "review": "Es un punto de partida. Haz que lo revise un profesional antes de firmar.",
};
const en: Record<keyof typeof es, string> = {
  "title": "New from template", "create": "Create document", "language": "Language of the document", "es": "Spanish", "en": "English", "hint": "Write over the texts in brackets.",
  "blank": "Blank", "letter": "Letter", "report": "Report", "proposal": "Proposal", "contract": "Contract", "minutes": "Meeting minutes", "review": "It is a starting point. Have a professional review it before signing.",
};
declare module "@/app/i18n" {
  interface Messages { templates: typeof es }
}
registerMessages("templates", { es, en });
