import { registerMessages } from "@/app/i18n";

const es = {
  tool: "Enlace…", words: "hipervínculo, vínculo, web, dirección, url", title: "Enlace", text: "Texto", target: "Dirección o diapositiva", placeholder: "Pega una dirección o busca una diapositiva",
  here: "Diapositivas", remove: "Quitar enlace", unsafe: "Esa dirección puede ejecutar código y no se admite.", open: "Ctrl+clic", gone: "Esa diapositiva ya no está",
  failed: "No se ha abierto el enlace. {reason}",
};
const en: Record<keyof typeof es, string> = {
  tool: "Link…", words: "hyperlink, web, address, url", title: "Link", text: "Text", target: "Address or slide", placeholder: "Paste an address or look for a slide",
  here: "Slides", remove: "Remove link", unsafe: "That address can run code and is not allowed.", open: "Ctrl+click", gone: "That slide is not there any more",
  failed: "The link was not opened. {reason}",
};
declare module "@/app/i18n" {
  interface Messages { links: typeof es }
}
registerMessages("links", { es, en });
