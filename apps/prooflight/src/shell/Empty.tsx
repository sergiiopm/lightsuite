/** Nothing is open. There is no blank PDF to start with. */
import { useEffect, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { FileName } from "@/shell/FileName";
import { Button } from "@/ui";
import { backend, type RecentFile } from "~/app/backend";
import { openPaths, openWithDialog } from "~/app/files";
import { execute } from "./commands";

export function Empty() {
  useLanguage();
  const [recent, setRecent] = useState<RecentFile[]>([]);
  useEffect(() => {
    let here = true;
    void backend.recentFiles().then((list) => { if (here) setRecent(list.slice(0, 6)); }, () => undefined);
    return () => { here = false; };
  }, []);
  return (
    <div className="empty">
      <h1>{t("app.emptyTitle")}</h1>
      <p>{t("app.emptyText")}</p>
      <div className="choices">
        <Button variant="primary" onClick={() => void openWithDialog()}>{t("app.openButton")}</Button>
        <Button onClick={() => execute("make.pictures")}>{t("make.fromPictures")}</Button>
      </div>
      {recent.length > 0 && (
        <section aria-label={t("app.recent")}>
          <h2>{t("app.recent")}</h2>
          {recent.map((file) => (
            <button key={file.path} type="button" data-tip={file.path} onClick={() => void openPaths([file.path])}><FileName name={file.name} /><small>{file.folder}</small></button>
          ))}
        </section>
      )}
    </div>
  );
}
