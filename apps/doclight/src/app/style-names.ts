/** Names of Word's own styles in the language of the interface. Files always keep them in English. */
import { getLanguage } from "@/app/i18n";
import type { Style } from "@/model/document";

const ES: Record<string, string> = {
  normal: "Cuerpo", title: "Título", subtitle: "Subtítulo", quote: "Cita", "intense quote": "Cita destacada", "list paragraph": "Párrafo de lista",
  caption: "Pie de imagen", "no spacing": "Sin espaciado", header: "Encabezado", footer: "Pie de página", "footnote text": "Texto de nota al pie", "endnote text": "Texto de nota al final",
  "toc heading": "Título del índice", hyperlink: "Hipervínculo", strong: "Texto en negrita", emphasis: "Énfasis", "intense emphasis": "Énfasis intenso", "subtle emphasis": "Énfasis sutil",
  "intense reference": "Referencia intensa", "subtle reference": "Referencia sutil", "book title": "Título del libro", "body text": "Texto independiente", code: "Código", "table grid": "Tabla con cuadrícula", "normal table": "Tabla normal",
};
const EN: Record<string, string> = { normal: "Body" };

export function styleName(style: Pick<Style, "name">): string {
  const key = style.name.toLowerCase();
  const spanish = getLanguage() === "es";
  const numbered = /^(heading|toc) (\d)$/.exec(key);
  if (numbered) return `${numbered[1] === "toc" ? (spanish ? "Índice" : "Contents") : spanish ? "Título" : "Heading"} ${numbered[2]}`;
  return (spanish ? ES : EN)[key] ?? style.name[0].toLocaleUpperCase() + style.name.slice(1);
}
