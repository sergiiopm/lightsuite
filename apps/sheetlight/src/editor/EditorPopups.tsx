import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "@/app/i18n";
import { argForIndex, argLabel, categoryLabel, shownName } from "@/editor/functions";
import type { RuleLevel } from "@/engine/contract";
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
      {state.completion ? <Completion session={session} state={state} /> : <Signature session={session} state={state} />}
    </div>,
    document.body,
  );
}

function Completion({ session, state }: { session: EditSession; state: EditState }) {
  const list = useRef<HTMLUListElement>(null);
  const { items, index } = state.completion!;
  const { functions } = session.locale;
  const other = functions === "es" ? "en" : "es";
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: "nearest" }); }, [index]);
  const selected = items[index];
  return (
    <>
      <ul ref={list} role="listbox" aria-label={t("ed.functions")} className="edit-pop functions">
        {items.map((fn, at) => (
          <li key={fn.name} role="option" aria-selected={at === index} onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => session.setCompletionIndex(at)} onClick={() => session.acceptCompletion(at)}>
            {shownName(fn, functions)}{fn.es !== fn.name && <small>{shownName(fn, other)}</small>}
          </li>
        ))}
      </ul>
      {selected?.description && (
        <div className="edit-pop function-note">
          <b>{shownName(selected, functions)}</b><small>{categoryLabel(selected.category)}</small>
          <p>{selected.description}</p>
        </div>
      )}
    </>
  );
}

function Signature({ session: { locale }, state }: { session: EditSession; state: EditState }) {
  const { fn, argIndex } = state.signature!;
  const current = argForIndex(fn, argIndex);
  return (
    <div role="tooltip" className="edit-pop signature">
      <div>{shownName(fn, locale.functions)}({fn.args.map((arg, at) => <span key={arg.name}>{at > 0 && `${locale.list} `}{current?.position === at ? <b>{argLabel(arg)}</b> : argLabel(arg)}</span>)})</div>
      {current?.arg.description && <p><b>{current.arg.name}</b> {current.arg.description}</p>}
    </div>
  );
}

/** The three messages of a data validation: only `stop` does not let the value in. */
function BreachDialog({ session, title, level, text }: { session: EditSession; title: string | null; level: RuleLevel; text: string }) {
  const back = () => session.dismissError();
  const keep = () => session.acceptBreach();
  // As in Excel, what Enter does is to go back to the cell, unless the message only informs.
  const main = level === "information" ? keep : back;
  return (
    <div data-sheetlight-editor="">
      <Dialog alert title={title || t("msg.ruleTitle")} width={420} onClose={back} onSubmit={main}
        footer={(
          <>
            <Button onClick={() => session.cancel()}>{t("common.cancel")}</Button>
            {level === "warning" && <Button onClick={keep}>{t("msg.ruleKeep")}</Button>}
            <Button type="submit" variant="primary" data-autofocus="">{t(level === "information" ? "common.ok" : "msg.ruleRetry")}</Button>
          </>
        )}>
        <p>{text}</p>
      </Dialog>
    </div>
  );
}

/** A formula that cannot be read. Accepting goes back to it, with the wrong part selected or corrected. */
export function EditErrorDialog({ session, state }: { session: EditSession; state: EditState }) {
  if (state.error === null) return null;
  if (state.breach) return <BreachDialog session={session} title={state.breach.title} level={state.breach.level} text={state.error} />;
  const [first, ...rest] = state.error.split("\n\n");
  const instead = state.wrong?.instead;
  return (
    <div data-sheetlight-editor="">
      <Dialog alert title={first} width={420} onClose={() => session.dismissError()} onSubmit={() => (instead ? session.acceptInstead() : session.dismissError())}
        footer={(
          <>
            {instead && <Button onClick={() => session.dismissError()}>{t("msg.backToFormula")}</Button>}
            <Button type="submit" variant="primary" data-autofocus="">{instead ? t("msg.useFunction", { name: instead }) : t("common.ok")}</Button>
          </>
        )}>
        {rest.map((text) => <p key={text}>{text}</p>)}
      </Dialog>
    </div>
  );
}
