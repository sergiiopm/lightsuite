import { useDeferredValue, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { getContext, insertMath, ommlToMathml, run } from "@/editor/core";
import { Button, Checkbox, Dialog, Field } from "@/ui";
import { fromOmml, toOmml } from "../equation/omml";
import { parseLatex, toLatex } from "../equation/latex";
import { Tabs } from "../shared/controls";
import "./math.css";
import "./messages";
import { PALETTE, nextGap, writePiece, type PaletteTab, type Piece } from "./palette";

const TABS = Object.keys(PALETTE) as PaletteTab[];
const drawn = new Map<string, string>();
/** The converter escapes all the text it takes from the formula. */
function draw(latex: string): string {
  let mathml = drawn.get(latex);
  if (mathml === undefined) drawn.set(latex, (mathml = ommlToMathml(toOmml(parseLatex(latex).row, false), false)));
  return mathml;
}

export default function EquationDialog({ editor, close }: PanelProps) {
  const [start] = useState(() => {
    const { object } = getContext(editor.state);
    if (object?.node.type.name !== "math") return { pos: null, latex: "", raw: [] as string[], display: false };
    const { omml, display } = object.node.attrs as { omml: string; display: boolean };
    return { pos: object.pos, display: Boolean(display), ...toLatex(fromOmml(omml)) };
  });
  const [source, setSource] = useState(start.latex);
  const [display, setDisplay] = useState(start.display);
  const [tab, setTab] = useState<PaletteTab>("structures");
  const field = useRef<HTMLTextAreaElement>(null);
  const shown = useDeferredValue(source);
  const parsed = useMemo(() => {
    const { row, error } = parseLatex(shown, start.raw);
    return { error, mathml: row.length ? ommlToMathml(toOmml(row, true), true) : "" };
  }, [shown]);
  const editing = start.pos !== null;

  const write = (piece: Piece) => {
    const input = field.current!;
    const next = writePiece({ source, from: input.selectionStart, to: input.selectionEnd }, piece);
    flushSync(() => setSource(next.source));
    input.focus();
    input.setSelectionRange(next.from, next.to);
  };
  const save = () => {
    const { row, error } = parseLatex(source, start.raw);
    if (error || !row.length) return;
    // What was not touched keeps the exact markup of the file.
    if (editing && source === start.latex) {
      if (display !== start.display) editor.view.dispatch(editor.state.tr.setNodeAttribute(start.pos!, "display", display));
    } else if (editing) {
      run(editor, (state, dispatch) => {
        const node = state.doc.nodeAt(start.pos!)!;
        dispatch?.(state.tr.setNodeMarkup(start.pos!, undefined, { ...node.attrs, omml: toOmml(row, display), display }, node.marks));
        return true;
      });
    } else run(editor, insertMath(toOmml(row, display), display));
    close();
  };
  return (
    <Dialog title={t(editing ? "math.edit" : "math.title")} width={620} onClose={close} onSubmit={save} footer={<>
      <Checkbox checked={display} onChange={setDisplay}>{t("math.display")}</Checkbox>
      <span className="fx-split" />
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={!source.trim() || Boolean(parsed.error)}>{t(editing ? "common.save" : "common.insert")}</Button>
    </>}>
      <div className="fx-math-preview" role="img" aria-label={t("math.preview")} data-empty={!parsed.mathml || undefined}>
        {parsed.mathml ? <span dangerouslySetInnerHTML={{ __html: parsed.mathml }} /> : t("math.empty")}
      </div>
      <Field label={t("math.source")} hint={t("math.hint")} error={parsed.error ? (parsed.error.text ? t(`math.${parsed.error.kind}`, { text: parsed.error.text }) : t("math.errorEnd")) : undefined}>
        {(props) => (
          <textarea ref={field} className="ui-input fx-math-source" rows={3} value={source} data-autofocus spellCheck={false} autoComplete="off" {...props}
            onChange={(event) => setSource(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                save();
              } else if (event.key === "Tab" && !event.shiftKey) {
                const gap = nextGap(source, event.currentTarget.selectionEnd);
                if (gap < 0) return;
                event.preventDefault();
                event.currentTarget.setSelectionRange(gap, gap);
              }
            }} />
        )}
      </Field>
      <Tabs label={t("math.palette")} value={tab} onChange={(id) => setTab(id)} items={TABS.map((id) => ({ id, label: t(`math.${id}`) }))} />
      <div className="fx-math-palette" role="tabpanel" aria-label={t(`math.${tab}`)}
        onKeyDown={(event) => {
          const all = [...event.currentTarget.children] as HTMLElement[];
          const next = all[all.indexOf(event.target as HTMLElement) + ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 10, ArrowUp: -10 }[event.key] ?? NaN)];
          if (!next) return;
          event.preventDefault();
          next.focus();
        }}>
        {PALETTE[tab].map((piece: Piece, index) => (
          <button key={piece.snippet} type="button" tabIndex={index === 0 ? 0 : -1} aria-label={piece.snippet.trim()} data-tip={piece.snippet.trim()}
            onMouseDown={(event) => event.preventDefault()} onClick={() => write(piece)} dangerouslySetInnerHTML={{ __html: draw(piece.sample ?? piece.snippet) }} />
        ))}
      </div>
    </Dialog>
  );
}
