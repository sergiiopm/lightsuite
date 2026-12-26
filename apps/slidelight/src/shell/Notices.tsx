import { useRef } from "react";
import { t, useLanguage } from "@/app/i18n";
import { dismiss, notices } from "@/app/messages";
import { createStore, useStore } from "@/app/store";
import { Button, IconButton } from "@/ui";
import { activeDeck, decks } from "~/app/session";

/** The button goes away with its notice, so the keys go back to the text first. A dialog then returns them there. */
function leave(id: number): void {
  activeDeck()?.focus();
  dismiss(id);
}

/** They take a part of the window, and the slide changes its size. Not under a hand that is dragging. */
const pressed = createStore(false);
window.addEventListener("pointerdown", () => pressed.set(true), true);
for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, () => setTimeout(() => pressed.set(false)), true);

/** Strips over the page, for what the person should know but does not have to answer. */
export function Notices() {
  useLanguage();
  const now = useStore(notices);
  const seen = useRef(now);
  if (!useStore(pressed)) seen.current = now;
  const list = seen.current;
  const active = useStore(decks, (value) => value.active);
  const shown = list.filter((notice) => !notice.document || notice.document === active);
  return (
    <div className="notices" role="region" aria-live="polite" aria-label={t("app.notices")}>
      {shown.map(({ id, tone, text, actions }) => (
        <div key={id} className="notice" data-tone={tone} role={tone === "error" ? "alert" : undefined}>
          <p>{text}</p>
          {actions?.map(({ label, run }) => (
            <Button key={label} onClick={() => { leave(id); run(); }}>{label}</Button>
          ))}
          <IconButton icon="x" label={t("app.dismiss")} onClick={() => leave(id)} />
        </div>
      ))}
    </div>
  );
}
