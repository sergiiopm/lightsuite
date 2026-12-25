import "@/app/locales/shell";
import { t, useLanguage } from "@/app/i18n";
import { dismiss, notices } from "@/app/messages";
import { documents } from "@/app/session";
import { useStore } from "@/app/store";
import { Button, IconButton } from "@/ui";

/** Strips over the page, for what the person should know but does not have to answer. */
export function Notices() {
  useLanguage();
  const list = useStore(notices);
  const active = useStore(documents, (value) => value.active);
  const shown = list.filter((notice) => !notice.document || notice.document === active);
  return (
    <div className="notices" role="region" aria-live="polite" aria-label={t("shell.notices")}>
      {shown.map(({ id, tone, text, actions }) => (
        <div key={id} className="notice" data-tone={tone} role={tone === "error" ? "alert" : undefined}>
          <p>{text}</p>
          {actions?.map(({ label, run }) => (
            <Button key={label} onClick={() => { dismiss(id); run(); }}>{label}</Button>
          ))}
          <IconButton icon="x" label={t("shell.dismiss")} onClick={() => dismiss(id)} />
        </div>
      ))}
    </div>
  );
}
