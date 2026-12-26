import { t } from "@/app/i18n";
import { openFilters, saveFilters } from "@/files/types";

export async function pickOpenPaths(): Promise<string[]> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    title: t("cmd.file.open").replace("…", ""),
    multiple: true,
    filters: openFilters(),
  });

  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickSavePath(defaultPath: string): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    title: t("cmd.file.save"),
    defaultPath,
    filters: saveFilters(),
  });

  return selected ?? null;
}

export function pickBrowserFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".xlsx,.xlsm,.xls,.csv,text/csv";
    input.addEventListener("change", () => {
      resolve(Array.from(input.files ?? []));
    }, { once: true });
    input.click();
  });
}
