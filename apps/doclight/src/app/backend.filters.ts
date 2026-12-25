import { registerMessages, t } from "@/app/i18n";
import type { DocumentFormat, FileFilter } from "./backend";

const es = {
  documents: "Documentos",
  docx: "Documento de Word",
  md: "Markdown",
  txt: "Texto",
  pdf: "PDF",
  images: "Imágenes",
};
const en: typeof es = {
  documents: "Documents",
  docx: "Word document",
  md: "Markdown",
  txt: "Text",
  pdf: "PDF",
  images: "Images",
};
declare module "@/app/i18n" {
  interface Messages {
    fileTypes: typeof es;
  }
}
registerMessages("fileTypes", { es, en });

const EXTENSIONS: Record<DocumentFormat | "pdf", string[]> = {
  docx: ["docx"],
  md: ["md", "markdown"],
  txt: ["txt"],
  pdf: ["pdf"],
};

export function dialogFilters(type: "documents" | "images" | DocumentFormat | "pdf" | FileFilter[]): FileFilter[] {
  if (Array.isArray(type)) return type;
  if (type === "images") {
    const extensions = ["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg", "tif", "tiff", "emf", "wmf"];
    return [{ name: t("fileTypes.images"), extensions }];
  }
  if (type === "documents") {
    const all = ["docx", "docm", "dotx", "md", "markdown", "txt"];
    return [{ name: t("fileTypes.documents"), extensions: all }, ...(["docx", "md", "txt"] as const).flatMap(dialogFilters)];
  }
  return [{ name: t(`fileTypes.${type}`), extensions: EXTENSIONS[type] }];
}
