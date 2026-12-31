import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import "@/app/locales/common";
import { t } from "@/app/i18n";
import { IconButton } from "@/ui/Button";
import { giveFocus } from "@/ui/focus";
import { fromKeyboard } from "@/ui/input-mode";
import { closeModal, showModal } from "@/ui/modal";

export interface DialogProps {
  title: string;
  onClose(): void;
  /** Runs with Enter and with the submit button. Closing is up to the caller. */
  onSubmit?(): void;
  /** Usually two buttons, the main one last with `type="submit"`. */
  footer?: ReactNode;
  /** Pixels. */
  width?: number;
  /** Asks something that must be answered: no close button. Escape still cancels. */
  alert?: boolean;
  children: ReactNode;
}

/** Centered modal over the native dialog, which traps the focus and gives it back. Mount it to open it. */
export function Dialog({ title, onClose, onSubmit, footer, width = 440, alert, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    dialog.toggleAttribute("data-instant", fromKeyboard());
    showModal(dialog);
    const first = dialog.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.querySelector<HTMLElement>(
      ".ui-dialog-body :is(input,select,textarea,button):not(:disabled),.ui-dialog-foot [type=submit]");
    first?.focus();
    if (first instanceof HTMLInputElement && /text|number|search|url/.test(first.type)) first.select();
    return () => {
      closeModal(dialog);
      giveFocus(before);
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onSubmit?.();
  };
  return (
    <dialog
      ref={ref} className="ui-dialog" role={alert ? "alertdialog" : undefined} aria-labelledby={id} style={{ width }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close.current();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form onSubmit={submit} noValidate>
        <header className="ui-dialog-head">
          <h2 id={id}>{title}</h2>
          {!alert && <IconButton icon="x" label={t("common.close")} onClick={onClose} />}
        </header>
        <div className="ui-dialog-body">{children}</div>
        {footer && <footer className="ui-dialog-foot">{footer}</footer>}
      </form>
    </dialog>
  );
}
