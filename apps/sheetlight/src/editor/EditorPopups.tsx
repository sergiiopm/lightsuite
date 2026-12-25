import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "@/app/i18n";
import { argForIndex, argLabel, categoryLabel } from "@/editor/functions";
import type { EditSession, EditState } from "@/editor/session";
import { Button, Dialog } from "@/ui";

/**
 * What floats under the text being written, in the cell or in the formula bar: the list
 * of functions or the help of the arguments. In a portal, so that nothing clips it.
 */
export function EditorPopups({ session, state, anchor }: { session: EditSession; state: EditState; anchor: DOMRect | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = state.status === "editing" && anchor !== null && (state.completion ?? state.signature) !== null;
  // Over the text when there is no room below, and never past the right edge.
  useEffect(() => {
    const element = ref.current;
    if (!element || !anchor) return;
    const { offsetWidth: width, offsetHeight: height } = element;
    const below = anchor.bottom + 4;
    element.style.left = `${Math.max(4, Math.min(anchor.left, innerWidth - width - 8))}px`;
    element.style.top = `${below + height > innerHeight - 4 && anchor.top - height - 4 > 0 ? anchor.top - height - 4 : below}px`;
  });
  if (!open) return null;
  return createPortal(
    <div ref={ref} className="edit-pops" style={{ left: anchor.left, top: anchor.bottom + 4 }} data-sheetlight-editor="">
      {state.completion ? <Completion session={session} state={state} /> : <Signature state={state} />}
    </div>,
    document.body,
  );
}

function Completion({ session, state }: { session: EditSession; state: EditState }) {
  const list = useRef<HTMLUListElement>(null);
  const { items, index } = state.completion!;
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: "nearest" }); }, [index]);
  const selected = items[index];
  return (
    <>
      <ul ref={list} role="listbox" aria-label={t("ed.functions")} className="edit-pop functions">
        {items.map((fn, at) => (
          <li key={fn.name} role="option" aria-selected={at === index} onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => session.setCompletionIndex(at)} onClick={() => session.acceptCompletion(at)}>
            {fn.name}{fn.es !== "" && fn.es !== fn.name && <small>{fn.es}</small>}
          </li>
        ))}
      </ul>
      {selected?.description && (
        <div className="edit-pop function-note">
          <b>{selected.name}</b><small>{categoryLabel(selected.category)}</small>
          <p>{selected.description}</p>
        </div>
      )}
    </>
  );
}

function Signature({ state }: { state: EditState }) {
  const { fn, argIndex } = state.signature!;
  const current = argForIndex(fn, argIndex);
  return (
    <div role="tooltip" className="edit-pop signature">
      <div>{fn.name}({fn.args.map((arg, at) => <span key={arg.name}>{at > 0 && "; "}{current?.position === at ? <b>{argLabel(arg)}</b> : argLabel(arg)}</span>)})</div>
      {current?.arg.description && <p><b>{current.arg.name}</b> {current.arg.description}</p>}
    </div>
  );
}

/** A formula that cannot be read. Accepting goes back to it. */
export function EditErrorDialog({ session, state }: { session: EditSession; state: EditState }) {
  if (state.error === null) return null;
  const [first, ...rest] = state.error.split("\n\n");
  return (
    <div data-sheetlight-editor="">
      <Dialog alert title={first} width={420} onClose={() => session.dismissError()} onSubmit={() => session.dismissError()}
        footer={<Button type="submit" variant="primary" data-autofocus="">{t("common.ok")}</Button>}>
        {rest.map((text) => <p key={text}>{text}</p>)}
      </Dialog>
    </div>
  );
}
