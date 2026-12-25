import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Ecuación", "edit": "Editar ecuación", "source": "Fórmula en LaTeX", "display": "Centrada en su propia línea", "preview": "Vista previa", "empty": "La ecuación aparecerá aquí", "palette": "Símbolos y estructuras",
  "hint": "Enter la inserta, Mayús y Enter salta de línea y Tab va al siguiente hueco", "unknown": "No conozco {text}", "unclosed": "Falta cerrar {text}", "unexpected": "Aquí no encaja {text}", "errorEnd": "Falta algo al final",
  "structures": "Estructuras", "greek": "Griego", "operators": "Operadores", "relations": "Relaciones", "arrows": "Flechas", "functions": "Funciones",
};
const en: Record<keyof typeof es, string> = {
  "title": "Equation", "edit": "Edit equation", "source": "Formula in LaTeX", "display": "Centered on its own line", "preview": "Preview", "empty": "The equation will appear here", "palette": "Symbols and structures",
  "hint": "Enter inserts it, Shift and Enter starts a line and Tab goes to the next gap", "unknown": "I do not know {text}", "unclosed": "{text} is not closed", "unexpected": "{text} does not fit here", "errorEnd": "Something is missing at the end",
  "structures": "Structures", "greek": "Greek", "operators": "Operators", "relations": "Relations", "arrows": "Arrows", "functions": "Functions",
};
declare module "@/app/i18n" {
  interface Messages { math: typeof es }
}
registerMessages("math", { es, en });
