import { registerMessages } from "@/app/i18n";

const es = {
  menu: "Acciones del texto", cut: "Cortar", copy: "Copiar", paste: "Pegar", pastePlain: "Pegar solo el texto", pasteBlocked: "El portapapeles no se puede leer desde el menú. Pega con {key}.",
  none: "Sin sugerencias", add: "Añadir al diccionario", learned: "\"{word}\" ya está en el diccionario", learnFailed: "No se ha añadido \"{word}\" al diccionario. {reason}",
  toggle: "Revisar la ortografía al escribir", toggleWords: "corrector, faltas, subrayado rojo, diccionario", openLink: "Abrir enlace", editLink: "Cambiar enlace…", clipWords: "portapapeles",
};
const en: Record<keyof typeof es, string> = {
  menu: "Text actions", cut: "Cut", copy: "Copy", paste: "Paste", pastePlain: "Paste text only", pasteBlocked: "The clipboard cannot be read from the menu. Paste with {key}.",
  none: "No suggestions", add: "Add to dictionary", learned: "\"{word}\" is now in the dictionary", learnFailed: "\"{word}\" was not added to the dictionary. {reason}",
  toggle: "Check spelling as you type", toggleWords: "proofing, typos, red underline, dictionary", openLink: "Open link", editLink: "Change link…", clipWords: "clipboard",
};
declare module "@/app/i18n" {
  interface Messages { spelling: typeof es }
}
registerMessages("spelling", { es, en });
