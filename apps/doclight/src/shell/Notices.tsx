import "@/app/locales/shell";
import { t, useLanguage } from "@/app/i18n";
import { dismiss, notices } from "@/app/messages";
import { activeEditor, documents } from "@/app/session";
import { useStore } from "@/app/store";
import { Button, IconButton, keepFocus } from "@/ui";

/** The button goes away with its notice, so the keys go back to the text first. A dialog then returns them there. */
function leave(id: number): void {
  activeEditor()?.view.focus();
  dismiss(id);
}

/** Strips under the page, which gives them the room, for what the person should know but does not have to answer. */
export function Notices() {
  useLanguage();
  const list = useStore(notices);
  const active = useStore(documents, (value) => value.active);
  const shown = list.filter((notice) => !notice.document || notice.document === active);
  return (
    <div className="notices" role="region" aria-live="polite" aria-label={t("shell.notices")}>
      {shown.map(({ id, tone, text, actions }) => (
        <div key={id} className="notice" data-tone={tone} onMouseDown={keepFocus} role={tone === "error" ? "alert" : undefined}>
          <p>{text}</p>
          {actions?.map(({ label, run }) => (
            <Button key={label} onClick={() => { leave(id); run(); }}>{label}</Button>
          ))}
          <IconButton icon="x" label={t("shell.dismiss")} onClick={() => leave(id)} />
        </div>
      ))}
    </div>
  );
}
