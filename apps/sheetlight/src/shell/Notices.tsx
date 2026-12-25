import { useEffect } from "react";
import { t, useLanguage } from "@/app/i18n";
import type { Notice } from "@/hooks/app-controller";
import { useStore } from "@/hooks/store";
import { IconButton } from "@/ui";
import { useController } from "./context";

/** Information goes away by itself; an error waits to be read. */
const LIFE = 6000;

export function Notices() {
  useLanguage();
  const list = useStore(useController().notices);
  return (
    <div className="notices" role="region" aria-live="polite" aria-label={t("shell.notices")}>
      {list.map((notice) => <Strip key={notice.id} notice={notice} />)}
    </div>
  );
}

function Strip({ notice: { id, kind, message } }: { notice: Notice }) {
  const controller = useController();
  useEffect(() => {
    if (kind === "error") return;
    const timer = window.setTimeout(() => controller.dismissNotice(id), LIFE);
    return () => clearTimeout(timer);
  }, [controller, id, kind]);
  return (
    <div className="notice" data-tone={kind} role={kind === "error" ? "alert" : undefined}>
      <p>{message}</p>
      <IconButton icon="x" label={t("shell.dismiss")} onClick={() => {
        controller.dismissNotice(id);
        controller.focusGrid();
      }} />
    </div>
  );
}
