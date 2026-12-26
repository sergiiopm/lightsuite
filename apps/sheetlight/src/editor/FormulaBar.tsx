import { useLayoutEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { EditorPopups } from "@/editor/EditorPopups";
import { EditorTextarea } from "@/editor/EditorTextarea";
import { NameBox } from "@/editor/NameBox";
import type { EditSession } from "@/editor/session";
import { useActiveCellDetails, useEditState } from "@/editor/use-edit-session";
import { toEditText } from "@/lib/locale";
import { IconButton } from "@/ui";

const LINE = 20;
/** Lines it shows when it is open. */
const LINES = 5;

/**
 * Name box, buttons and a second view of the edit session: writing here or in the cell
 * changes the same text. At rest it shows what the active cell holds, and the focus
 * starts editing it.
 */
export function FormulaBar({ session, readOnly = false }: { readonly session: EditSession; readonly readOnly?: boolean }) {
  useLanguage();
  const state = useEditState(session);
  const details = useActiveCellDetails(session);
  const [expanded, setExpanded] = useState(false);
  const editing = state.status === "editing";
  const idleText = details ? toEditText(details, session.locale) : "";

  // What floats hangs from the text when the bar has the caret.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const next = editing && state.surface === "bar" ? box.current?.getBoundingClientRect() ?? null : null;
    setAnchor((old) => (sameRect(old, next) ? old : next));
  });

  return (
    <div className="formula" data-editing={editing || undefined}>
      <NameBox session={session} />
      <IconButton icon="cross" label={t("ed.cancel")} disabled={!editing} onClick={() => session.cancel()} />
      <IconButton icon="check" label={t("ed.enter")} disabled={!editing} onClick={() => session.commit("none", "button")} />
      <IconButton label={t("ed.insertFunction")} disabled={readOnly} onClick={() => session.openFunctionList()}><span className="fx">fx</span></IconButton>
      <div ref={box} className="formula-text" style={{ height: (expanded ? LINES : 1) * LINE + 12 }}>
        <EditorTextarea session={session} state={state} surface="bar" idleText={idleText} rows={expanded ? LINES : 1} ariaLabel={t("ed.formulaBar")} readOnly={readOnly}
          wrap={expanded || (editing ? state.text : idleText).includes("\n")}
          onIdleFocus={() => { if (!readOnly) session.startInBar(); }} />
      </div>
      <IconButton icon={expanded ? "collapse" : "expand"} label={t(expanded ? "ed.collapse" : "ed.expand")} onClick={() => setExpanded(!expanded)} />
      {state.surface === "bar" && <EditorPopups session={session} state={state} anchor={anchor} />}
    </div>
  );
}

function sameRect(a: DOMRect | null, b: DOMRect | null): boolean {
  if (!a || !b) return a === b;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}
