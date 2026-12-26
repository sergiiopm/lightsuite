import { useLayoutEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { fromKeyboard } from "@/ui/input-mode";
import type { Paper } from "~/app/paper";
import { onPulse } from "~/app/session";
import { carrying } from "./carry";
import { nearer } from "./commands";
import { Table } from "./table";

/** Seen from far: all the sheets, to put them in order. */
export function Desk({ paper }: { paper: Paper }) {
  const host = useRef<HTMLDivElement>(null);
  const [instant] = useState(fromKeyboard);
  useLayoutEffect(() => {
    const table = new Table(paper, host.current!, (sheet) => nearer(paper, sheet));
    if (document.activeElement === document.body) table.focus();
    const stop = onPulse(() => table.update());
    paper.pulse();
    return () => {
      stop();
      table.destroy();
    };
  }, [paper]);
  return <div className="stage desk" data-instant={instant || undefined} ref={host}><Tray /></div>;
}
/** While something is carried, where to leave it to be a PDF of its own. */
function Tray() {
  useLanguage();
  const [kind, on, hands] = [useStore(carrying, (now) => now?.load.kind), useStore(carrying, (now) => now?.tray ?? false), useStore(carrying, (now) => now?.hands ?? false)];
  if (!kind || kind === "tab" || hands) return null;
  return <div className="tray" data-on={on || undefined}>{t(kind === "files" ? "table.trayFiles" : "table.traySheets")}</div>;
}
