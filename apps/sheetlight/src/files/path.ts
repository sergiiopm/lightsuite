import { t } from "@/app/i18n";
import type { WorkbookFormat } from "@/files/types";

export function getFileName(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const segments = normalized.split("/");
  return segments[segments.length - 1] || path;
}

export function getFormatFromPath(path: string): WorkbookFormat | null {
  const name = getFileName(path).toLowerCase();
  // A macro-enabled workbook is one more .xlsx, whose macros are kept but never run.
  if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) return "xlsx";
  if (name.endsWith(".xls")) return "xls";
  if (name.endsWith(".csv")) return "csv";
  return null;
}

export function formatLabel(format: WorkbookFormat): string {
  switch (format) {
    case "xlsx":
      return "Excel";
    case "xls":
      return "Excel 97-2003";
    case "csv":
      return "CSV";
  }
}

/** Name of a new, unsaved workbook ("Libro1.xlsx", "Libro2.xlsx", ...), like Excel. */
export function untitledFileName(number: number): string {
  return t("shell.untitled", { n: String(number) });
}

export function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => value.replaceAll("/", "\\").toLowerCase();
  return normalize(a) === normalize(b);
}

/** True for `.xlsm`: its macros are kept when it is saved with the same extension. */
export function isMacroWorkbook(path: string): boolean {
  return getFileName(path).toLowerCase().endsWith(".xlsm");
}

/**
 * Path offered by "Guardar" for a document opened from `path`: the format Sheetlight
 * cannot write back (`.xls`) gets an `.xlsx` name, like Excel's "Guardar como" for legacy
 * files. The others stay as they are.
 */
export function defaultSavePath(path: string): string {
  return path.replace(/\.xls$/i, ".xlsx");
}
