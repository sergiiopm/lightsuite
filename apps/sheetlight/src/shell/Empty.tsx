import { FileName } from "@doclight/shell/FileName";
import { t, useLanguage } from "@/app/i18n";
import { getFileName } from "@/files/path";
import { useSettings } from "@/hooks/use-settings";
import { Button } from "@/ui";
import { useController } from "./context";
import { folderOf, openRecent } from "./TitleBar";

/** With no workbook open: what can be done next. */
export function Empty() {
  useLanguage();
  const controller = useController();
  const { recentFiles } = useSettings();
  return (
    <main className="empty">
      <h1>{t("shell.emptyTitle")}</h1>
      <p>{t("shell.emptyText")}</p>
      <div className="empty-actions">
        <Button variant="primary" onClick={() => void controller.runCommand("file.new")}>{t("cmd.file.new")}</Button>
        <Button onClick={() => void controller.runCommand("file.open")}>{t("cmd.file.open")}</Button>
      </div>
      {recentFiles.length > 0 && (
        <section aria-label={t("shell.recent")}>
          <h2>{t("shell.recent")}</h2>
          {recentFiles.slice(0, 6).map((path) => (
            <button key={path} type="button" className="ui-item recent" title={path} onClick={() => void openRecent(controller, path)}>
              <span className="ui-item-text"><FileName name={getFileName(path)} /><small>{folderOf(path)}</small></span>
            </button>
          ))}
        </section>
      )}
    </main>
  );
}
