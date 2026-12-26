import { registerMessages } from "@/app/i18n";

const es = {
  menu: "Acciones de la diapositiva", cut: "Cortar diapositiva", copy: "Copiar diapositiva", paste: "Pegar diapositivas", words: "portapapeles, otra presentación, pasar, llevar",
  keep: "Mantener el aspecto original", keepWords: "formato de origen, tema, colores, pegar", keepWhy: "Solo justo después de pegar",
  look: "La diapositiva pegada ha tomado el aspecto de esta presentación.|Las {count} diapositivas pegadas han tomado el aspecto de esta presentación.",
  links: "Se ha quitado el enlace de {names}, que llevaba a una diapositiva que no se ha copiado.|Se han quitado los enlaces de {names}, que llevaban a diapositivas que no se han copiado.",
  missing: "En el archivo de origen ya faltaba {names}.|En el archivo de origen ya faltaban {names}.", more: "{count} más",
  refused: "No se puede pegar aquí. Una de las dos presentaciones está guardada como Open XML estricto. Guárdala en PowerPoint como presentación normal y vuelve a copiar.",
  all: "Una presentación necesita al menos una diapositiva. Cópialas en lugar de cortarlas.", none: "No hay diapositivas copiadas.", gone: "Esas diapositivas ya no están disponibles. Cópialas otra vez.", blocked: "El portapapeles no se puede leer desde el menú. Pega con Ctrl+V.",
};
const en: Record<keyof typeof es, string> = {
  menu: "Slide actions", cut: "Cut slide", copy: "Copy slide", paste: "Paste slides", words: "clipboard, another presentation, move, bring",
  keep: "Keep the original look", keepWords: "source formatting, theme, colors, paste", keepWhy: "Only right after pasting",
  look: "The pasted slide took the look of this presentation.|The {count} pasted slides took the look of this presentation.",
  links: "The link of {names} was removed, because it led to a slide that was not copied.|The links of {names} were removed, because they led to slides that were not copied.",
  missing: "{names} was already missing from the original file.|{names} were already missing from the original file.", more: "{count} more",
  refused: "These slides cannot be pasted here. One of the two presentations is saved as Strict Open XML. Save it in PowerPoint as a normal presentation and copy again.",
  all: "A presentation needs at least one slide. Copy them instead of cutting them.", none: "There are no copied slides.", gone: "Those slides are not available any more. Copy them again.", blocked: "The clipboard cannot be read from the menu. Paste with Ctrl+V.",
};
declare module "@/app/i18n" {
  interface Messages { slides: typeof es }
}
registerMessages("slides", { es, en });
