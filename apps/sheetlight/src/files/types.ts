import { t } from "@/app/i18n";

export type WorkbookFormat = "xlsx" | "xls" | "csv";

/** Dialog filters for opening workbooks. */
export const openFilters = () => [
  { name: t("msg.filterSheets"), extensions: ["xlsx", "xlsm", "xls", "csv"] },
  { name: t("msg.filterXlsx"), extensions: ["xlsx"] },
  { name: t("msg.filterXlsm"), extensions: ["xlsm"] },
  { name: t("msg.filterXls"), extensions: ["xls"] },
  { name: "CSV", extensions: ["csv"] },
];

/** Formats Sheetlight can write. Legacy .xls is import-only. */
export const saveFilters = () => [
  { name: t("msg.filterXlsx"), extensions: ["xlsx"] },
  { name: t("msg.filterXlsm"), extensions: ["xlsm"] },
  { name: "CSV", extensions: ["csv"] },
];
