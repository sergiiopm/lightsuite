import { registerMessages } from "@/app/i18n";

const es = {
  side: "Panel de la izquierda", script: "Guion", slides: "Diapositivas", label: "Guion para leer",
  toggle: "Cambiar entre guion y diapositivas", toggleWords: "leer, texto, esquema, miniaturas",
  labels: "Un texto de un dibujo|{count} textos de un dibujo", poor: "No se puede leer como guion",
};
const en: Record<keyof typeof es, string> = {
  side: "Left panel", script: "Script", slides: "Slides", label: "Script to read",
  toggle: "Switch between script and slides", toggleWords: "read, text, outline, thumbnails",
  labels: "One text of a drawing|{count} texts of a drawing", poor: "Cannot be read as a script",
};
declare module "@/app/i18n" {
  interface Messages { reading: typeof es }
}
registerMessages("reading", { es, en });
