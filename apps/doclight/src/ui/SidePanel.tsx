import { useId, type ReactNode } from "react";
import "@/app/locales/common";
import { t } from "@/app/i18n";
import { IconButton } from "@/ui/Button";

export interface SidePanelProps {
  title: string;
  onClose(): void;
  /** Buttons at the right of the title. */
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}
/** Panel docked at the right of the page. Not modal: Escape closes it only from inside. */
export function SidePanel({ title, onClose, actions, footer, children }: SidePanelProps) {
  const id = useId();
  return (
    <aside
      className="ui-side" aria-labelledby={id}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="ui-side-head">
        <h2 id={id}>{title}</h2>
        {actions}
        <IconButton icon="x" label={t("common.close")} onClick={onClose} />
      </header>
      <div className="ui-side-body">{children}</div>
      {footer && <footer className="ui-side-foot">{footer}</footer>}
    </aside>
  );
}
