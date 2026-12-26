import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { execute } from "~/shell/commands";
import { shortcutOf } from "~/shell/Tool";
import { seen } from "./zoom";

/** The same place and the same looks as in Doclight. The number goes back to the whole slide, which is where one starts here. */
export function ZoomTools() {
  const level = useStore(seen, (value) => Math.round(value * 100));
  const button = (id: string, text: string, name: "zoom.in" | "zoom.out" | "zoom.fit", className?: string) => (
    <button type="button" className={className} aria-label={className ? undefined : t(name)} data-tip={t(name)} data-key={shortcutOf(id)} onClick={() => execute(id)}>{text}</button>
  );
  return <>{button("view.zoomOut", "−", "zoom.out")}{button("view.zoomFit", `${level} %`, "zoom.fit", "status-zoom")}{button("view.zoomIn", "+", "zoom.in")}</>;
}
