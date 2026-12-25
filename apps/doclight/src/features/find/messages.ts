import { registerMessages } from "@/app/i18n";

const es = {
  title: "Buscar y reemplazar", find: "Buscar", replace: "Reemplazar por", showReplace: "Reemplazar", matchCase: "Distinguir mayúsculas",
  wholeWord: "Palabra completa", regex: "Expresión regular", previous: "Anterior", next: "Siguiente", one: "Reemplazar", all: "Todo",
  allTip: "Reemplazar todas", none: "Sin resultados", position: "{current} de {total}", invalid: "Expresión no válida",
  replaced: "Un reemplazo|{count} reemplazos",
};
const en: Record<keyof typeof es, string> = {
  title: "Find and replace", find: "Find", replace: "Replace with", showReplace: "Replace", matchCase: "Match case",
  wholeWord: "Whole word", regex: "Regular expression", previous: "Previous", next: "Next", one: "Replace", all: "All",
  allTip: "Replace all", none: "No results", position: "{current} of {total}", invalid: "Not a valid expression",
  replaced: "One replacement|{count} replacements",
};
declare module "@/app/i18n" {
  interface Messages { find: typeof es }
}
registerMessages("find", { es, en });
